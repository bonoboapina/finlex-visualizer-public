from __future__ import annotations

import difflib
import re
from typing import Any, Optional

from .models import ParsedNode, ParsedSnapshot

TOKEN_RE = re.compile(r"\S+|\s+")


def _trigrams(text: str) -> set[str]:
    s = f"  {text.lower()}  "
    if len(s) < 3:
        return {s}
    return {s[i : i + 3] for i in range(len(s) - 2)}


def compute_similarity(a: str, b: str) -> float:
    if not a or not b:
        return 0.0
    if a == b:
        return 1.0
    ta = _trigrams(a)
    tb = _trigrams(b)
    inter = len(ta & tb)
    union = len(ta | tb)
    jaccard = inter / union if union else 0.0
    if jaccard < 0.45:
        return jaccard
    seq = difflib.SequenceMatcher(None, a, b, autojunk=False).ratio()
    return 0.4 * jaccard + 0.6 * seq


def compute_word_diff(old_text: str, new_text: str) -> Optional[list[dict[str, str]]]:
    if old_text == new_text:
        return None
    old_tokens = TOKEN_RE.findall(old_text)
    new_tokens = TOKEN_RE.findall(new_text)
    sm = difflib.SequenceMatcher(None, old_tokens, new_tokens, autojunk=False)
    ops: list[dict[str, str]] = []

    def push(op: str, txt: str) -> None:
        if not txt:
            return
        if ops and ops[-1]["op"] == op:
            ops[-1]["text"] += txt
        else:
            ops.append({"op": op, "text": txt})

    for tag, i1, i2, j1, j2 in sm.get_opcodes():
        if tag == "equal":
            push("eq", "".join(old_tokens[i1:i2]))
        elif tag == "delete":
            push("del", "".join(old_tokens[i1:i2]))
        elif tag == "insert":
            push("ins", "".join(new_tokens[j1:j2]))
        elif tag == "replace":
            push("del", "".join(old_tokens[i1:i2]))
            push("ins", "".join(new_tokens[j1:j2]))
    return ops


def _node_changed(prev: ParsedNode, curr: ParsedNode) -> bool:
    return (
        prev.node_type != curr.node_type
        or prev.parent_id != curr.parent_id
        or prev.num != curr.num
        or prev.heading != curr.heading
        or prev.text != curr.text
        or prev.blocks != curr.blocks
        or prev.refs != curr.refs
        or prev.child_ids != curr.child_ids
        or prev.blame_version != curr.blame_version
        or prev.blame_label != curr.blame_label
    )


def _revision_dict(
    version_id: str,
    node: ParsedNode,
    change_type: str,
    moved_from_id: Optional[str] = None,
    diff_from_prev: Optional[list[dict[str, str]]] = None,
) -> dict[str, Any]:
    rev: dict[str, Any] = {
        "versionId": version_id,
        "rawEId": node.raw_eid,
        "changeType": change_type,
        "text": node.text,
        "refs": node.refs,
        "childIds": list(node.child_ids),
    }
    if moved_from_id is not None:
        rev["movedFromId"] = moved_from_id
    if node.blame_version is not None:
        rev["blameVersion"] = node.blame_version
    if node.blame_label is not None:
        rev["blameLabel"] = node.blame_label
    if node.num is not None:
        rev["num"] = node.num
    if node.heading is not None:
        rev["heading"] = node.heading
    if node.blocks:
        rev["blocks"] = node.blocks
    if diff_from_prev is not None:
        rev["diffFromPrev"] = diff_from_prev
    return rev


def compile_act_bundle(snapshots: list[ParsedSnapshot]) -> dict[str, Any]:
    if not snapshots:
        raise ValueError("Cannot compile ActBundle from empty snapshot list")

    # Sort snapshots chronologically: fin@ base first, then fin@YYYYNNNN ascending
    ordered = sorted(snapshots, key=lambda s: (0 if s.is_base else 1, s.folder_name))
    latest = ordered[-1]

    nodes_out: dict[str, dict[str, Any]] = {}
    versions_out: list[dict[str, Any]] = []
    tree_by_version: dict[str, list[str]] = {}
    extra_trees_by_version: dict[str, dict[str, list[str]]] = {}

    active_nodes: dict[str, ParsedNode] = {}
    active_main_ids: set[str] = set()

    def collect_subtree_ids(root_list: list[str], node_map: dict[str, ParsedNode]) -> set[str]:
        seen: set[str] = set()
        stack = list(root_list)
        while stack:
            cid = stack.pop()
            if cid in seen or cid not in node_map:
                continue
            seen.add(cid)
            stack.extend(node_map[cid].child_ids)
        return seen

    def ensure_timeline(node: ParsedNode) -> dict[str, Any]:
        if node.canonical_id not in nodes_out:
            tl: dict[str, Any] = {
                "canonicalId": node.canonical_id,
                "parentId": node.parent_id,
                "nodeType": node.node_type,
                "revisions": [],
            }
            if node.variant_of is not None:
                tl["variantOf"] = node.variant_of
            nodes_out[node.canonical_id] = tl
        return nodes_out[node.canonical_id]

    for snap_idx, snap in enumerate(ordered):
        vid = snap.version_id
        tree_by_version[vid] = list(snap.root_ids)
        if snap.extra_trees:
            extra_trees_by_version[vid] = {k: list(v) for k, v in snap.extra_trees.items()}

        curr_main_ids = collect_subtree_ids(snap.root_ids, snap.nodes)
        stats = {"added": 0, "modified": 0, "repealed": 0, "renumbered": 0}

        if snap_idx == 0:
            for cid, node in snap.nodes.items():
                tl = ensure_timeline(node)
                tl["revisions"].append(_revision_dict(vid, node, "ADDED"))
                if cid in curr_main_ids:
                    stats["added"] += 1
            active_nodes = dict(snap.nodes)
            active_main_ids = curr_main_ids
        else:
            matched_prev: set[str] = set()
            matched_curr: set[str] = set()
            same_id_pairs: list[tuple[str, str]] = []
            renumbered_pairs: list[tuple[str, str]] = []

            # Priority 1: @wId
            prev_by_wid = {
                n.wid: cid for cid, n in active_nodes.items() if n.wid
            }
            for cid, node in snap.nodes.items():
                if node.wid and node.wid in prev_by_wid:
                    old_cid = prev_by_wid[node.wid]
                    if old_cid not in matched_prev:
                        matched_prev.add(old_cid)
                        matched_curr.add(cid)
                        if old_cid == cid:
                            same_id_pairs.append((old_cid, cid))
                        else:
                            renumbered_pairs.append((old_cid, cid))

            # Priority 2: Exact canonicalId
            for cid in snap.nodes:
                if cid in matched_curr:
                    continue
                if cid in active_nodes and cid not in matched_prev:
                    matched_prev.add(cid)
                    matched_curr.add(cid)
                    same_id_pairs.append((cid, cid))

            # Priority 3: Similarity >= 0.72 within same chapter (or unchaptered act)
            unmatched_prev = [
                cid for cid in active_nodes
                if cid not in matched_prev and len(active_nodes[cid].text) >= 20
            ]
            unmatched_curr = [
                cid for cid in snap.nodes
                if cid not in matched_curr and len(snap.nodes[cid].text) >= 20
            ]

            if unmatched_prev and unmatched_curr:
                prev_by_bucket: dict[tuple[Optional[str], str], list[str]] = {}
                for old_cid in unmatched_prev:
                    on = active_nodes[old_cid]
                    prev_by_bucket.setdefault((on.chapter_key, on.node_type), []).append(old_cid)

                candidates: list[tuple[float, str, str]] = []
                for new_cid in unmatched_curr:
                    nn = snap.nodes[new_cid]
                    pool = prev_by_bucket.get((nn.chapter_key, nn.node_type), [])
                    for old_cid in pool:
                        on = active_nodes[old_cid]
                        sim = compute_similarity(on.text, nn.text)
                        if sim >= 0.72:
                            candidates.append((sim, old_cid, new_cid))

                candidates.sort(reverse=True, key=lambda x: x[0])
                for _sim, old_cid, new_cid in candidates:
                    if old_cid in matched_prev or new_cid in matched_curr:
                        continue
                    matched_prev.add(old_cid)
                    matched_curr.add(new_cid)
                    renumbered_pairs.append((old_cid, new_cid))

            # Process matched same-ID nodes
            for old_cid, new_cid in same_id_pairs:
                prev_node = active_nodes[old_cid]
                curr_node = snap.nodes[new_cid]
                if _node_changed(prev_node, curr_node):
                    tl = ensure_timeline(curr_node)
                    tl["parentId"] = curr_node.parent_id
                    diff = compute_word_diff(prev_node.text, curr_node.text)
                    tl["revisions"].append(
                        _revision_dict(vid, curr_node, "MODIFIED", diff_from_prev=diff)
                    )
                    if new_cid in curr_main_ids:
                        stats["modified"] += 1

            # Process renumbered / moved nodes
            for old_cid, new_cid in renumbered_pairs:
                prev_node = active_nodes[old_cid]
                curr_node = snap.nodes[new_cid]
                tl_new = ensure_timeline(curr_node)
                diff = compute_word_diff(prev_node.text, curr_node.text)
                tl_new["revisions"].append(
                    _revision_dict(
                        vid,
                        curr_node,
                        "RENUMBERED",
                        moved_from_id=old_cid,
                        diff_from_prev=diff,
                    )
                )
                tl_old = ensure_timeline(prev_node)
                tl_old["revisions"].append(
                    _revision_dict(vid, prev_node, "REPEALED")
                )
                if new_cid in curr_main_ids:
                    stats["renumbered"] += 1

            # Process newly added nodes
            for cid, curr_node in snap.nodes.items():
                if cid in matched_curr:
                    continue
                tl = ensure_timeline(curr_node)
                tl["revisions"].append(_revision_dict(vid, curr_node, "ADDED"))
                if cid in curr_main_ids:
                    stats["added"] += 1

            # Process repealed nodes
            for old_cid, prev_node in active_nodes.items():
                if old_cid in matched_prev:
                    continue
                tl = ensure_timeline(prev_node)
                tl["revisions"].append(_revision_dict(vid, prev_node, "REPEALED"))
                if old_cid in active_main_ids:
                    stats["repealed"] += 1

            active_nodes = dict(snap.nodes)
            active_main_ids = curr_main_ids

        ver_meta: dict[str, Any] = {
            "versionId": vid,
            "folderName": snap.folder_name,
            "isBase": snap.is_base,
            "dateConsolidated": snap.date_consolidated,
            "stats": stats,
        }
        if snap.date_entry_into_force:
            ver_meta["dateEntryIntoForce"] = snap.date_entry_into_force
        if snap.amending_act_label:
            ver_meta["amendingActLabel"] = snap.amending_act_label
        if snap.editorial_note:
            ver_meta["editorialNote"] = snap.editorial_note
        versions_out.append(ver_meta)

    bundle: dict[str, Any] = {
        "workId": latest.work_id,
        "docNumber": latest.doc_number,
        "eliUri": latest.eli_uri,
        "title": latest.title,
        "isInForce": latest.is_in_force,
        "metadata": latest.metadata,
        "versions": versions_out,
        "nodes": nodes_out,
        "treeByVersion": tree_by_version,
    }
    if extra_trees_by_version:
        bundle["extraTreesByVersion"] = extra_trees_by_version
    return bundle


def verify_bundle_roundtrip(bundle: dict[str, Any], snapshots: list[ParsedSnapshot]) -> list[str]:
    """Verify reconstructed AST at every version matches source ParsedSnapshot and diffs round-trip."""
    errors: list[str] = []
    ordered = sorted(snapshots, key=lambda s: (0 if s.is_base else 1, s.folder_name))
    nodes_map = bundle["nodes"]
    version_index = {v["versionId"]: idx for idx, v in enumerate(bundle["versions"])}

    # 1. Verify every diffFromPrev round-trips cleanly
    for cid, tl in nodes_map.items():
        revs = tl["revisions"]
        for i, rev in enumerate(revs):
            diff = rev.get("diffFromPrev")
            if diff is None:
                continue
            curr_reconstructed = "".join(op["text"] for op in diff if op["op"] != "del")
            if curr_reconstructed != rev["text"]:
                errors.append(
                    f"Diff forward mismatch on {cid}@{rev['versionId']}: "
                    f"{curr_reconstructed!r} != {rev['text']!r}"
                )
            if rev["changeType"] == "MODIFIED" and i > 0:
                prev_rev = revs[i - 1]
                prev_reconstructed = "".join(op["text"] for op in diff if op["op"] != "ins")
                if prev_reconstructed != prev_rev["text"]:
                    errors.append(
                        f"Diff backward mismatch on {cid}@{rev['versionId']}: "
                        f"{prev_reconstructed!r} != {prev_rev['text']!r}"
                    )

    # 2. Verify every snapshot reconstructs identically
    def latest_rev_at(cid: str, target_idx: int) -> Optional[dict[str, Any]]:
        tl = nodes_map.get(cid)
        if not tl:
            return None
        chosen = None
        for rev in tl["revisions"]:
            r_idx = version_index[rev["versionId"]]
            if r_idx <= target_idx:
                chosen = rev
            else:
                break
        if chosen is None or chosen["changeType"] == "REPEALED":
            return None
        return chosen

    for t_idx, snap in enumerate(ordered):
        vid = snap.version_id
        reconstructed_roots = bundle["treeByVersion"].get(vid, [])
        if reconstructed_roots != snap.root_ids:
            errors.append(f"Root IDs mismatch at {vid}")
            continue

        # Walk both trees recursively
        queue = list(snap.root_ids)
        for extra_roots in snap.extra_trees.values():
            queue.extend(extra_roots)

        visited: set[str] = set()
        while queue:
            cid = queue.pop(0)
            if cid in visited:
                continue
            visited.add(cid)
            expected = snap.nodes.get(cid)
            actual = latest_rev_at(cid, t_idx)
            if expected is None:
                errors.append(f"Missing expected node {cid} at {vid}")
                continue
            if actual is None:
                errors.append(f"Missing reconstructed revision for {cid} at {vid}")
                continue
            if actual.get("num") != expected.num:
                errors.append(f"num mismatch on {cid}@{vid}: {actual.get('num')!r} != {expected.num!r}")
            if actual.get("heading") != expected.heading:
                errors.append(f"heading mismatch on {cid}@{vid}: {actual.get('heading')!r} != {expected.heading!r}")
            if actual.get("text", "") != expected.text:
                errors.append(f"text mismatch on {cid}@{vid}")
            if actual.get("childIds", []) != expected.child_ids:
                errors.append(f"childIds mismatch on {cid}@{vid}")
            if actual.get("refs", []) != expected.refs:
                errors.append(f"refs mismatch on {cid}@{vid}")
            queue.extend(expected.child_ids)

    return errors
