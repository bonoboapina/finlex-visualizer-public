#!/usr/bin/env python3
"""Phase 0: Corpus discovery & Akoma Ntoso 3.0 profile audit."""

from __future__ import annotations

import json
import os
import random
import re
import sys
import time
from collections import Counter, defaultdict
from pathlib import Path
from typing import Any
from lxml import etree

AKN_NS = "http://docs.oasis-open.org/legaldocml/ns/akn/3.0"
FINLEX_NS = "http://data.finlex.fi/schema/finlex"
MYLLY_NS = "http://mylly.edita.fi/schema/mylly"

VERSION_SUFFIX_RE = re.compile(r"v\d{8}(?=__|$)")
ANY_V_SUFFIX_RE = re.compile(r"v\d+(?=__|$)")


def strip_ns(tag: str) -> str:
    if tag.startswith("{"):
        return tag.split("}", 1)[1]
    return tag


def ns_prefix(tag: str) -> str:
    if tag.startswith("{"):
        ns = tag[1:].split("}", 1)[0]
        if ns == AKN_NS:
            return "akn"
        if ns == FINLEX_NS:
            return "finlex"
        if ns == MYLLY_NS:
            return "mylly"
        return ns
    return ""


def canonicalize_eid(eid: str) -> str:
    return VERSION_SUFFIX_RE.sub("", eid)


def scan_filesystem(root_dir: Path) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    acts: list[dict[str, Any]] = []
    lang_folder_patterns = Counter()
    version_tag_patterns = Counter()
    unexpected_act_children = Counter()
    unexpected_xml_names = Counter()
    media_locations = Counter()
    years_seen = []

    for year_entry in sorted(os.scandir(root_dir), key=lambda e: e.name):
        if not year_entry.is_dir() or year_entry.name.startswith("."):
            continue
        years_seen.append(year_entry.name)
        for act_entry in sorted(os.scandir(year_entry.path), key=lambda e: e.name):
            if not act_entry.is_dir() or act_entry.name.startswith("."):
                continue
            work_id = f"{year_entry.name}/{act_entry.name}"
            fin_versions: list[dict[str, str]] = []
            swe_count = 0
            has_media_corrigenda = False
            has_root_media = False
            other_children: list[str] = []

            for child in os.scandir(act_entry.path):
                if child.name.startswith("."):
                    continue
                if child.is_dir():
                    if child.name.startswith("fin@"):
                        ver = child.name[4:]
                        lang_folder_patterns["fin@"] += 1
                        if ver == "":
                            version_tag_patterns["empty (base)"] += 1
                        elif re.fullmatch(r"\d{8}", ver):
                            version_tag_patterns["YYYYNNNN (8 digits)"] += 1
                        else:
                            version_tag_patterns[f"other:{ver}"] += 1

                        main_xml = Path(child.path) / "main.xml"
                        has_main = main_xml.is_file()
                        xml_files = [
                            f.name for f in os.scandir(child.path)
                            if f.is_file() and f.name.endswith(".xml")
                        ]
                        for xf in xml_files:
                            if xf != "main.xml":
                                unexpected_xml_names[xf] += 1
                        sub_media = Path(child.path) / "media"
                        if sub_media.is_dir():
                            media_locations["lang_version/media"] += 1
                        if has_main:
                            fin_versions.append({
                                "folder": child.name,
                                "version_key": ver,
                                "path": str(main_xml),
                            })
                    elif child.name.startswith("swe@"):
                        lang_folder_patterns["swe@"] += 1
                        swe_count += 1
                    elif child.name == "media":
                        has_root_media = True
                        media_locations["act_root/media"] += 1
                        if (Path(child.path) / "corrigenda").is_dir():
                            has_media_corrigenda = True
                            media_locations["act_root/media/corrigenda"] += 1
                    else:
                        unexpected_act_children[child.name] += 1
                        other_children.append(child.name)
                else:
                    unexpected_act_children[f"file:{child.name}"] += 1
                    other_children.append(child.name)

            acts.append({
                "work_id": work_id,
                "year": year_entry.name,
                "number": act_entry.name,
                "fin_versions": sorted(fin_versions, key=lambda v: v["version_key"]),
                "swe_count": swe_count,
                "has_root_media": has_root_media,
                "has_media_corrigenda": has_media_corrigenda,
                "other_children": other_children,
            })

    version_count_hist = Counter(len(a["fin_versions"]) for a in acts)
    acts_by_version_count = sorted(acts, key=lambda a: len(a["fin_versions"]), reverse=True)

    fs_summary = {
        "years_count": len(years_seen),
        "year_min": years_seen[0] if years_seen else None,
        "year_max": years_seen[-1] if years_seen else None,
        "total_acts": len(acts),
        "acts_with_zero_fin_versions": sum(1 for a in acts if len(a["fin_versions"]) == 0),
        "acts_with_single_fin_version": sum(1 for a in acts if len(a["fin_versions"]) == 1),
        "acts_with_multiple_fin_versions": sum(1 for a in acts if len(a["fin_versions"]) > 1),
        "total_fin_snapshots": sum(len(a["fin_versions"]) for a in acts),
        "total_swe_snapshots": sum(a["swe_count"] for a in acts),
        "lang_folder_patterns": dict(lang_folder_patterns),
        "version_tag_patterns": dict(version_tag_patterns.most_common(20)),
        "unexpected_act_children": dict(unexpected_act_children.most_common(20)),
        "unexpected_xml_names": dict(unexpected_xml_names.most_common(20)),
        "media_locations": dict(media_locations),
        "top_15_most_versioned_acts": [
            {"work_id": a["work_id"], "fin_versions": len(a["fin_versions"])}
            for a in acts_by_version_count[:15]
        ],
        "version_count_buckets": {
            "0": version_count_hist[0],
            "1": version_count_hist[1],
            "2-5": sum(c for k, c in version_count_hist.items() if 2 <= k <= 5),
            "6-20": sum(c for k, c in version_count_hist.items() if 6 <= k <= 20),
            "21-50": sum(c for k, c in version_count_hist.items() if 21 <= k <= 50),
            "51+": sum(c for k, c in version_count_hist.items() if k >= 51),
        },
    }
    return fs_summary, acts


def select_audit_sample(acts: list[dict[str, Any]], sample_size: int = 400) -> list[dict[str, Any]]:
    must_include = {"2018/729", "1889/39-001", "1734/4-000", "1734/1-000"}
    selected: dict[str, dict[str, Any]] = {}

    for a in acts:
        if a["work_id"] in must_include:
            selected[a["work_id"]] = a

    # Top 20 most versioned acts
    for a in sorted(acts, key=lambda x: len(x["fin_versions"]), reverse=True)[:20]:
        selected[a["work_id"]] = a

    # Acts with empty base fin@ alongside versioned snapshots
    with_base_and_more = [
        a for a in acts
        if len(a["fin_versions"]) > 1 and any(v["version_key"] == "" for v in a["fin_versions"])
    ]
    rng = random.Random(42)
    for a in rng.sample(with_base_and_more, min(50, len(with_base_and_more))):
        selected[a["work_id"]] = a

    # Acts with media
    with_media = [a for a in acts if a["has_root_media"] or any((Path(v["path"]).parent / "media").is_dir() for v in a["fin_versions"])]
    for a in rng.sample(with_media, min(30, len(with_media))):
        selected[a["work_id"]] = a

    # Stratified across decades
    by_decade: dict[int, list[dict[str, Any]]] = defaultdict(list)
    for a in acts:
        if a["fin_versions"]:
            decade = (int(a["year"]) // 10) * 10
            by_decade[decade].append(a)

    remaining = max(0, sample_size - len(selected))
    per_decade = max(3, remaining // max(1, len(by_decade)))
    for decade in sorted(by_decade):
        pool = [a for a in by_decade[decade] if a["work_id"] not in selected]
        for a in rng.sample(pool, min(per_decade, len(pool))):
            selected[a["work_id"]] = a

    return list(selected.values())


def audit_xml_sample(sample_acts: list[dict[str, Any]]) -> dict[str, Any]:
    parser = etree.XMLParser(remove_blank_text=False, resolve_entities=False)

    root_doc_types = Counter()
    act_contains_vals = Counter()
    namespaces_seen = Counter()
    body_children_tags = Counter()
    hierarchy_tags = Counter()
    inline_and_content_tags = Counter()
    finlex_tags = Counter()
    standard_akn_temporal_markers = Counter()
    meta_sections = Counter()

    eid_stats = {
        "total_elements_with_eid": 0,
        "elements_with_v8_suffix": 0,
        "elements_with_other_v_suffix": Counter(),
        "canonical_eid_collisions_within_doc": [],
        "hierarchy_nodes_missing_eid": Counter(),
        "hierarchy_nodes_missing_num": Counter(),
        "duplicate_sibling_nums_in_parent": 0,
    }

    version_anomalies = {
        "frbr_version_mismatch_folder": [],
        "eli_date_differs_from_date_consolidated": 0,
        "missing_frbr_version_number": 0,
        "missing_eli": 0,
        "missing_date_consolidated": 0,
    }

    edge_cases = {
        "acts_with_tables": set(),
        "acts_with_images": set(),
        "acts_with_pdf_links_or_attachments": set(),
        "acts_with_empty_body": [],
        "acts_with_attachments": set(),
        "acts_with_conclusions": set(),
        "acts_with_repealed_by": set(),
        "acts_with_is_in_force_false": set(),
        "acts_with_non_statute_provisions_wrapper": [],
        "parse_errors": [],
        "sample_eid_strips": [],
    }

    hierarchy_tag_names = {
        "part", "book", "title", "chapter", "subchapter", "crossHeading",
        "section", "subsection", "paragraph", "subparagraph", "clause",
        "article", "point", "indent", "alinea", "list", "intro", "wrapUp",
        "hcontainer", "division", "subdivision", "subpart", "subtitle",
    }

    snapshots_parsed = 0
    for act in sample_acts:
        work_id = act["work_id"]
        # For large acts like 1889/39-001 (136 versions), audit first, middle, and last 5 + all of 2018/729
        versions = act["fin_versions"]
        if work_id == "2018/729" or len(versions) <= 10:
            to_parse = versions
        else:
            to_parse = versions[:3] + versions[len(versions)//2 - 1 : len(versions)//2 + 1] + versions[-5:]

        for v in to_parse:
            xml_path = v["path"]
            folder_ver = v["version_key"]
            try:
                tree = etree.parse(xml_path, parser)
            except Exception as exc:
                edge_cases["parse_errors"].append({"path": xml_path, "error": str(exc)})
                continue
            snapshots_parsed += 1
            root = tree.getroot()

            for ns_uri in root.nsmap.values():
                if ns_uri:
                    namespaces_seen[ns_uri] += 1

            # Child of <akomaNtoso>
            doc_el = root[0] if len(root) > 0 else None
            if doc_el is not None:
                doc_tag = strip_ns(doc_el.tag)
                root_doc_types[doc_tag] += 1
                act_contains_vals[doc_el.get("contains", "<none>")] += 1

            # Identification checks
            expr = root.find(f".//{{{AKN_NS}}}FRBRExpression")
            if expr is not None:
                ver_el = expr.find(f"{{{AKN_NS}}}FRBRversionNumber")
                ver_val = ver_el.get("value") if ver_el is not None else None
                if ver_val is None:
                    version_anomalies["missing_frbr_version_number"] += 1
                elif folder_ver and ver_val != folder_ver:
                    if len(version_anomalies["frbr_version_mismatch_folder"]) < 30:
                        version_anomalies["frbr_version_mismatch_folder"].append({
                            "work_id": work_id,
                            "folder": v["folder"],
                            "FRBRversionNumber": ver_val,
                        })

                eli_el = expr.find(f"{{{AKN_NS}}}FRBRalias[@name='eli']")
                eli_val = eli_el.get("value") if eli_el is not None else None
                if eli_val is None:
                    version_anomalies["missing_eli"] += 1

                dc_el = expr.find(f"{{{AKN_NS}}}FRBRdate[@name='dateConsolidated']")
                dc_val = dc_el.get("date") if dc_el is not None else None
                if dc_val is None:
                    version_anomalies["missing_date_consolidated"] += 1
                elif eli_val:
                    m = re.search(r"/ajantasa/(\d{4}-\d{2}-\d{2})/", eli_val)
                    if m and m.group(1) != dc_val:
                        version_anomalies["eli_date_differs_from_date_consolidated"] += 1

            # Meta checks
            meta = root.find(f".//{{{AKN_NS}}}meta")
            if meta is not None:
                for child in meta:
                    meta_sections[strip_ns(child.tag)] += 1

            # Standard AKN temporal markers
            for tag_name in ("lifecycle", "temporalData", "passiveModifications", "activeModifications"):
                if root.find(f".//{{{AKN_NS}}}{tag_name}") is not None:
                    standard_akn_temporal_markers[f"element:{tag_name}"] += 1
            for tag_name in ("ins", "del"):
                cnt = len(root.findall(f".//{{{AKN_NS}}}{tag_name}"))
                if cnt:
                    standard_akn_temporal_markers[f"inline:{tag_name}"] += cnt

            # Walk all elements
            canonical_eids_seen: dict[str, list[str]] = defaultdict(list)
            for el in root.iter():
                if not isinstance(el.tag, str):
                    continue
                local = strip_ns(el.tag)
                pref = ns_prefix(el.tag)

                if pref == "finlex":
                    finlex_tags[local] += 1
                elif pref == "akn":
                    if local in hierarchy_tag_names:
                        hierarchy_tags[local] += 1
                    else:
                        inline_and_content_tags[local] += 1

                for attr in ("wId", "status", "period"):
                    if attr in el.attrib:
                        standard_akn_temporal_markers[f"attr:@{attr}"] += 1

                eid = el.get("eId")
                if eid is not None:
                    eid_stats["total_elements_with_eid"] += 1
                    if VERSION_SUFFIX_RE.search(eid):
                        eid_stats["elements_with_v8_suffix"] += 1
                        if len(edge_cases["sample_eid_strips"]) < 20:
                            canon = canonicalize_eid(eid)
                            if not any(s["raw"] == eid for s in edge_cases["sample_eid_strips"]):
                                edge_cases["sample_eid_strips"].append({
                                    "work_id": work_id,
                                    "raw": eid,
                                    "canonical": canon,
                                })
                    else:
                        for m in ANY_V_SUFFIX_RE.finditer(eid):
                            eid_stats["elements_with_other_v_suffix"][m.group(0)] += 1

                    canon_eid = canonicalize_eid(eid)
                    canonical_eids_seen[canon_eid].append(eid)

                if local in {"chapter", "section", "subsection", "paragraph", "subparagraph"}:
                    if eid is None:
                        eid_stats["hierarchy_nodes_missing_eid"][local] += 1
                    num_el = el.find(f"{{{AKN_NS}}}num")
                    if num_el is None or not "".join(num_el.itertext()).strip():
                        eid_stats["hierarchy_nodes_missing_num"][local] += 1

                if local == "table":
                    edge_cases["acts_with_tables"].add(work_id)
                if local == "img":
                    edge_cases["acts_with_images"].add(work_id)
                if local == "attachments":
                    edge_cases["acts_with_attachments"].add(work_id)
                if local == "conclusions":
                    edge_cases["acts_with_conclusions"].add(work_id)
                if local == "repealedBy":
                    edge_cases["acts_with_repealed_by"].add(work_id)
                if local == "isInForce" and el.get("value") == "false":
                    edge_cases["acts_with_is_in_force_false"].add(work_id)
                if local == "a" or local == "ref" or local == "documentRef":
                    href = el.get("href") or el.get("src") or ""
                    if ".pdf" in href.lower():
                        edge_cases["acts_with_pdf_links_or_attachments"].add(work_id)

            # Check canonical eId collisions within this snapshot
            for canon, raws in canonical_eids_seen.items():
                if len(raws) > 1:
                    if len(eid_stats["canonical_eid_collisions_within_doc"]) < 40:
                        eid_stats["canonical_eid_collisions_within_doc"].append({
                            "work_id": work_id,
                            "folder": v["folder"],
                            "canonical": canon,
                            "raws": raws,
                        })

            # Body inspection
            body = root.find(f".//{{{AKN_NS}}}body")
            if body is None or len(body) == 0:
                edge_cases["acts_with_empty_body"].append({"work_id": work_id, "folder": v["folder"]})
            else:
                for bchild in body:
                    btag = strip_ns(bchild.tag)
                    bname = bchild.get("name", "")
                    key = f"{btag}[@name={bname}]" if bname else btag
                    body_children_tags[key] += 1
                    if not (btag == "hcontainer" and bname == "statuteProvisionsWrapper"):
                        if len(edge_cases["acts_with_non_statute_provisions_wrapper"]) < 30:
                            edge_cases["acts_with_non_statute_provisions_wrapper"].append({
                                "work_id": work_id,
                                "folder": v["folder"],
                                "child": key,
                            })

    return {
        "sample_acts_count": len(sample_acts),
        "snapshots_parsed": snapshots_parsed,
        "root_doc_types": dict(root_doc_types),
        "act_contains_vals": dict(act_contains_vals),
        "namespaces_seen": dict(namespaces_seen),
        "meta_sections": dict(meta_sections),
        "standard_akn_temporal_markers": dict(standard_akn_temporal_markers),
        "body_children_tags": dict(body_children_tags.most_common(30)),
        "hierarchy_tags": dict(hierarchy_tags.most_common(30)),
        "finlex_tags": dict(finlex_tags.most_common(40)),
        "inline_and_content_tags": dict(inline_and_content_tags.most_common(40)),
        "eid_stats": {
            "total_elements_with_eid": eid_stats["total_elements_with_eid"],
            "elements_with_v8_suffix": eid_stats["elements_with_v8_suffix"],
            "other_v_suffix_samples": dict(eid_stats["elements_with_other_v_suffix"].most_common(20)),
            "canonical_eid_collisions_count": len(eid_stats["canonical_eid_collisions_within_doc"]),
            "canonical_eid_collisions_samples": eid_stats["canonical_eid_collisions_within_doc"][:20],
            "hierarchy_nodes_missing_eid": dict(eid_stats["hierarchy_nodes_missing_eid"]),
            "hierarchy_nodes_missing_num": dict(eid_stats["hierarchy_nodes_missing_num"]),
        },
        "version_anomalies": {
            "frbr_version_mismatch_folder_samples": version_anomalies["frbr_version_mismatch_folder"],
            "eli_date_differs_from_date_consolidated": version_anomalies["eli_date_differs_from_date_consolidated"],
            "missing_frbr_version_number": version_anomalies["missing_frbr_version_number"],
            "missing_eli": version_anomalies["missing_eli"],
            "missing_date_consolidated": version_anomalies["missing_date_consolidated"],
        },
        "edge_cases": {
            "acts_with_tables_count": len(edge_cases["acts_with_tables"]),
            "acts_with_tables_sample": sorted(edge_cases["acts_with_tables"])[:15],
            "acts_with_images_count": len(edge_cases["acts_with_images"]),
            "acts_with_images_sample": sorted(edge_cases["acts_with_images"])[:15],
            "acts_with_pdf_links_count": len(edge_cases["acts_with_pdf_links_or_attachments"]),
            "acts_with_pdf_links_sample": sorted(edge_cases["acts_with_pdf_links_or_attachments"])[:15],
            "acts_with_empty_body": edge_cases["acts_with_empty_body"][:20],
            "acts_with_attachments_count": len(edge_cases["acts_with_attachments"]),
            "acts_with_attachments_sample": sorted(edge_cases["acts_with_attachments"])[:15],
            "acts_with_conclusions_count": len(edge_cases["acts_with_conclusions"]),
            "acts_with_repealed_by_count": len(edge_cases["acts_with_repealed_by"]),
            "acts_with_is_in_force_false_count": len(edge_cases["acts_with_is_in_force_false"]),
            "acts_with_non_statute_provisions_wrapper": edge_cases["acts_with_non_statute_provisions_wrapper"][:20],
            "parse_errors": edge_cases["parse_errors"],
            "sample_eid_strips": edge_cases["sample_eid_strips"],
        },
    }


def main() -> int:
    repo_root = Path(__file__).resolve().parent.parent
    raw_dir = repo_root / "raw_data" / "statute-consolidated"
    out_path = repo_root / "data_format" / "corpus_profile.json"

    t0 = time.time()
    print(f"Scanning filesystem under {raw_dir}...")
    fs_summary, acts = scan_filesystem(raw_dir)
    t1 = time.time()
    print(f"Filesystem scan complete in {t1 - t0:.2f}s: {fs_summary['total_acts']} acts, {fs_summary['total_fin_snapshots']} fin snapshots.")

    sample = select_audit_sample(acts, sample_size=400)
    print(f"Auditing XML across {len(sample)} stratified acts...")
    xml_audit = audit_xml_sample(sample)
    t2 = time.time()
    print(f"XML audit complete in {t2 - t1:.2f}s ({xml_audit['snapshots_parsed']} snapshots parsed).")

    profile = {
        "generated_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "filesystem": fs_summary,
        "xml_audit": xml_audit,
    }
    out_path.write_text(json.dumps(profile, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"Wrote {out_path}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
