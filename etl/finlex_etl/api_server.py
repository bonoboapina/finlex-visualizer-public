from __future__ import annotations

import argparse
import asyncio
import gzip
import json
import logging
import os
import re
import sqlite3
import time
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any, Optional

import uvicorn
from fastapi import FastAPI, HTTPException, Query, Response
from fastapi.middleware.cors import CORSMiddleware

from .diff_engine import compile_act_bundle
from .finlex_client import FinlexApiClient, FinlexRateLimitError, FinlexUpstreamError
from .parser import extract_catalog_entry_from_root, parse_snapshot_bytes
from .starter_catalog import STARTER_CATALOG

logger = logging.getLogger(__name__)

WORK_ID_SLUG_RE = re.compile(r"^(\d{4})_([0-9A-Za-z-]+)$")
DOC_NUM_QUERY_RE = re.compile(r"^\s*(\d{1,5}(?:-\d{1,4})?)\s*/\s*(\d{4})\s*$")
WORK_ID_QUERY_RE = re.compile(r"^\s*(\d{4})\s*/\s*(\d{1,5}(?:-\d{1,4})?)\s*$")


class LightweightTextCache:
    """SQLite + gzipped JSON cache storing ONLY lightweight text ASTs and metadata.

    Heavy binary assets (images, corrigenda PDFs, main.pdf) are NOT stored here;
    they are streamed on demand from Finlex HATEOAS endpoints only when viewed.
    """

    def __init__(self, cache_dir: Path) -> None:
        self.cache_dir = cache_dir
        self.acts_dir = cache_dir / "acts"
        self.acts_dir.mkdir(parents=True, exist_ok=True)
        self.db_path = cache_dir / "catalog.sqlite"
        self._init_db()
        self._seed_starter_catalog()

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(str(self.db_path), timeout=15)
        conn.row_factory = sqlite3.Row
        return conn

    def _init_db(self) -> None:
        with self._connect() as conn:
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS catalog (
                    work_id TEXT PRIMARY KEY,
                    doc_number TEXT NOT NULL,
                    title TEXT NOT NULL,
                    eli_uri TEXT NOT NULL DEFAULT '',
                    is_in_force INTEGER NOT NULL DEFAULT 1,
                    date_issued TEXT,
                    administrative_branch TEXT,
                    type_statute TEXT,
                    keywords_json TEXT NOT NULL DEFAULT '[]',
                    version_count INTEGER NOT NULL DEFAULT 1,
                    amendment_count INTEGER NOT NULL DEFAULT 0,
                    latest_version_id TEXT NOT NULL DEFAULT 'latest',
                    latest_folder_name TEXT NOT NULL DEFAULT 'fin@',
                    latest_date TEXT,
                    node_count INTEGER NOT NULL DEFAULT 0,
                    bundle_file TEXT NOT NULL,
                    is_hydrated INTEGER NOT NULL DEFAULT 0,
                    updated_at REAL NOT NULL
                )
                """
            )
            conn.execute("CREATE INDEX IF NOT EXISTS idx_catalog_title ON catalog(title)")
            conn.commit()

    def _seed_starter_catalog(self) -> None:
        now = time.time()
        with self._connect() as conn:
            for entry in STARTER_CATALOG:
                conn.execute(
                    """
                    INSERT OR IGNORE INTO catalog (
                        work_id, doc_number, title, eli_uri, is_in_force, date_issued,
                        administrative_branch, type_statute, keywords_json,
                        version_count, amendment_count, latest_version_id,
                        latest_folder_name, latest_date, node_count, bundle_file,
                        is_hydrated, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
                    """,
                    (
                        entry["workId"],
                        entry["docNumber"],
                        entry["title"],
                        entry.get("eliUri", ""),
                        1 if entry.get("isInForce", True) else 0,
                        entry.get("dateIssued"),
                        entry.get("administrativeBranch"),
                        entry.get("typeStatute"),
                        json.dumps(entry.get("keywords", []), ensure_ascii=False),
                        entry.get("versionCount", 1),
                        entry.get("amendmentCount", 0),
                        entry.get("latestVersionId", "latest"),
                        "fin@",
                        entry.get("latestDate"),
                        entry.get("nodeCount", 0),
                        entry["bundleFile"],
                        now,
                    ),
                )
            conn.commit()

    @staticmethod
    def _row_to_entry(row: sqlite3.Row) -> dict[str, Any]:
        return {
            "workId": row["work_id"],
            "docNumber": row["doc_number"],
            "title": row["title"],
            "eliUri": row["eli_uri"],
            "isInForce": bool(row["is_in_force"]),
            "dateIssued": row["date_issued"],
            "administrativeBranch": row["administrative_branch"],
            "typeStatute": row["type_statute"],
            "keywords": json.loads(row["keywords_json"] or "[]"),
            "versionCount": row["version_count"],
            "amendmentCount": row["amendment_count"],
            "latestVersionId": row["latest_version_id"],
            "latestDate": row["latest_date"],
            "nodeCount": row["node_count"],
            "bundleFile": row["bundle_file"],
        }

    def upsert_catalog_entry(
        self,
        entry: dict[str, Any],
        *,
        latest_folder_name: Optional[str] = None,
        is_hydrated: bool = False,
    ) -> None:
        now = time.time()
        with self._connect() as conn:
            existing = conn.execute(
                "SELECT latest_folder_name, is_hydrated, node_count, version_count, amendment_count FROM catalog WHERE work_id = ?",
                (entry["workId"],),
            ).fetchone()

            folder = latest_folder_name or (existing["latest_folder_name"] if existing else "fin@")
            hydrated = 1 if (is_hydrated or (existing and existing["is_hydrated"])) else 0
            node_count = entry.get("nodeCount") or (existing["node_count"] if existing else 0)
            version_count = entry.get("versionCount", 1)
            amendment_count = entry.get("amendmentCount", 0)
            if existing and existing["is_hydrated"] and not is_hydrated:
                version_count = max(version_count, existing["version_count"])
                amendment_count = max(amendment_count, existing["amendment_count"])

            conn.execute(
                """
                INSERT INTO catalog (
                    work_id, doc_number, title, eli_uri, is_in_force, date_issued,
                    administrative_branch, type_statute, keywords_json,
                    version_count, amendment_count, latest_version_id,
                    latest_folder_name, latest_date, node_count, bundle_file,
                    is_hydrated, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(work_id) DO UPDATE SET
                    doc_number=excluded.doc_number,
                    title=excluded.title,
                    eli_uri=CASE WHEN excluded.eli_uri != '' THEN excluded.eli_uri ELSE catalog.eli_uri END,
                    is_in_force=excluded.is_in_force,
                    date_issued=COALESCE(excluded.date_issued, catalog.date_issued),
                    administrative_branch=COALESCE(excluded.administrative_branch, catalog.administrative_branch),
                    type_statute=COALESCE(excluded.type_statute, catalog.type_statute),
                    keywords_json=CASE WHEN excluded.keywords_json != '[]' THEN excluded.keywords_json ELSE catalog.keywords_json END,
                    version_count=excluded.version_count,
                    amendment_count=excluded.amendment_count,
                    latest_version_id=excluded.latest_version_id,
                    latest_folder_name=excluded.latest_folder_name,
                    latest_date=COALESCE(excluded.latest_date, catalog.latest_date),
                    node_count=excluded.node_count,
                    bundle_file=excluded.bundle_file,
                    is_hydrated=excluded.is_hydrated,
                    updated_at=excluded.updated_at
                """,
                (
                    entry["workId"],
                    entry["docNumber"],
                    entry["title"],
                    entry.get("eliUri", ""),
                    1 if entry.get("isInForce", True) else 0,
                    entry.get("dateIssued"),
                    entry.get("administrativeBranch"),
                    entry.get("typeStatute"),
                    json.dumps(entry.get("keywords", []), ensure_ascii=False),
                    version_count,
                    amendment_count,
                    entry.get("latestVersionId", "latest"),
                    folder,
                    entry.get("latestDate"),
                    node_count,
                    entry["bundleFile"],
                    hydrated,
                    now,
                ),
            )
            conn.commit()

    def list_catalog(self) -> list[dict[str, Any]]:
        with self._connect() as conn:
            rows = conn.execute(
                "SELECT * FROM catalog ORDER BY is_hydrated DESC, version_count DESC, amendment_count DESC, work_id DESC"
            ).fetchall()
        return [self._row_to_entry(r) for r in rows]

    def search_local_catalog(self, query: str, limit: int = 20) -> list[dict[str, Any]]:
        terms = [t.lower() for t in query.strip().split() if t]
        if not terms:
            return self.list_catalog()[:limit]
        results: list[dict[str, Any]] = []
        for entry in self.list_catalog():
            hay = " ".join(
                [
                    entry["workId"],
                    entry["docNumber"],
                    entry["title"],
                    entry.get("administrativeBranch") or "",
                    " ".join(entry.get("keywords") or []),
                ]
            ).lower()
            if all(t in hay for t in terms):
                results.append(entry)
                if len(results) >= limit:
                    break
        return results

    def get_latest_folder_name(self, work_id: str) -> Optional[str]:
        with self._connect() as conn:
            row = conn.execute(
                "SELECT latest_folder_name FROM catalog WHERE work_id = ?",
                (work_id,),
            ).fetchone()
        return row["latest_folder_name"] if row else None

    def act_bundle_path(self, slug: str, latest_only: bool = False) -> Path:
        suffix = ".latest.json.gz" if latest_only else ".json.gz"
        return self.acts_dir / f"{slug}{suffix}"

    def read_bundle_gz(self, slug: str, latest_only: bool = False) -> Optional[bytes]:
        path = self.act_bundle_path(slug, latest_only=latest_only)
        if path.is_file():
            return path.read_bytes()
        return None

    def write_bundle_gz(self, slug: str, bundle: dict[str, Any], latest_only: bool = False) -> bytes:
        raw = json.dumps(bundle, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        gz = gzip.compress(raw, compresslevel=6)
        path = self.act_bundle_path(slug, latest_only=latest_only)
        tmp = path.with_suffix(".tmp")
        tmp.write_bytes(gz)
        tmp.replace(path)
        return gz

    def stats(self) -> dict[str, Any]:
        full_files = [p for p in self.acts_dir.glob("*.json.gz") if not p.name.endswith(".latest.json.gz")]
        latest_files = list(self.acts_dir.glob("*.latest.json.gz"))
        total_bytes = sum(p.stat().st_size for p in full_files) + sum(p.stat().st_size for p in latest_files)
        if self.db_path.is_file():
            total_bytes += self.db_path.stat().st_size
        with self._connect() as conn:
            catalog_count = conn.execute("SELECT COUNT(*) FROM catalog").fetchone()[0]
            hydrated_count = conn.execute("SELECT COUNT(*) FROM catalog WHERE is_hydrated = 1").fetchone()[0]
        return {
            "cachedFullActs": len(full_files),
            "cachedLatestPreviews": len(latest_files),
            "catalogEntries": catalog_count,
            "hydratedCatalogEntries": hydrated_count,
            "totalCacheBytes": total_bytes,
            "mediaCachedBytes": 0,
        }

    def clear_acts(self) -> int:
        removed = 0
        for p in self.acts_dir.glob("*.json.gz"):
            p.unlink(missing_ok=True)
            removed += 1
        return removed


def _parse_slug(slug: str) -> tuple[str, str, str]:
    m = WORK_ID_SLUG_RE.match(slug)
    if not m:
        raise HTTPException(status_code=400, detail=f"Invalid act slug: {slug}")
    year, number = m.group(1), m.group(2)
    return year, number, f"{year}/{number}"


def _parse_direct_work_id(query: str) -> Optional[tuple[str, str, str]]:
    m1 = WORK_ID_QUERY_RE.match(query)
    if m1:
        year, num = m1.group(1), m1.group(2)
        return year, num, f"{year}/{num}"
    m2 = DOC_NUM_QUERY_RE.match(query)
    if m2:
        num, year = m2.group(1), m2.group(2)
        return year, num, f"{year}/{num}"
    return None


def _bundle_to_catalog_entry(bundle: dict[str, Any]) -> dict[str, Any]:
    work_id = bundle["workId"]
    slug = work_id.replace("/", "_")
    versions = bundle.get("versions", [])
    latest_v = versions[-1] if versions else {}
    meta = bundle.get("metadata", {})
    return {
        "workId": work_id,
        "docNumber": bundle.get("docNumber") or "/".join(reversed(work_id.split("/", 1))),
        "title": bundle.get("title") or work_id,
        "eliUri": bundle.get("eliUri", ""),
        "isInForce": bool(bundle.get("isInForce", True)),
        "dateIssued": meta.get("dateIssued"),
        "administrativeBranch": meta.get("administrativeBranch"),
        "typeStatute": meta.get("typeStatute"),
        "keywords": meta.get("keywords", []),
        "versionCount": max(1, len(versions)),
        "amendmentCount": max(0, len(versions) - 1),
        "latestVersionId": latest_v.get("versionId", "latest"),
        "latestDate": latest_v.get("dateEntryIntoForce") or latest_v.get("dateConsolidated"),
        "nodeCount": len(bundle.get("nodes", {})),
        "bundleFile": f"acts/{slug}.json.gz",
    }


def create_app(
    *,
    cache_dir: Optional[Path] = None,
    client: Optional[FinlexApiClient] = None,
) -> FastAPI:
    resolved_cache_dir = cache_dir or Path(
        os.environ.get("FINLEX_CACHE_DIR", str(Path(__file__).resolve().parents[2] / ".cache"))
    )
    cache = LightweightTextCache(resolved_cache_dir)
    owns_client = client is None
    api_client = client or FinlexApiClient()
    act_locks: dict[str, asyncio.Lock] = {}

    def get_lock(key: str) -> asyncio.Lock:
        lock = act_locks.get(key)
        if lock is None:
            lock = asyncio.Lock()
            act_locks[key] = lock
        return lock

    @asynccontextmanager
    async def lifespan(_app: FastAPI):
        yield
        if owns_client:
            await api_client.aclose()

    app = FastAPI(
        title="Finlex Visualizer API-Only Data Server",
        version="0.2.0",
        lifespan=lifespan,
    )
    app.add_middleware(
        CORSMiddleware,
        allow_origins=["*"],
        allow_methods=["GET", "DELETE", "OPTIONS"],
        allow_headers=["*"],
        expose_headers=[
            "X-Finlex-Bundle-Mode",
            "X-Finlex-Cache",
            "X-Finlex-Version-Count",
            "X-Finlex-Rate-Limited",
        ],
    )

    @app.get("/api/health")
    async def health() -> dict[str, Any]:
        return {
            "status": "ok",
            "mode": "api-only",
            "upstream": api_client.base_url,
            "cache": cache.stats(),
        }

    @app.get("/api/cache/stats")
    async def cache_stats() -> dict[str, Any]:
        return cache.stats()

    @app.delete("/api/cache")
    async def clear_cache() -> dict[str, Any]:
        removed = cache.clear_acts()
        return {"removedBundles": removed, "cache": cache.stats()}

    @app.get("/catalog.json.gz")
    async def get_catalog() -> Response:
        entries = cache.list_catalog()
        raw = json.dumps(entries, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        gz = gzip.compress(raw, compresslevel=6)
        return Response(
            content=gz,
            media_type="application/json; charset=utf-8",
            headers={
                "Content-Encoding": "gzip",
                "Cache-Control": "no-cache",
            },
        )

    @app.get("/api/search")
    async def search_acts(
        q: str = Query("", min_length=0, max_length=120),
        limit: int = Query(10, ge=1, le=20),
    ) -> dict[str, Any]:
        cleaned = q.strip()
        local_hits = cache.search_local_catalog(cleaned, limit=limit)
        if len(cleaned) < 2:
            return {"results": local_hits, "source": "cache", "rateLimited": False}

        live_hits: list[dict[str, Any]] = []
        rate_limited = False

        try:
            direct = _parse_direct_work_id(cleaned)
            if direct:
                year, number, work_id = direct
                xml_bytes = await api_client.fetch_act_version_xml(year, number, "fin@latest")
                if xml_bytes:
                    from lxml import etree
                    from .parser import _XML_PARSER, infer_identity_from_root

                    root = etree.fromstring(xml_bytes, _XML_PARSER)
                    _, folder_name, _ = infer_identity_from_root(root)
                    entry = extract_catalog_entry_from_root(root)
                    if entry:
                        cache.upsert_catalog_entry(entry, latest_folder_name=folder_name)
                        live_hits.append(entry)
                else:
                    # Try searching by document number (e.g. 39/1889 -> 1889/39-001)
                    by_num = await api_client.search_acts(year=year, document_number=number, limit=min(limit, 10))
                    for entry in by_num:
                        cache.upsert_catalog_entry(entry)
                        live_hits.append(entry)
            else:
                live_hits = await api_client.search_acts(title_contains=cleaned, limit=min(limit, 10))
                if not live_hits:
                    live_hits = await api_client.search_acts(keyword=cleaned, limit=min(limit, 10))
                for entry in live_hits:
                    cache.upsert_catalog_entry(entry)
        except FinlexRateLimitError:
            rate_limited = True
        except FinlexUpstreamError as exc:
            logger.warning("Upstream Finlex search failed for %r: %s", cleaned, exc)

        # Merge deduplicated results: live exact hits + local hits
        merged: list[dict[str, Any]] = []
        seen: set[str] = set()
        for entry in [*live_hits, *local_hits]:
            wid = entry["workId"]
            if wid not in seen:
                seen.add(wid)
                merged.append(entry)
            if len(merged) >= limit:
                break

        return {
            "results": merged,
            "source": "live" if live_hits else "cache",
            "rateLimited": rate_limited,
        }

    @app.get("/acts/{slug}.json.gz")
    async def get_act_bundle(
        slug: str,
        mode: str = Query("full", pattern="^(full|latest)$"),
        refresh: bool = Query(False),
    ) -> Response:
        year, number, work_id = _parse_slug(slug)

        # If full cache exists and not refreshing, always serve the full bundle immediately!
        if not refresh:
            full_cached = cache.read_bundle_gz(slug, latest_only=False)
            if full_cached is not None:
                return Response(
                    content=full_cached,
                    media_type="application/json; charset=utf-8",
                    headers={
                        "Content-Encoding": "gzip",
                        "Cache-Control": "public, max-age=300",
                        "X-Finlex-Bundle-Mode": "full",
                        "X-Finlex-Cache": "hit",
                    },
                )

        if mode == "latest":
            if not refresh:
                latest_cached = cache.read_bundle_gz(slug, latest_only=True)
                if latest_cached is not None:
                    return Response(
                        content=latest_cached,
                        media_type="application/json; charset=utf-8",
                        headers={
                            "Content-Encoding": "gzip",
                            "Cache-Control": "public, max-age=120",
                            "X-Finlex-Bundle-Mode": "latest",
                            "X-Finlex-Cache": "hit",
                        },
                    )

            async with get_lock(f"{work_id}:latest"):
                if not refresh:
                    full_cached = cache.read_bundle_gz(slug, latest_only=False)
                    if full_cached is not None:
                        return Response(
                            content=full_cached,
                            media_type="application/json; charset=utf-8",
                            headers={
                                "Content-Encoding": "gzip",
                                "Cache-Control": "public, max-age=300",
                                "X-Finlex-Bundle-Mode": "full",
                                "X-Finlex-Cache": "hit",
                            },
                        )

                try:
                    xml_bytes = await api_client.fetch_act_version_xml(year, number, "fin@latest")
                except FinlexRateLimitError as exc:
                    raise HTTPException(
                        status_code=429,
                        detail=str(exc),
                        headers={"Retry-After": str(int(exc.retry_after))},
                    ) from exc
                except FinlexUpstreamError as exc:
                    raise HTTPException(status_code=502, detail=str(exc)) from exc

                if not xml_bytes:
                    raise HTTPException(status_code=404, detail=f"Statute {work_id} not found in Finlex API")

                snap = parse_snapshot_bytes(xml_bytes, work_id=work_id)
                bundle = compile_act_bundle([snap])
                # Single-version base acts need no separate full history fetch!
                is_single_base = snap.is_base
                gz = cache.write_bundle_gz(slug, bundle, latest_only=not is_single_base)
                cache.upsert_catalog_entry(
                    _bundle_to_catalog_entry(bundle),
                    latest_folder_name=snap.folder_name,
                    is_hydrated=is_single_base,
                )
                return Response(
                    content=gz,
                    media_type="application/json; charset=utf-8",
                    headers={
                        "Content-Encoding": "gzip",
                        "Cache-Control": "public, max-age=120",
                        "X-Finlex-Bundle-Mode": "full" if is_single_base else "latest",
                        "X-Finlex-Cache": "miss",
                    },
                )

        # Full multi-version history compilation (pure text XMLs, zero PDFs/images)
        async with get_lock(f"{work_id}:full"):
            if not refresh:
                full_cached = cache.read_bundle_gz(slug, latest_only=False)
                if full_cached is not None:
                    return Response(
                        content=full_cached,
                        media_type="application/json; charset=utf-8",
                        headers={
                            "Content-Encoding": "gzip",
                            "Cache-Control": "public, max-age=300",
                            "X-Finlex-Bundle-Mode": "full",
                            "X-Finlex-Cache": "hit",
                        },
                    )

            try:
                raw_snaps = await api_client.fetch_all_fin_snapshots(year, number)
            except FinlexRateLimitError as exc:
                raise HTTPException(
                    status_code=429,
                    detail=str(exc),
                    headers={"Retry-After": str(int(exc.retry_after))},
                ) from exc
            except FinlexUpstreamError as exc:
                raise HTTPException(status_code=502, detail=str(exc)) from exc

            if not raw_snaps:
                raise HTTPException(status_code=404, detail=f"Statute {work_id} not found in Finlex API")

            parsed = [
                parse_snapshot_bytes(xml_bytes, work_id=work_id, folder_name=folder_name, folder_version_key=vkey)
                for folder_name, vkey, xml_bytes in raw_snaps
            ]
            bundle = compile_act_bundle(parsed)
            gz = cache.write_bundle_gz(slug, bundle, latest_only=False)
            # Clean up superseded latest preview file to keep cache minimal
            cache.act_bundle_path(slug, latest_only=True).unlink(missing_ok=True)

            latest_folder = bundle["versions"][-1]["folderName"] if bundle.get("versions") else "fin@"
            cache.upsert_catalog_entry(
                _bundle_to_catalog_entry(bundle),
                latest_folder_name=latest_folder,
                is_hydrated=True,
            )

            return Response(
                content=gz,
                media_type="application/json; charset=utf-8",
                headers={
                    "Content-Encoding": "gzip",
                    "Cache-Control": "public, max-age=300",
                    "X-Finlex-Bundle-Mode": "full",
                    "X-Finlex-Cache": "miss",
                    "X-Finlex-Version-Count": str(len(bundle.get("versions", []))),
                },
            )

    @app.get("/media/{slug}/{rel_path:path}")
    async def proxy_media_on_demand(
        slug: str,
        rel_path: str,
        v: Optional[str] = Query(None, description="Optional Finlex langAndVersion e.g. fin@20230556"),
    ) -> Response:
        """Lazily stream heavy images or corrigenda PDFs directly from Finlex API on demand."""
        year, number, work_id = _parse_slug(slug)
        preferred: list[str] = []
        if v:
            preferred.append(v)
        cached_folder = cache.get_latest_folder_name(work_id)
        if cached_folder:
            preferred.append(cached_folder)

        try:
            asset = await api_client.fetch_media_asset(year, number, rel_path, preferred_versions=preferred)
        except FinlexRateLimitError as exc:
            raise HTTPException(
                status_code=429,
                detail=str(exc),
                headers={"Retry-After": str(int(exc.retry_after))},
            ) from exc
        except FinlexUpstreamError as exc:
            raise HTTPException(status_code=502, detail=str(exc)) from exc

        if asset is None:
            raise HTTPException(status_code=404, detail=f"Media asset not found: {rel_path}")

        data, content_type = asset
        return Response(
            content=data,
            media_type=content_type,
            headers={"Cache-Control": "public, max-age=86400"},
        )

    @app.get("/api/acts/{slug}/main.pdf")
    async def proxy_main_pdf_on_demand(
        slug: str,
        v: Optional[str] = Query(None),
    ) -> Response:
        year, number, work_id = _parse_slug(slug)
        preferred = [x for x in (v, cache.get_latest_folder_name(work_id)) if x]
        try:
            pdf = await api_client.fetch_main_pdf(year, number, preferred_versions=preferred)
        except FinlexRateLimitError as exc:
            raise HTTPException(status_code=429, detail=str(exc)) from exc
        except FinlexUpstreamError as exc:
            raise HTTPException(status_code=502, detail=str(exc)) from exc
        if pdf is None:
            raise HTTPException(status_code=404, detail=f"PDF not available for {work_id}")
        return Response(
            content=pdf,
            media_type="application/pdf",
            headers={"Cache-Control": "public, max-age=86400"},
        )

    return app


app = create_app()


def main() -> None:
    parser = argparse.ArgumentParser(description="Finlex Visualizer API-only on-demand data server")
    parser.add_argument("--host", default=os.environ.get("FINLEX_API_HOST", "0.0.0.0"))
    parser.add_argument("--port", type=int, default=int(os.environ.get("FINLEX_API_PORT", "8000")))
    parser.add_argument("--cache-dir", default=os.environ.get("FINLEX_CACHE_DIR", ""))
    args = parser.parse_args()

    if args.cache_dir:
        os.environ["FINLEX_CACHE_DIR"] = args.cache_dir

    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
    uvicorn.run(
        create_app(cache_dir=Path(args.cache_dir) if args.cache_dir else None),
        host=args.host,
        port=args.port,
    )


if __name__ == "__main__":
    main()
