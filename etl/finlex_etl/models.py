from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Optional


@dataclass
class ParsedNode:
    canonical_id: str
    raw_eid: str
    parent_id: Optional[str]
    node_type: str
    wid: Optional[str] = None
    variant_of: Optional[str] = None
    blame_version: Optional[str] = None
    blame_label: Optional[str] = None
    num: Optional[str] = None
    heading: Optional[str] = None
    text: str = ""
    blocks: list[dict[str, Any]] = field(default_factory=list)
    refs: list[dict[str, str]] = field(default_factory=list)
    child_ids: list[str] = field(default_factory=list)
    chapter_key: Optional[str] = None


@dataclass
class ParsedSnapshot:
    work_id: str
    doc_number: str
    eli_uri: str
    title: str
    is_in_force: bool
    version_id: str
    folder_name: str
    is_base: bool
    date_consolidated: str
    date_entry_into_force: Optional[str]
    amending_act_label: Optional[str]
    editorial_note: Optional[str]
    metadata: dict[str, Any]
    nodes: dict[str, ParsedNode]
    root_ids: list[str]
    extra_trees: dict[str, list[str]]
