from __future__ import annotations

import argparse
import concurrent.futures
import gzip
import json
import os
import shutil
import sqlite3
import sys
import time
from pathlib import Path
from typing import Any, Optional

from .diff_engine import compile_act_bundle, verify_bundle_roundtrip
from .parser import parse_snapshot


def discover_acts(raw_dir: Path, target_acts: Optional[set[str]] = None) -> list[dict[str, Any]]:
    acts: list[dict[str, Any]] = []
    if target_acts:
        for work_id in sorted(target_acts):
            act_dir = raw_dir / work_id
            if not act_dir.is_dir():
                raise FileNotFoundError(f"Act directory not found: {act_dir}")
            fin_versions = _scan_fin_versions(act_dir)
            if fin_versions:
                acts.append({"work_id": work_id, "fin_versions": fin_versions})
        return acts

    for year_entry in sorted(os.scandir(raw_dir), key=lambda e: e.name):
        if not year_entry.is_dir() or year_entry.name.startswith("."):
            continue
        for act_entry in sorted(os.scandir(year_entry.path), key=lambda e: e.name):
            if not act_entry.is_dir() or act_entry.name.startswith("."):
                continue
            work_id = f"{year_entry.name}/{act_entry.name}"
            fin_versions = _scan_fin_versions(Path(act_entry.path))
            if fin_versions:
                acts.append({"work_id": work_id, "fin_versions": fin_versions})
    return acts


def _scan_fin_versions(act_dir: Path) -> list[dict[str, str]]:
    versions: list[dict[str, str]] = []
    for child in os.scandir(act_dir):
        if not child.is_dir() or not child.name.startswith("fin@"):
            continue
        main_xml = Path(child.path) / "main.xml"
        if main_xml.is_file():
            versions.append({
                "folder": child.name,
                "version_key": child.name[4:],
                "path": str(main_xml),
            })
    versions.sort(key=lambda v: (0 if v["version_key"] == "" else 1, v["folder"]))
    return versions


def process_single_act(task: tuple[dict[str, Any], str, bool, bool]) -> dict[str, Any]:
    act_info, out_dir_str, verify, copy_media = task
    work_id: str = act_info["work_id"]
    out_dir = Path(out_dir_str)
    acts_out = out_dir / "acts"

    snapshots = [
        parse_snapshot(
            xml_path=Path(v["path"]),
            work_id=work_id,
            folder_name=v["folder"],
            folder_version_key=v["version_key"],
        )
        for v in act_info["fin_versions"]
    ]
    bundle = compile_act_bundle(snapshots)

    if verify:
        errors = verify_bundle_roundtrip(bundle, snapshots)
        if errors:
            raise ValueError(f"Round-trip verification failed for {work_id}: {errors[:5]}")

    act_slug = work_id.replace("/", "_")
    if copy_media:
        media_out = out_dir / "media" / act_slug
        for v in act_info["fin_versions"]:
            src_media = Path(v["path"]).parent / "media"
            if src_media.is_dir():
                media_out.mkdir(parents=True, exist_ok=True)
                for item in src_media.iterdir():
                    if item.is_file():
                        shutil.copy2(item, media_out / item.name)
        act_root = Path(act_info["fin_versions"][0]["path"]).parent.parent
        corr_dir = act_root / "media" / "corrigenda"
        if corr_dir.is_dir():
            corr_out = media_out / "corrigenda"
            corr_out.mkdir(parents=True, exist_ok=True)
            for item in corr_dir.iterdir():
                if item.is_file():
                    shutil.copy2(item, corr_out / item.name)

    bundle_filename = f"{act_slug}.json.gz"
    bundle_path = acts_out / bundle_filename
    payload = json.dumps(bundle, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    with gzip.open(bundle_path, "wb", compresslevel=6) as f:
        f.write(payload)

    latest_ver = bundle["versions"][-1]
    catalog_entry = {
        "workId": bundle["workId"],
        "docNumber": bundle["docNumber"],
        "title": bundle["title"],
        "eliUri": bundle["eliUri"],
        "isInForce": bundle["isInForce"],
        "dateIssued": bundle["metadata"].get("dateIssued"),
        "administrativeBranch": bundle["metadata"].get("administrativeBranch"),
        "typeStatute": bundle["metadata"].get("typeStatute"),
        "keywords": bundle["metadata"].get("keywords", []),
        "versionCount": len(bundle["versions"]),
        "amendmentCount": sum(
            v["stats"]["added"] + v["stats"]["modified"] + v["stats"]["repealed"] + v["stats"]["renumbered"]
            for v in bundle["versions"][1:]
        ),
        "latestVersionId": latest_ver["versionId"],
        "latestDate": latest_ver.get("dateConsolidated"),
        "nodeCount": len(bundle["nodes"]),
        "bundleFile": f"acts/{bundle_filename}",
    }
    return {
        "catalog": catalog_entry,
        "bytes_gz": bundle_path.stat().st_size,
        "bytes_raw": len(payload),
    }


def write_catalog_artifacts(out_dir: Path, entries: list[dict[str, Any]]) -> None:
    entries_sorted = sorted(entries, key=lambda e: e["workId"])

    # 1. catalog.json.gz
    cat_gz = out_dir / "catalog.json.gz"
    cat_bytes = json.dumps(entries_sorted, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    with gzip.open(cat_gz, "wb", compresslevel=6) as f:
        f.write(cat_bytes)

    # 2. catalog.sqlite with FTS5
    db_path = out_dir / "catalog.sqlite"
    if db_path.exists():
        db_path.unlink()
    conn = sqlite3.connect(str(db_path))
    try:
        conn.executescript(
            """
            CREATE TABLE acts (
                work_id TEXT PRIMARY KEY,
                doc_number TEXT NOT NULL,
                title TEXT NOT NULL,
                eli_uri TEXT NOT NULL,
                is_in_force INTEGER NOT NULL,
                date_issued TEXT,
                administrative_branch TEXT,
                type_statute TEXT,
                keywords_json TEXT NOT NULL,
                version_count INTEGER NOT NULL,
                amendment_count INTEGER NOT NULL,
                latest_version_id TEXT NOT NULL,
                latest_date TEXT,
                node_count INTEGER NOT NULL,
                bundle_file TEXT NOT NULL
            );
            CREATE VIRTUAL TABLE acts_fts USING fts5(
                work_id,
                doc_number,
                title,
                keywords,
                content='acts',
                content_rowid='rowid'
            );
            """
        )
        for e in entries_sorted:
            kw_str = ", ".join(e["keywords"])
            cur = conn.execute(
                """
                INSERT INTO acts (
                    work_id, doc_number, title, eli_uri, is_in_force,
                    date_issued, administrative_branch, type_statute, keywords_json,
                    version_count, amendment_count, latest_version_id, latest_date,
                    node_count, bundle_file
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    e["workId"],
                    e["docNumber"],
                    e["title"],
                    e["eliUri"],
                    1 if e["isInForce"] else 0,
                    e["dateIssued"],
                    e["administrativeBranch"],
                    e["typeStatute"],
                    json.dumps(e["keywords"], ensure_ascii=False),
                    e["versionCount"],
                    e["amendmentCount"],
                    e["latestVersionId"],
                    e["latestDate"],
                    e["nodeCount"],
                    e["bundleFile"],
                ),
            )
            conn.execute(
                "INSERT INTO acts_fts (rowid, work_id, doc_number, title, keywords) VALUES (?, ?, ?, ?, ?)",
                (cur.lastrowid, e["workId"], e["docNumber"], e["title"], kw_str),
            )
        conn.commit()
    finally:
        conn.close()


def main(argv: Optional[list[str]] = None) -> int:
    ap = argparse.ArgumentParser(description="Compile Finlex Akoma Ntoso XMLs into ActBundles and catalog.")
    ap.add_argument("--input", default="../raw_data/statute-consolidated", help="Path to statute-consolidated root")
    ap.add_argument("--out", default="../dist", help="Output directory")
    ap.add_argument("--act", action="append", help="Specific workId(s) e.g. 2018/729 (can repeat)")
    ap.add_argument("--limit", type=int, default=0, help="Process at most N acts")
    ap.add_argument("--multi-version-only", action="store_true", help="Only process acts with >1 fin version")
    ap.add_argument("--workers", type=int, default=1, help="Parallel worker processes")
    ap.add_argument("--verify", action="store_true", help="Verify round-trip AST and diff invariants")
    ap.add_argument("--copy-media", action="store_true", help="Copy deduplicated media/corrigenda assets to out/media/")
    args = ap.parse_args(argv)

    raw_dir = Path(args.input).resolve()
    out_dir = Path(args.out).resolve()
    (out_dir / "acts").mkdir(parents=True, exist_ok=True)

    t0 = time.time()
    target_set = set(args.act) if args.act else None
    acts = discover_acts(raw_dir, target_set)
    if args.multi_version_only:
        acts = [a for a in acts if len(a["fin_versions"]) > 1]
    if args.limit > 0:
        acts = acts[: args.limit]

    print(f"Discovered {len(acts)} act(s) to compile -> {out_dir}")
    tasks = [(a, str(out_dir), args.verify, args.copy_media) for a in acts]

    entries: list[dict[str, Any]] = []
    total_gz = 0
    total_raw = 0

    if args.workers > 1 and len(tasks) > 1:
        with concurrent.futures.ProcessPoolExecutor(max_workers=args.workers) as pool:
            for i, res in enumerate(pool.map(process_single_act, tasks, chunksize=8), 1):
                entries.append(res["catalog"])
                total_gz += res["bytes_gz"]
                total_raw += res["bytes_raw"]
                if i % 500 == 0 or i == len(tasks):
                    print(f"  [{i}/{len(tasks)}] compiled ({total_gz / 1024 / 1024:.1f} MiB gz)")
    else:
        for i, t in enumerate(tasks, 1):
            res = process_single_act(t)
            entries.append(res["catalog"])
            total_gz += res["bytes_gz"]
            total_raw += res["bytes_raw"]
            if len(tasks) <= 20 or i % 200 == 0 or i == len(tasks):
                c = res["catalog"]
                print(
                    f"  [{i}/{len(tasks)}] {c['workId']} ({c['title']}) — "
                    f"{c['versionCount']} versions, {c['nodeCount']} nodes, "
                    f"{res['bytes_gz'] / 1024:.1f} KiB gz"
                )

    write_catalog_artifacts(out_dir, entries)
    elapsed = time.time() - t0
    print(
        f"Done in {elapsed:.2f}s: {len(entries)} act(s), "
        f"{total_raw / 1024:.1f} KiB raw -> {total_gz / 1024:.1f} KiB gz, "
        f"catalog.json.gz + catalog.sqlite written."
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
