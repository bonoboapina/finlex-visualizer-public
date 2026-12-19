from __future__ import annotations

import asyncio
import logging
import os
import re
import time
from typing import Any, Optional
from urllib.parse import quote

import httpx

from .parser import parse_akn_xml_list_catalog

logger = logging.getLogger(__name__)

DEFAULT_FINLEX_API_BASE = "https://opendata.finlex.fi/finlex/avoindata/v1"
DEFAULT_USER_AGENT = "finlex-visualizer/0.2 (+https://github.com/bonoboapina/finlex-visualizer-public)"

FIN_VERSION_RE = re.compile(r"/(fin@([0-9a-zA-Z]*))(?:$|[/?#])")
SWE_VERSION_RE = re.compile(r"/(swe@[0-9a-zA-Z]*)(?:$|[/?#])")


class FinlexRateLimitError(RuntimeError):
    """Raised when Finlex Open Data API keeps returning 429 after retries."""

    def __init__(self, message: str = "Finlex API rate limit exceeded (429)", retry_after: float = 2.0):
        super().__init__(message)
        self.retry_after = retry_after


class FinlexUpstreamError(RuntimeError):
    """Raised on non-404 upstream errors from Finlex Open Data API."""

    def __init__(self, status_code: int, message: str):
        super().__init__(message)
        self.status_code = status_code


class FinlexApiClient:
    """Async HTTP client for Finlex Open Data REST API v1.

    Designed to keep the application lightweight:
    - Fetches pure gzipped AKN XML snapshots for text & diff compilation
      (never downloads heavy /main.akn ZIP bundles containing PDFs/images/swe@).
    - Streams heavy media (images, attachments, corrigenda PDFs) strictly on demand
      via Finlex HATEOAS endpoints.
    - Enforces required User-Agent header, bounded concurrency, and 429 retry/backoff.
    """

    def __init__(
        self,
        base_url: Optional[str] = None,
        user_agent: Optional[str] = None,
        max_concurrency: int = 5,
        timeout: float = 25.0,
        max_retries: int = 5,
        min_request_interval: float = 0.0,
        transport: Optional[httpx.AsyncBaseTransport] = None,
    ) -> None:
        self.base_url = (base_url or os.environ.get("FINLEX_API_BASE_URL") or DEFAULT_FINLEX_API_BASE).rstrip("/")
        self.user_agent = user_agent or os.environ.get("FINLEX_USER_AGENT") or DEFAULT_USER_AGENT
        self.max_retries = max_retries
        self.min_request_interval = max(0.0, min_request_interval)
        self._sem = asyncio.Semaphore(max(1, max_concurrency))
        self._pace_lock = asyncio.Lock()
        self._next_allowed_at = 0.0
        self._cooldown_until = 0.0
        self._client = httpx.AsyncClient(
            base_url=self.base_url,
            headers={
                "User-Agent": self.user_agent,
                "Accept-Encoding": "gzip",
            },
            timeout=httpx.Timeout(timeout, connect=10.0),
            follow_redirects=True,
            transport=transport,
        )

    async def aclose(self) -> None:
        await self._client.aclose()

    async def _wait_for_turn(self) -> None:
        if self.min_request_interval <= 0.0 and self._cooldown_until <= time.monotonic():
            return
        async with self._pace_lock:
            now = time.monotonic()
            target = max(self._next_allowed_at, self._cooldown_until)
            if target > now:
                await asyncio.sleep(target - now)
                now = time.monotonic()
            if self.min_request_interval > 0.0:
                self._next_allowed_at = now + self.min_request_interval

    async def _request(
        self,
        path: str,
        *,
        params: Optional[dict[str, Any]] = None,
        accept: str = "*/*",
        allow_404: bool = False,
    ) -> Optional[httpx.Response]:
        headers = {"Accept": accept}
        last_retry_after = 20.0

        for attempt in range(self.max_retries + 1):
            await self._wait_for_turn()
            async with self._sem:
                try:
                    resp = await self._client.get(path, params=params, headers=headers)
                except httpx.TimeoutException as exc:
                    if attempt < self.max_retries:
                        await asyncio.sleep(0.5 * (2**attempt))
                        continue
                    raise FinlexUpstreamError(504, f"Finlex API timeout on {path}: {exc}") from exc
                except httpx.HTTPError as exc:
                    if attempt < self.max_retries:
                        await asyncio.sleep(0.5 * (2**attempt))
                        continue
                    raise FinlexUpstreamError(502, f"Finlex API network error on {path}: {exc}") from exc

            if resp.status_code == 200:
                return resp
            if resp.status_code == 404 and allow_404:
                return None

            if resp.status_code == 429:
                retry_hdr = resp.headers.get("Retry-After")
                delay: Optional[float] = None
                if retry_hdr is not None:
                    try:
                        delay = min(max(0.0, float(retry_hdr)), 120.0)
                    except ValueError:
                        delay = None
                if delay is None:
                    delay = min(90.0, 20.0 * (attempt + 1))
                last_retry_after = delay
                self._cooldown_until = max(self._cooldown_until, time.monotonic() + delay)
                if attempt < self.max_retries:
                    logger.warning("Finlex API 429 on %s; shared cooldown %.1fs", path, delay)
                    await asyncio.sleep(delay)
                    continue
                raise FinlexRateLimitError(retry_after=last_retry_after)

            if resp.status_code in (500, 502, 503, 504) and attempt < self.max_retries:
                await asyncio.sleep(0.6 * (2**attempt))
                continue

            raise FinlexUpstreamError(
                resp.status_code,
                f"Finlex API HTTP {resp.status_code} on {path}",
            )

        raise FinlexRateLimitError(retry_after=last_retry_after)

    async def list_act_fin_versions(self, year: str, number: str, max_pages: int = 60) -> list[tuple[str, str]]:
        """List all Finnish consolidated snapshots as (folder_name, folder_version_key) pairs.

        Uses /akn/fi/act/statute-consolidated/list?format=json with lastSeen pagination
        (limit=10 max per OpenAPI v0.4.0) and stops early once past /fin@ into /swe@.
        """
        versions: list[tuple[str, str]] = []
        seen_folders: set[str] = set()
        last_seen: Optional[str] = None
        expected_prefix = f"/akn/fi/act/statute-consolidated/{year}/{number}/"

        for _ in range(max_pages):
            params: dict[str, Any] = {
                "format": "json",
                "startYear": year,
                "endYear": year,
                "documentNumber": number,
                "limit": 10,
            }
            if last_seen:
                params["lastSeen"] = last_seen

            resp = await self._request(
                "/akn/fi/act/statute-consolidated/list",
                params=params,
                accept="application/json",
                allow_404=True,
            )
            if resp is None:
                break

            items = resp.json()
            if not isinstance(items, list) or not items:
                break

            hit_swe_after_fin = False
            for item in items:
                uri = item.get("akn_uri", "") if isinstance(item, dict) else ""
                if not uri:
                    continue
                akn_idx = uri.find("/akn/")
                rel_uri = uri[akn_idx:] if akn_idx >= 0 else uri
                if not rel_uri.startswith(expected_prefix):
                    continue
                fm = FIN_VERSION_RE.search(rel_uri)
                if fm:
                    folder_name, vkey = fm.group(1), fm.group(2)
                    if folder_name not in seen_folders:
                        seen_folders.add(folder_name)
                        versions.append((folder_name, vkey))
                elif seen_folders and SWE_VERSION_RE.search(rel_uri):
                    # In URI sort order fin@* precedes swe@*; once we hit swe@ we have all fin@ snapshots
                    hit_swe_after_fin = True

            if hit_swe_after_fin or len(items) < 10:
                break

            tail_uri = items[-1].get("akn_uri", "")
            idx = tail_uri.find("/akn/")
            next_cursor = tail_uri[idx:] if idx >= 0 else tail_uri
            if not next_cursor or next_cursor == last_seen:
                break
            last_seen = next_cursor

        # Sort chronologically: fin@ base first, then fin@YYYYNNNN ascending
        versions.sort(key=lambda pair: (0 if pair[1] == "" else 1, pair[0]))
        return versions

    async def fetch_act_version_xml(
        self,
        year: str,
        number: str,
        lang_and_version: str = "fin@latest",
    ) -> Optional[bytes]:
        """Fetch a single consolidated Finnish AKN XML document (pure text, gzipped)."""
        encoded_num = quote(number, safe="")
        encoded_ver = quote(lang_and_version, safe="")
        path = f"/akn/fi/act/statute-consolidated/{year}/{encoded_num}/{encoded_ver}"
        resp = await self._request(path, accept="application/xml", allow_404=True)
        return resp.content if resp is not None else None

    async def fetch_all_fin_snapshots(
        self,
        year: str,
        number: str,
    ) -> list[tuple[str, str, bytes]]:
        """Fetch all Finnish consolidated XML snapshots for an act without downloading PDFs/images."""
        versions = await self.list_act_fin_versions(year, number)
        if not versions:
            latest_xml = await self.fetch_act_version_xml(year, number, "fin@latest")
            if not latest_xml:
                return []
            return [("fin@", "", latest_xml)]

        async def _fetch_one(folder_name: str, vkey: str) -> Optional[tuple[str, str, bytes]]:
            xml_bytes = await self.fetch_act_version_xml(year, number, folder_name)
            if not xml_bytes:
                return None
            return (folder_name, vkey, xml_bytes)

        results = await asyncio.gather(*(_fetch_one(fn, vk) for fn, vk in versions))
        return [r for r in results if r is not None]

    async def search_acts(
        self,
        *,
        title_contains: Optional[str] = None,
        keyword: Optional[str] = None,
        year: Optional[str] = None,
        document_number: Optional[str] = None,
        is_in_force: Optional[bool] = None,
        limit: int = 10,
    ) -> list[dict[str, Any]]:
        """Search consolidated Finnish acts via Finlex API and extract lightweight CatalogEntry dicts."""
        params: dict[str, Any] = {
            "langAndVersion": "fin@latest",
            "limit": max(1, min(10, limit)),
        }
        if title_contains:
            params["titleContains"] = title_contains
        if keyword:
            params["keyword"] = keyword
        if year:
            params["startYear"] = year
            params["endYear"] = year
        if document_number:
            params["documentNumber"] = document_number
        if is_in_force is not None:
            params["isInForce"] = "true" if is_in_force else "false"

        resp = await self._request(
            "/akn/fi/act/statute-consolidated",
            params=params,
            accept="application/xml",
            allow_404=True,
        )
        if resp is None:
            return []
        return parse_akn_xml_list_catalog(resp.content)

    async def fetch_media_asset(
        self,
        year: str,
        number: str,
        rel_path: str,
        preferred_versions: Optional[list[str]] = None,
    ) -> Optional[tuple[bytes, str]]:
        """Lazily fetch a single image, attachment, or corrigendum PDF via Finlex HATEOAS endpoints.

        Note: Live verification showed fin@latest returns 404 for /corrigenda/{file},
        whereas concrete versions (fin@YYYYNNNN or fin@) return 200 application/pdf.
        """
        cleaned = rel_path.lstrip("/")
        if cleaned.startswith("media/"):
            cleaned = cleaned[len("media/") :]

        is_corrigendum = cleaned.startswith("corrigenda/")
        filename = cleaned[len("corrigenda/") :] if is_corrigendum else cleaned
        if not filename or ".." in filename or "/" in filename:
            return None

        candidates: list[str] = []
        for ver in preferred_versions or []:
            if ver and ver not in candidates:
                if is_corrigendum and ver == "fin@latest":
                    continue
                candidates.append(ver)
        if not is_corrigendum and "fin@latest" not in candidates:
            candidates.append("fin@latest")
        if "fin@" not in candidates:
            candidates.append("fin@")

        encoded_num = quote(number, safe="")
        encoded_file = quote(filename, safe="")
        segment = "corrigenda" if is_corrigendum else "media"

        for ver in candidates:
            encoded_ver = quote(ver, safe="")
            path = f"/akn/fi/act/statute-consolidated/{year}/{encoded_num}/{encoded_ver}/{segment}/{encoded_file}"
            resp = await self._request(path, accept="*/*", allow_404=True)
            if resp is not None:
                ctype = resp.headers.get("content-type", "application/octet-stream").split(";")[0].strip()
                return resp.content, ctype

        return None

    async def fetch_main_pdf(
        self,
        year: str,
        number: str,
        preferred_versions: Optional[list[str]] = None,
    ) -> Optional[bytes]:
        """Lazily fetch the official main.pdf rendition of a consolidated statute if available."""
        candidates: list[str] = []
        for ver in preferred_versions or []:
            if ver and ver not in candidates:
                candidates.append(ver)
        for fallback in ("fin@latest", "fin@"):
            if fallback not in candidates:
                candidates.append(fallback)

        encoded_num = quote(number, safe="")
        for ver in candidates:
            encoded_ver = quote(ver, safe="")
            path = f"/akn/fi/act/statute-consolidated/{year}/{encoded_num}/{encoded_ver}/main.pdf"
            resp = await self._request(path, accept="application/pdf", allow_404=True)
            if resp is not None:
                return resp.content
        return None
