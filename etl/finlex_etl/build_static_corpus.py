from __future__ import annotations

import argparse
import asyncio
import gzip
import json
import logging
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Optional

from .diff_engine import compile_act_bundle
from .finlex_client import FinlexApiClient
from .parser import parse_snapshot_bytes

logger = logging.getLogger(__name__)

# 50 major Finnish consolidated statutes (all verified live HTTP 200 on opendata.finlex.fi)
TOP_50_WORK_IDS: list[str] = [
    "2018/729",
    "2014/527",
    "1889/39-001",
    "1999/731",
    "1734/4-000",
    "2001/55",
    "2006/624",
    "2009/1599",
    "2011/646",
    "2003/434",
    "1999/621",
    "2018/1050",
    "2015/410",
    "1978/38",
    "1995/481",
    "1995/540",
    "1929/228",
    "1974/412",
    "1987/355",
    "1965/40",
    "1929/234",
    "1961/404",
    "1994/543",
    "2003/728",
    "1997/1336",
    "2019/872",
    "2005/162",
    "2002/738",
    "2021/1333",
    "1992/1535",
    "1993/1501",
    "1995/1558",
    "1968/360",
    "2016/1397",
    "2011/948",
    "1997/689",
    "2019/808",
    "2011/806",
    "2011/805",
    "2011/872",
    "2007/705",
    "2004/120",
    "2023/9",
    "2011/587",
    "1999/132",
    "2023/751",
    "2011/621",
    "1994/1415",
    "2017/79",
    "2010/1326",
]


def _work_id_to_slug(work_id: str) -> str:
    return work_id.replace("/", "_")


def _bundle_to_catalog_entry(bundle: dict[str, Any]) -> dict[str, Any]:
    work_id = bundle["workId"]
    slug = _work_id_to_slug(work_id)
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
        "bundleFile": f"data/acts/{slug}.json.gz",
    }


def _write_gz_json(path: Path, payload: Any) -> int:
    raw = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    gz = gzip.compress(raw, compresslevel=9)
    tmp = path.with_suffix(".tmp")
    tmp.write_bytes(gz)
    tmp.replace(path)
    return len(gz)


def _load_existing_catalog(catalog_path: Path) -> dict[str, dict[str, Any]]:
    if not catalog_path.is_file():
        return {}
    try:
        data = json.loads(gzip.decompress(catalog_path.read_bytes()).decode("utf-8"))
        if isinstance(data, list):
            return {e["workId"]: e for e in data if isinstance(e, dict) and "workId" in e}
    except Exception as exc:
        logger.warning("Could not read existing catalog %s: %s", catalog_path, exc)
    return {}


async def build_static_corpus(
    out_dir: Path,
    work_ids: Optional[list[str]] = None,
    *,
    skip_existing: bool = False,
    concurrency: int = 2,
    act_workers: int = 1,
    client: Optional[FinlexApiClient] = None,
) -> tuple[dict[str, Any], int]:
    """Fetch, compile, and write static gzipped ActBundles + catalog + manifest.

    Returns (manifest_dict, failure_count).
    """
    targets = list(work_ids if work_ids is not None else TOP_50_WORK_IDS)
    acts_dir = out_dir / "acts"
    acts_dir.mkdir(parents=True, exist_ok=True)
    catalog_path = out_dir / "catalog.json.gz"
    manifest_path = out_dir / "manifest.json"

    existing_catalog = _load_existing_catalog(catalog_path) if skip_existing else {}

    owns_client = client is None
    api_client = client or FinlexApiClient(max_concurrency=concurrency, min_request_interval=0.25)
    act_sem = asyncio.Semaphore(max(1, act_workers))

    total = len(targets)
    completed = 0
    failures = 0
    entries: list[dict[str, Any]] = []
    bundle_bytes_by_id: dict[str, int] = {}

    async def process_one(work_id: str) -> None:
        nonlocal completed, failures
        slug = _work_id_to_slug(work_id)
        out_path = acts_dir / f"{slug}.json.gz"

        async with act_sem:
            if skip_existing and out_path.is_file():
                try:
                    entry = existing_catalog.get(work_id)
                    if entry is None:
                        bundle = json.loads(gzip.decompress(out_path.read_bytes()).decode("utf-8"))
                        entry = _bundle_to_catalog_entry(bundle)
                    size = out_path.stat().st_size
                    entries.append(entry)
                    bundle_bytes_by_id[work_id] = size
                    completed += 1
                    print(
                        f"[{completed}/{total}] {work_id} -> cached "
                        f"({entry['versionCount']} v., {size / 1024:.1f} kB)",
                        flush=True,
                    )
                    return
                except Exception as exc:
                    logger.warning("Rebuilding corrupt cached bundle %s: %s", out_path, exc)

            try:
                year, number = work_id.split("/", 1)
                raw_snaps = await api_client.fetch_all_fin_snapshots(year, number)
                if not raw_snaps:
                    raise RuntimeError(f"No Finnish consolidated snapshots returned for {work_id}")
                parsed = [
                    parse_snapshot_bytes(
                        xml_bytes,
                        work_id=work_id,
                        folder_name=folder_name,
                        folder_version_key=vkey,
                    )
                    for folder_name, vkey, xml_bytes in raw_snaps
                ]
                bundle = compile_act_bundle(parsed)
                size = _write_gz_json(out_path, bundle)
                entry = _bundle_to_catalog_entry(bundle)
                entries.append(entry)
                bundle_bytes_by_id[work_id] = size
                completed += 1
                print(
                    f"[{completed}/{total}] {work_id} -> {entry['versionCount']} versions, "
                    f"{size / 1024:.1f} kB",
                    flush=True,
                )
            except Exception as exc:
                failures += 1
                completed += 1
                print(f"[{completed}/{total}] {work_id} -> FAILED: {exc}", file=sys.stderr, flush=True)

    try:
        await asyncio.gather(*(process_one(wid) for wid in targets))
    finally:
        if owns_client:
            await api_client.aclose()

    entries.sort(key=lambda e: (-e["versionCount"], -e["amendmentCount"], e["workId"]))
    catalog_bytes = _write_gz_json(catalog_path, entries)
    total_bundle_bytes = sum(bundle_bytes_by_id.values())

    manifest: dict[str, Any] = {
        "generatedAt": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
        "actCount": len(entries),
        "totalBundleBytes": total_bundle_bytes,
        "catalogBytes": catalog_bytes,
        "workIds": [e["workId"] for e in entries],
    }
    manifest_path.write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

    print(
        f"\nBuilt {len(entries)}/{total} acts ({failures} failed) | "
        f"bundles={total_bundle_bytes / (1024 * 1024):.2f} MB | "
        f"catalog={catalog_bytes / 1024:.1f} kB",
        flush=True,
    )
    return manifest, failures


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Build static gzipped top-50 Finlex ActBundles for pure GitHub Pages hosting"
    )
    parser.add_argument(
        "--out",
        default="../web/public/data",
        help="Output directory (default: ../web/public/data)",
    )
    parser.add_argument(
        "--limit",
        type=int,
        default=None,
        help="Optionally limit to the first N acts in TOP_50_WORK_IDS",
    )
    parser.add_argument(
        "--skip-existing",
        action="store_true",
        help="Skip acts whose acts/{slug}.json.gz already exists and reuse their metadata",
    )
    parser.add_argument(
        "--concurrency",
        type=int,
        default=6,
        help="Shared upstream Finlex API HTTP concurrency (default: 6)",
    )
    parser.add_argument(
        "--act-workers",
        type=int,
        default=3,
        help="Maximum acts compiled in parallel (default: 3)",
    )
    args = parser.parse_args()

    logging.basicConfig(level=logging.WARNING, format="%(asctime)s %(levelname)s %(name)s: %(message)s")

    work_ids = TOP_50_WORK_IDS[: args.limit] if args.limit is not None else list(TOP_50_WORK_IDS)
    out_dir = Path(args.out)

    manifest, _failures = asyncio.run(
        build_static_corpus(
            out_dir,
            work_ids,
            skip_existing=args.skip_existing,
            concurrency=args.concurrency,
            act_workers=args.act_workers,
        )
    )

    if len(work_ids) > 0 and manifest["actCount"] < 0.8 * len(work_ids):
        print(
            f"ERROR: Only {manifest['actCount']}/{len(work_ids)} acts succeeded (<80% threshold).",
            file=sys.stderr,
        )
        sys.exit(1)


if __name__ == "__main__":
    main()
