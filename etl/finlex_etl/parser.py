from __future__ import annotations

import re
from pathlib import Path
from typing import Any, Optional
from lxml import etree

from .models import ParsedNode, ParsedSnapshot

AKN_NS = "http://docs.oasis-open.org/legaldocml/ns/akn/3.0"
FINLEX_NS = "http://data.finlex.fi/schema/finlex"

VERSION_SUFFIX_RE = re.compile(r"v\d{8}(?=__|$)")
ELI_DATE_RE = re.compile(r"/ajantasa/(\d{4}-\d{2}-\d{2})/")
STATUTE_HREF_RE = re.compile(r"/akn/fi/act/statute(?:-consolidated)?/(\d{4})/([^/#]+)")

HIERARCHY_TAGS = {
    "part",
    "book",
    "title",
    "chapter",
    "subchapter",
    "crossHeading",
    "section",
    "subsection",
    "intro",
    "paragraph",
    "subparagraph",
    "wrapUp",
    "clause",
    "article",
    "point",
    "indent",
    "alinea",
    "list",
    "hcontainer",
}

KNOWN_NODE_TYPES = {
    "part",
    "chapter",
    "crossHeading",
    "section",
    "subsection",
    "intro",
    "paragraph",
    "subparagraph",
    "wrapUp",
    "noteAuthorial",
    "text",
    "attachment",
    "entryIntoForce",
    "conclusions",
    "hcontainer",
}

_XML_PARSER = etree.XMLParser(remove_blank_text=False, resolve_entities=False, recover=False)


def strip_ns(tag: str) -> str:
    if tag.startswith("{"):
        return tag.split("}", 1)[1]
    return tag


def norm_ws(text: str) -> str:
    if not text:
        return ""
    return " ".join(text.split())


def canonicalize_eid(eid: str) -> str:
    return VERSION_SUFFIX_RE.sub("", eid)


def statute_ref_to_version_key(href: str) -> Optional[str]:
    m = STATUTE_HREF_RE.search(href or "")
    if not m:
        return None
    year, num_raw = m.group(1), m.group(2)
    digits = re.match(r"(\d+)", num_raw)
    if not digits:
        return None
    return f"{year}{int(digits.group(1)):04d}"


def _extract_refs_from_el(el: etree._Element) -> list[dict[str, str]]:
    refs: list[dict[str, str]] = []
    for sub in el.iter():
        if not isinstance(sub.tag, str):
            continue
        local = strip_ns(sub.tag)
        if local in ("ref", "a"):
            href = sub.get("href") or ""
            txt = norm_ws("".join(sub.itertext()))
            if href or txt:
                refs.append({"text": txt, "href": href})
    return refs


def _extract_content_blocks(container_el: etree._Element) -> tuple[list[dict[str, Any]], list[dict[str, str]], str]:
    """Extract structured blocks, refs, and normalized plain text from content/intro/wrapUp."""
    blocks: list[dict[str, Any]] = []
    all_refs: list[dict[str, str]] = []
    text_parts: list[str] = []

    def process_child(el: etree._Element) -> None:
        if not isinstance(el.tag, str):
            return
        local = strip_ns(el.tag)

        if local == "p":
            txt = norm_ws("".join(el.itertext()))
            refs = _extract_refs_from_el(el)
            all_refs.extend(refs)
            if txt or refs:
                blocks.append({"type": "p", "text": txt, "refs": refs})
                if txt:
                    text_parts.append(txt)
            # Also check for nested latex inside p
            for ltx in el.findall(f".//{{{FINLEX_NS}}}latex"):
                tex = norm_ws("".join(ltx.itertext()))
                if tex:
                    blocks.append({"type": "latex", "tex": tex})
        elif local == "table":
            rows: list[list[str]] = []
            for tr in el.findall(f".//{{{AKN_NS}}}tr"):
                row = [
                    norm_ws("".join(cell.itertext()))
                    for cell in tr
                    if isinstance(cell.tag, str) and strip_ns(cell.tag) in ("td", "th")
                ]
                if row:
                    rows.append(row)
            refs = _extract_refs_from_el(el)
            all_refs.extend(refs)
            if rows:
                blocks.append({"type": "table", "rows": rows})
                text_parts.append("\n".join(" | ".join(r) for r in rows))
        elif local == "block":
            bname = el.get("name")
            if bname == "image":
                for img in el.findall(f".//{{{AKN_NS}}}img"):
                    src = img.get("src") or ""
                    alt = img.get("alt") or ""
                    blk: dict[str, Any] = {"type": "image", "src": src}
                    if alt:
                        blk["alt"] = alt
                    if img.get("width"):
                        blk["width"] = img.get("width")
                    if img.get("height"):
                        blk["height"] = img.get("height")
                    blocks.append(blk)
                    text_parts.append(f"[kuva: {alt or src}]")
            else:
                for ch in el:
                    process_child(ch)
        elif local == "img":
            src = el.get("src") or ""
            alt = el.get("alt") or ""
            blk = {"type": "image", "src": src}
            if alt:
                blk["alt"] = alt
            blocks.append(blk)
            text_parts.append(f"[kuva: {alt or src}]")
        elif local == "latex":
            tex = norm_ws("".join(el.itertext()))
            if tex:
                blocks.append({"type": "latex", "tex": tex})
                text_parts.append(tex)
        elif local in ("content", "intro", "wrapUp", "foreign"):
            for ch in el:
                process_child(ch)
        else:
            txt = norm_ws("".join(el.itertext()))
            refs = _extract_refs_from_el(el)
            all_refs.extend(refs)
            if txt:
                blocks.append({"type": "p", "text": txt, "refs": refs})
                text_parts.append(txt)

    process_child(container_el)
    return blocks, all_refs, "\n".join(text_parts)


def parse_amended_by(root: etree._Element) -> dict[str, dict[str, Optional[str]]]:
    result: dict[str, dict[str, Optional[str]]] = {}
    amended_by = root.find(f".//{{{FINLEX_NS}}}amendedBy")
    if amended_by is None:
        return result

    for sr in amended_by.findall(f"{{{FINLEX_NS}}}statuteReference"):
        ref_el = sr.find(f"{{{FINLEX_NS}}}ref")
        if ref_el is None:
            continue
        href = ref_el.get("href") or ""
        label = norm_ws("".join(ref_el.itertext()))
        vkey = statute_ref_to_version_key(href)
        if not vkey:
            continue

        eif_el = sr.find(f"{{{FINLEX_NS}}}inForce/{{{FINLEX_NS}}}dateEntryIntoForce")
        eif_date = eif_el.get("date") if eif_el is not None else None

        notes = [
            norm_ws("".join(n.itertext()))
            for n in sr.findall(f"{{{FINLEX_NS}}}noteEditorial")
            if norm_ws("".join(n.itertext()))
        ]
        # Also capture nested inForce noteEditorial if any
        for n in sr.findall(f"{{{FINLEX_NS}}}inForce/{{{FINLEX_NS}}}noteEditorial"):
            nt = norm_ws("".join(n.itertext()))
            if nt and nt not in notes:
                notes.append(nt)

        result[vkey] = {
            "date_entry_into_force": eif_date,
            "amending_act_label": label or None,
            "editorial_note": "; ".join(notes) if notes else None,
        }
    return result


def infer_identity_from_root(root: etree._Element) -> tuple[Optional[str], str, str]:
    """Infer (work_id, folder_name, folder_version_key) from FRBR URIs in an AKN document."""
    work_uri_el = root.find(f".//{{{AKN_NS}}}FRBRWork/{{{AKN_NS}}}FRBRuri")
    expr_uri_el = root.find(f".//{{{AKN_NS}}}FRBRExpression/{{{AKN_NS}}}FRBRuri")

    work_id: Optional[str] = None
    work_uri = work_uri_el.get("value") if work_uri_el is not None else ""
    if work_uri:
        m = STATUTE_HREF_RE.search(work_uri)
        if m:
            work_id = f"{m.group(1)}/{m.group(2)}"

    folder_name = "fin@"
    folder_version_key = ""
    expr_uri = expr_uri_el.get("value") if expr_uri_el is not None else ""
    if expr_uri:
        em = re.search(r"/(fin@([0-9a-zA-Z]*))(?:$|[/?#])", expr_uri)
        if em:
            folder_name = em.group(1)
            folder_version_key = em.group(2)
        if not work_id:
            m = STATUTE_HREF_RE.search(expr_uri)
            if m:
                work_id = f"{m.group(1)}/{m.group(2)}"

    return work_id, folder_name, folder_version_key


def parse_snapshot_bytes(
    xml_bytes: bytes,
    work_id: Optional[str] = None,
    folder_name: Optional[str] = None,
    folder_version_key: Optional[str] = None,
) -> ParsedSnapshot:
    root = etree.fromstring(xml_bytes, _XML_PARSER)
    inferred_wid, inferred_folder, inferred_vkey = infer_identity_from_root(root)
    resolved_wid = work_id or inferred_wid or "unknown/0"
    resolved_folder = folder_name if folder_name is not None else inferred_folder
    resolved_vkey = folder_version_key if folder_version_key is not None else inferred_vkey
    return parse_snapshot_root(root, resolved_wid, resolved_folder, resolved_vkey)


def parse_snapshot(xml_path: Path, work_id: str, folder_name: str, folder_version_key: str) -> ParsedSnapshot:
    tree = etree.parse(str(xml_path), _XML_PARSER)
    return parse_snapshot_root(tree.getroot(), work_id, folder_name, folder_version_key)


def parse_snapshot_root(
    root: etree._Element, work_id: str, folder_name: str, folder_version_key: str
) -> ParsedSnapshot:
    # Identification
    work = root.find(f".//{{{AKN_NS}}}FRBRWork")
    expr = root.find(f".//{{{AKN_NS}}}FRBRExpression")

    work_eli_el = work.find(f"{{{AKN_NS}}}FRBRalias[@name='eli']") if work is not None else None
    eli_uri = work_eli_el.get("value") if work_eli_el is not None else ""

    date_issued_el = work.find(f"{{{AKN_NS}}}FRBRdate[@name='dateIssued']") if work is not None else None
    date_issued = date_issued_el.get("date") if date_issued_el is not None else None

    frbr_ver_el = expr.find(f"{{{AKN_NS}}}FRBRversionNumber") if expr is not None else None
    frbr_ver = frbr_ver_el.get("value") if frbr_ver_el is not None else None

    expr_eli_el = expr.find(f"{{{AKN_NS}}}FRBRalias[@name='eli']") if expr is not None else None
    expr_eli = expr_eli_el.get("value") if expr_eli_el is not None else None

    dc_el = expr.find(f"{{{AKN_NS}}}FRBRdate[@name='dateConsolidated']") if expr is not None else None
    dc_date = dc_el.get("date") if dc_el is not None else None

    is_base = folder_version_key == ""
    if is_base:
        if frbr_ver:
            version_id = frbr_ver
        else:
            y, _, n = work_id.partition("/")
            digits = re.match(r"(\d+)", n)
            version_id = f"{y}{int(digits.group(1)):04d}" if digits else "base"
    else:
        version_id = folder_version_key

    eli_date_match = ELI_DATE_RE.search(expr_eli or "")
    eli_date = eli_date_match.group(1) if eli_date_match else None

    if is_base:
        date_consolidated = eli_date or date_issued or dc_date or ""
    else:
        if frbr_ver == folder_version_key and eli_date:
            date_consolidated = eli_date
        else:
            date_consolidated = dc_date or eli_date or date_issued or ""

    # Preface
    doc_num_el = root.find(f".//{{{AKN_NS}}}preface//{{{AKN_NS}}}docNumber")
    doc_title_el = root.find(f".//{{{AKN_NS}}}preface//{{{AKN_NS}}}docTitle")
    doc_number = norm_ws("".join(doc_num_el.itertext())) if doc_num_el is not None else ""
    title = norm_ws("".join(doc_title_el.itertext())) if doc_title_el is not None else ""

    # Classification keywords
    keywords: list[str] = []
    for kw in root.findall(f".//{{{AKN_NS}}}classification/{{{AKN_NS}}}keyword"):
        show_as = kw.get("showAs")
        if show_as and show_as not in keywords:
            keywords.append(show_as)

    # Proprietary metadata
    prop = root.find(f".//{{{AKN_NS}}}proprietary")
    is_in_force = True
    entry_into_force: Optional[str] = None
    admin_branch: Optional[str] = None
    type_statute: Optional[str] = None
    repeals: list[str] = []
    repealed_by: list[str] = []
    issued_under: list[str] = []
    pending_proposals: list[dict[str, str]] = []
    corrigenda: list[dict[str, str]] = []
    editorial_notes: list[str] = []

    # Build reference showAs lookup from <references>
    ref_show_as: dict[str, str] = {}
    for ref_item in root.findall(f".//{{{AKN_NS}}}references/*"):
        eid = ref_item.get("eId")
        if eid and ref_item.get("showAs"):
            ref_show_as[f"#{eid}"] = ref_item.get("showAs", "")

    if prop is not None:
        iif = prop.find(f"{{{FINLEX_NS}}}isInForce")
        if iif is not None:
            is_in_force = iif.get("value", "true").lower() == "true"

        eif = prop.find(f"{{{FINLEX_NS}}}inForce/{{{FINLEX_NS}}}dateEntryIntoForce")
        if eif is not None:
            entry_into_force = eif.get("date")

        ab = prop.find(f"{{{FINLEX_NS}}}administrativeBranch")
        if ab is not None:
            ref_to = ab.get("refersTo") or ""
            admin_branch = ref_show_as.get(ref_to, ref_to.lstrip("#"))

        ts = prop.find(f"{{{FINLEX_NS}}}typeStatute")
        if ts is not None:
            ref_to = ts.get("refersTo") or ""
            type_statute = ref_show_as.get(ref_to, ref_to.lstrip("#"))

        for r in prop.findall(f"{{{FINLEX_NS}}}repeals//{{{FINLEX_NS}}}ref"):
            txt = norm_ws("".join(r.itertext()))
            if txt:
                repeals.append(txt)

        for r in prop.findall(f"{{{FINLEX_NS}}}repealedBy//{{{FINLEX_NS}}}ref"):
            txt = norm_ws("".join(r.itertext()))
            if txt:
                repealed_by.append(txt)

        for r in prop.findall(f"{{{FINLEX_NS}}}issuedUnderThisAct//{{{FINLEX_NS}}}ref"):
            txt = norm_ws("".join(r.itertext()))
            if txt:
                issued_under.append(txt)

        for gp in prop.findall(f"{{{FINLEX_NS}}}pendingGovernmentProposals//{{{FINLEX_NS}}}ref"):
            lbl = norm_ws("".join(gp.itertext()))
            href = gp.get("href") or ""
            if lbl or href:
                pending_proposals.append({"label": lbl, "href": href})

        for corr in prop.findall(f"{{{FINLEX_NS}}}corrigenda/{{{FINLEX_NS}}}corrigendum"):
            dp = corr.find(f"{{{FINLEX_NS}}}datePublished")
            cref = corr.find(f"{{{FINLEX_NS}}}ref")
            corrigenda.append({
                "date": dp.get("date") if dp is not None and dp.get("date") else "",
                "ref": norm_ws("".join(cref.itertext())) if cref is not None else "",
                "href": cref.get("href", "") if cref is not None else "",
            })

        for ne in prop.findall(f"{{{FINLEX_NS}}}noteEditorial"):
            nt = norm_ws("".join(ne.itertext()))
            if nt:
                editorial_notes.append(nt)

    amended_map = parse_amended_by(root)
    am_info = amended_map.get(folder_version_key, {}) if not is_base else {}

    metadata = {
        "dateIssued": date_issued,
        "entryIntoForce": entry_into_force,
        "administrativeBranch": admin_branch,
        "typeStatute": type_statute,
        "keywords": keywords,
        "repeals": repeals,
        "repealedBy": repealed_by,
        "issuedUnderThisAct": issued_under,
        "pendingProposals": pending_proposals,
        "corrigenda": corrigenda,
        "editorialNotes": editorial_notes,
    }

    nodes: dict[str, ParsedNode] = {}
    root_ids: list[str] = []
    extra_trees: dict[str, list[str]] = {}

    def resolve_node_type(el: etree._Element) -> str:
        local = strip_ns(el.tag)
        if local == "hcontainer":
            name = el.get("name") or ""
            if name == "noteAuthorial":
                return "noteAuthorial"
            if name == "attachment":
                return "attachment"
            if name in ("entryIntoForce", "entryIntoForceStart"):
                return "entryIntoForce"
            if name == "statuteTextWrapper":
                return "text"
            if name == "conclusions":
                return "conclusions"
            return "hcontainer"
        if local in KNOWN_NODE_TYPES:
            return local
        return "hcontainer"

    def allocate_canonical_id(
        raw_eid: str,
        node_type: str,
        parent_id: Optional[str],
        parent_raw_canon: Optional[str],
        orig_ver: Optional[str],
        sibling_idx: int,
    ) -> tuple[str, Optional[str]]:
        if raw_eid:
            base_canon = canonicalize_eid(raw_eid)
            # If parent itself was disambiguated (parent_id != parent_raw_canon), rebase prefix
            if parent_id and parent_raw_canon and parent_id != parent_raw_canon:
                if base_canon.startswith(parent_raw_canon + "__"):
                    candidate = parent_id + base_canon[len(parent_raw_canon):]
                else:
                    candidate = f"{parent_id}__{base_canon}"
            else:
                candidate = base_canon
        else:
            prefix = f"{parent_id}__" if parent_id else ""
            candidate = f"{prefix}{node_type}_{sibling_idx}"
            base_canon = candidate

        if candidate not in nodes:
            return candidate, None

        # Collision: sibling duplicate in multipleVersions file
        ver_tag = (orig_ver or "").lstrip("@")
        if ver_tag:
            suffixed = f"{candidate}__v{ver_tag}"
            if suffixed not in nodes:
                return suffixed, base_canon
        k = 2
        while f"{candidate}__dup{k}" in nodes:
            k += 1
        return f"{candidate}__dup{k}", base_canon

    def walk_element(
        el: etree._Element,
        parent_id: Optional[str],
        parent_raw_canon: Optional[str],
        current_chapter: Optional[str],
        sibling_idx: int,
    ) -> Optional[str]:
        if not isinstance(el.tag, str):
            return None
        local = strip_ns(el.tag)
        if local not in HIERARCHY_TAGS:
            return None

        node_type = resolve_node_type(el)
        raw_eid = el.get("eId") or ""
        wid = el.get("wId")
        orig_ver = el.get(f"{{{FINLEX_NS}}}originalVersion")
        orig_label = el.get(f"{{{FINLEX_NS}}}originalVersionLabel")
        raw_canon = canonicalize_eid(raw_eid) if raw_eid else None

        cid, variant_of = allocate_canonical_id(
            raw_eid=raw_eid,
            node_type=node_type,
            parent_id=parent_id,
            parent_raw_canon=parent_raw_canon,
            orig_ver=orig_ver,
            sibling_idx=sibling_idx,
        )

        chap_key = cid if node_type == "chapter" else current_chapter

        num_el = el.find(f"{{{AKN_NS}}}num")
        num_txt = norm_ws("".join(num_el.itertext())) if num_el is not None else None
        if num_txt == "":
            num_txt = None

        heading_el = el.find(f"{{{AKN_NS}}}heading")
        heading_txt = norm_ws("".join(heading_el.itertext())) if heading_el is not None else None
        if heading_txt == "":
            heading_txt = None

        # Own content: <content> child, or direct <p>/<table> if element itself is intro/wrapUp
        blocks: list[dict[str, Any]] = []
        refs: list[dict[str, str]] = []
        text_parts: list[str] = []

        if local in ("intro", "wrapUp"):
            b, r, t = _extract_content_blocks(el)
            blocks.extend(b)
            refs.extend(r)
            if t:
                text_parts.append(t)
        else:
            for ch in el:
                if not isinstance(ch.tag, str):
                    continue
                ch_local = strip_ns(ch.tag)
                if ch_local == "content":
                    b, r, t = _extract_content_blocks(ch)
                    blocks.extend(b)
                    refs.extend(r)
                    if t:
                        text_parts.append(t)

        # CrossHeading stores its text in <heading> or direct text
        if local == "crossHeading" and not text_parts and not heading_txt:
            heading_txt = norm_ws("".join(el.itertext())) or None

        node = ParsedNode(
            canonical_id=cid,
            raw_eid=raw_eid,
            parent_id=parent_id,
            node_type=node_type,
            wid=wid,
            variant_of=variant_of,
            blame_version=orig_ver,
            blame_label=orig_label,
            num=num_txt,
            heading=heading_txt,
            text="\n".join(text_parts),
            blocks=blocks,
            refs=refs,
            child_ids=[],
            chapter_key=chap_key,
        )
        nodes[cid] = node

        child_idx = 0
        for ch in el:
            if not isinstance(ch.tag, str):
                continue
            ch_local = strip_ns(ch.tag)
            if ch_local in HIERARCHY_TAGS:
                child_idx += 1
                child_cid = walk_element(ch, cid, raw_canon or cid, chap_key, child_idx)
                if child_cid:
                    node.child_ids.append(child_cid)

        return cid

    body = root.find(f".//{{{AKN_NS}}}body")
    if body is not None:
        wrapper_idx = 0
        for bchild in body:
            if not isinstance(bchild.tag, str):
                continue
            b_local = strip_ns(bchild.tag)
            b_name = bchild.get("name") or ""

            if b_local == "hcontainer" and b_name == "statuteProvisionsWrapper":
                idx = 0
                for ch in bchild:
                    if not isinstance(ch.tag, str):
                        continue
                    idx += 1
                    cid = walk_element(ch, None, None, None, idx)
                    if cid:
                        root_ids.append(cid)
            elif b_local == "hcontainer" and b_name == "statuteTextWrapper":
                wrapper_idx += 1
                cid = walk_element(bchild, None, None, None, wrapper_idx)
                if cid:
                    root_ids.append(cid)
            elif b_local == "hcontainer" and b_name == "contentAbsent":
                # Empty repealed act marker; root_ids stays []
                continue
            elif b_local == "hcontainer" and b_name == "attachments":
                att_ids: list[str] = []
                idx = 0
                for ch in bchild:
                    if not isinstance(ch.tag, str):
                        continue
                    idx += 1
                    cid = walk_element(ch, None, None, None, idx)
                    if cid:
                        att_ids.append(cid)
                if att_ids:
                    extra_trees["attachments"] = att_ids
            elif b_local == "hcontainer" and b_name in ("amendmentEntryIntoForceAndApplianceProvisions", "entryIntoForce", "entryIntoForceStart"):
                eif_ids: list[str] = []
                if b_name in ("entryIntoForce", "entryIntoForceStart"):
                    wrapper_idx += 1
                    cid = walk_element(bchild, None, None, None, wrapper_idx)
                    if cid:
                        eif_ids.append(cid)
                else:
                    idx = 0
                    for ch in bchild:
                        if not isinstance(ch.tag, str):
                            continue
                        idx += 1
                        cid = walk_element(ch, None, None, None, idx)
                        if cid:
                            eif_ids.append(cid)
                if eif_ids:
                    extra_trees.setdefault("entryIntoForce", []).extend(eif_ids)
            elif b_local == "hcontainer" and b_name == "conclusions":
                wrapper_idx += 1
                cid = walk_element(bchild, None, None, None, wrapper_idx)
                if cid:
                    extra_trees.setdefault("conclusions", []).append(cid)
            elif b_local in HIERARCHY_TAGS:
                wrapper_idx += 1
                cid = walk_element(bchild, None, None, None, wrapper_idx)
                if cid:
                    root_ids.append(cid)

    return ParsedSnapshot(
        work_id=work_id,
        doc_number=doc_number,
        eli_uri=eli_uri,
        title=title,
        is_in_force=is_in_force,
        version_id=version_id,
        folder_name=folder_name,
        is_base=is_base,
        date_consolidated=date_consolidated,
        date_entry_into_force=am_info.get("date_entry_into_force"),
        amending_act_label=am_info.get("amending_act_label"),
        editorial_note=am_info.get("editorial_note"),
        metadata=metadata,
        nodes=nodes,
        root_ids=root_ids,
        extra_trees=extra_trees,
    )


def extract_catalog_entry_from_root(root: etree._Element) -> Optional[dict[str, Any]]:
    """Extract lightweight CatalogEntry metadata from a single <akomaNtoso> element without parsing body."""
    work_id, folder_name, folder_vkey = infer_identity_from_root(root)
    if not work_id:
        return None

    work = root.find(f".//{{{AKN_NS}}}FRBRWork")
    expr = root.find(f".//{{{AKN_NS}}}FRBRExpression")

    work_eli_el = work.find(f"{{{AKN_NS}}}FRBRalias[@name='eli']") if work is not None else None
    eli_uri = work_eli_el.get("value") if work_eli_el is not None else ""

    date_issued_el = work.find(f"{{{AKN_NS}}}FRBRdate[@name='dateIssued']") if work is not None else None
    date_issued = date_issued_el.get("date") if date_issued_el is not None else None

    frbr_ver_el = expr.find(f"{{{AKN_NS}}}FRBRversionNumber") if expr is not None else None
    frbr_ver = frbr_ver_el.get("value") if frbr_ver_el is not None else None

    dc_el = expr.find(f"{{{AKN_NS}}}FRBRdate[@name='dateConsolidated']") if expr is not None else None
    dc_date = dc_el.get("date") if dc_el is not None else None

    expr_eli_el = expr.find(f"{{{AKN_NS}}}FRBRalias[@name='eli']") if expr is not None else None
    expr_eli = expr_eli_el.get("value") if expr_eli_el is not None else ""
    eli_date_m = ELI_DATE_RE.search(expr_eli)
    eli_date = eli_date_m.group(1) if eli_date_m else None

    is_base = folder_vkey == ""
    if is_base:
        if frbr_ver:
            latest_version_id = frbr_ver
        else:
            y, _, n = work_id.partition("/")
            digits = re.match(r"(\d+)", n)
            latest_version_id = f"{y}{int(digits.group(1)):04d}" if digits else "base"
        latest_date = eli_date or date_issued or dc_date
    else:
        latest_version_id = folder_vkey
        latest_date = eli_date if (frbr_ver == folder_vkey and eli_date) else (dc_date or eli_date or date_issued)

    doc_num_el = root.find(f".//{{{AKN_NS}}}preface//{{{AKN_NS}}}docNumber")
    doc_title_el = root.find(f".//{{{AKN_NS}}}preface//{{{AKN_NS}}}docTitle")
    doc_number = norm_ws("".join(doc_num_el.itertext())) if doc_num_el is not None else ""
    title = norm_ws("".join(doc_title_el.itertext())) if doc_title_el is not None else ""

    keywords: list[str] = []
    for kw in root.findall(f".//{{{AKN_NS}}}classification/{{{AKN_NS}}}keyword"):
        show_as = kw.get("showAs")
        if show_as and show_as not in keywords:
            keywords.append(show_as)

    ref_show_as: dict[str, str] = {}
    for ref_item in root.findall(f".//{{{AKN_NS}}}references/*"):
        eid = ref_item.get("eId")
        if eid and ref_item.get("showAs"):
            ref_show_as[f"#{eid}"] = ref_item.get("showAs", "")

    prop = root.find(f".//{{{AKN_NS}}}proprietary")
    is_in_force = True
    admin_branch: Optional[str] = None
    type_statute: Optional[str] = None
    amendment_count = 0

    if prop is not None:
        iif = prop.find(f"{{{FINLEX_NS}}}isInForce")
        if iif is not None and iif.get("value") is not None:
            is_in_force = iif.get("value", "").lower() == "true"

        ab = prop.find(f"{{{FINLEX_NS}}}administrativeBranch")
        if ab is not None:
            ref_to = ab.get("refersTo") or ""
            admin_branch = ref_show_as.get(ref_to) or ref_to.lstrip("#") or None

        ts = prop.find(f"{{{FINLEX_NS}}}typeStatute")
        if ts is not None:
            ref_to = ts.get("refersTo") or ""
            type_statute = ref_show_as.get(ref_to) or ref_to.lstrip("#") or None

        amended = prop.findall(f"{{{FINLEX_NS}}}amendedBy/{{{FINLEX_NS}}}statuteReference")
        amendment_count = len(amended)

    slug = work_id.replace("/", "_")
    return {
        "workId": work_id,
        "docNumber": doc_number or "/".join(reversed(work_id.split("/", 1))),
        "title": title or work_id,
        "eliUri": eli_uri,
        "isInForce": is_in_force,
        "dateIssued": date_issued,
        "administrativeBranch": admin_branch,
        "typeStatute": type_statute,
        "keywords": keywords,
        "versionCount": max(1, amendment_count + 1) if not is_base else 1,
        "amendmentCount": amendment_count,
        "latestVersionId": latest_version_id,
        "latestDate": latest_date,
        "nodeCount": 0,
        "bundleFile": f"acts/{slug}.json.gz",
    }


def parse_akn_xml_list_catalog(xml_bytes: bytes) -> list[dict[str, Any]]:
    """Parse an <AknXmlList> (or single <akomaNtoso>) XML response into lightweight CatalogEntry dicts."""
    if not xml_bytes or not xml_bytes.strip():
        return []
    root = etree.fromstring(xml_bytes, _XML_PARSER)
    local = strip_ns(root.tag)
    if local == "akomaNtoso":
        docs = [root]
    else:
        docs = root.findall(f".//{{{AKN_NS}}}akomaNtoso")

    entries: list[dict[str, Any]] = []
    seen: set[str] = set()
    for doc in docs:
        entry = extract_catalog_entry_from_root(doc)
        if entry and entry["workId"] not in seen:
            seen.add(entry["workId"])
            entries.append(entry)
    return entries

