from __future__ import annotations

from pathlib import Path
import pytest

from finlex_etl.diff_engine import compile_act_bundle, compute_word_diff, verify_bundle_roundtrip
from finlex_etl.models import ParsedNode, ParsedSnapshot
from finlex_etl.parser import canonicalize_eid, parse_snapshot, statute_ref_to_version_key

REPO_ROOT = Path(__file__).resolve().parents[2]
RAW_CORPUS = REPO_ROOT / "raw_data" / "statute-consolidated"


def test_canonicalize_eid_strips_v8_segments():
    assert canonicalize_eid("chp_5__sec_89v20201040__subsec_2v20230333") == "chp_5__sec_89__subsec_2"
    assert canonicalize_eid("chp_3__sec_39av20200360") == "chp_3__sec_39a"
    assert canonicalize_eid("chp_1__sec_2__subsec_1__para_21") == "chp_1__sec_2__subsec_1__para_21"
    assert canonicalize_eid("part_3__chp_9v20091188__sec_1v20091188") == "part_3__chp_9__sec_1"


def test_statute_ref_to_version_key():
    assert statute_ref_to_version_key("/akn/fi/act/statute/2023/333") == "20230333"
    assert statute_ref_to_version_key("/akn/fi/act/statute/2021/95") == "20210095"
    assert statute_ref_to_version_key("/akn/fi/act/statute-consolidated/1919/122-011") == "19190122"


def test_word_diff_round_trip():
    old = "Tätä lakia sovelletaan sotilasajoneuvojen käyttämiseen tiellä."
    new = "Tätä lakia sovelletaan Puolustusvoimien ajoneuvojen ja yhdistelmien käyttämiseen tiellä."
    ops = compute_word_diff(old, new)
    assert ops is not None
    assert "".join(o["text"] for o in ops if o["op"] != "ins") == old
    assert "".join(o["text"] for o in ops if o["op"] != "del") == new
    assert compute_word_diff(old, old) is None


def test_renumbered_similarity_alignment():
    def make_snap(ver: str, is_base: bool, sec_id: str, text: str) -> ParsedSnapshot:
        chp = ParsedNode(
            canonical_id="chp_1",
            raw_eid="chp_1",
            parent_id=None,
            node_type="chapter",
            num="1 luku",
            child_ids=[sec_id],
            chapter_key="chp_1",
        )
        sec = ParsedNode(
            canonical_id=sec_id,
            raw_eid=sec_id,
            parent_id="chp_1",
            node_type="section",
            num="5 §" if sec_id == "chp_1__sec_5" else "6 §",
            text=text,
            chapter_key="chp_1",
        )
        return ParsedSnapshot(
            work_id="2020/1",
            doc_number="1/2020",
            eli_uri="",
            title="Testilaki",
            is_in_force=True,
            version_id=ver,
            folder_name="fin@" if is_base else f"fin@{ver}",
            is_base=is_base,
            date_consolidated="2020-01-01",
            date_entry_into_force=None,
            amending_act_label=None,
            editorial_note=None,
            metadata={},
            nodes={"chp_1": chp, sec_id: sec},
            root_ids=["chp_1"],
            extra_trees={},
        )

    s1 = make_snap(
        "20200001",
        True,
        "chp_1__sec_5",
        "Kuljettajan on noudatettava tieliikenteessä erityistä varovaisuutta ja liikennesääntöjä.",
    )
    s2 = make_snap(
        "20210002",
        False,
        "chp_1__sec_6",
        "Kuljettajan on noudatettava tieliikenteessä erityistä varovaisuutta ja kaikkia liikennesääntöjä.",
    )
    bundle = compile_act_bundle([s1, s2])
    assert verify_bundle_roundtrip(bundle, [s1, s2]) == []
    revs = bundle["nodes"]["chp_1__sec_6"]["revisions"]
    assert revs[0]["changeType"] == "RENUMBERED"
    assert revs[0]["movedFromId"] == "chp_1__sec_5"
    assert bundle["versions"][1]["stats"]["renumbered"] == 1


@pytest.mark.skipif(not RAW_CORPUS.is_dir(), reason="raw_data/statute-consolidated not present")
def test_tieliikennelaki_2018_729_roundtrip_and_quirks():
    act_dir = RAW_CORPUS / "2018" / "729"
    snaps = []
    for sub in sorted(act_dir.iterdir()):
        if sub.is_dir() and sub.name.startswith("fin@") and (sub / "main.xml").is_file():
            snaps.append(parse_snapshot(sub / "main.xml", "2018/729", sub.name, sub.name[4:]))
    assert len(snaps) == 17

    bundle = compile_act_bundle(snaps)
    assert verify_bundle_roundtrip(bundle, snaps) == []
    assert bundle["title"] == "Tieliikennelaki"
    assert bundle["versions"][0]["versionId"] == "20180729"
    assert bundle["versions"][-1]["versionId"] == "20261079"
    assert bundle["versions"][-1]["amendingActLabel"] == "1079/2026"
    assert bundle["versions"][-1]["dateEntryIntoForce"] == "2026-11-30"
    # Entry-into-force anchor link target preserved in extra nodes
    assert "entryIntoForce_20200360" in bundle["nodes"]
    # Native blame preserved on chp_5__sec_89__subsec_2
    subsec2_revs = bundle["nodes"]["chp_5__sec_89__subsec_2"]["revisions"]
    assert any(r.get("blameVersion") == "@20230333" for r in subsec2_revs)


@pytest.mark.skipif(not RAW_CORPUS.is_dir(), reason="raw_data/statute-consolidated not present")
@pytest.mark.parametrize(
    "work_id",
    ["1734/1-000", "2022/824", "2017/79", "1734/4-000"],
)
def test_edge_case_acts_roundtrip(work_id: str):
    year, num = work_id.split("/")
    act_dir = RAW_CORPUS / year / num
    snaps = []
    for sub in sorted(act_dir.iterdir()):
        if sub.is_dir() and sub.name.startswith("fin@") and (sub / "main.xml").is_file():
            snaps.append(parse_snapshot(sub / "main.xml", work_id, sub.name, sub.name[4:]))
    # For 1734/4-000 (42 versions), test first 4 and last 4 to keep unit tests fast while still checking sibling duplicates
    if work_id == "1734/4-000":
        snaps.sort(key=lambda s: (0 if s.is_base else 1, s.folder_name))
        snaps = snaps[:4] + snaps[-4:]

    bundle = compile_act_bundle(snaps)
    assert verify_bundle_roundtrip(bundle, snaps) == []

    if work_id == "1734/1-000":
        assert bundle["isInForce"] is False
        assert bundle["treeByVersion"][bundle["versions"][0]["versionId"]] == []
    elif work_id == "1734/4-000":
        assert any(tl.get("variantOf") == "chp_17__sec_18__subsec_2" for tl in bundle["nodes"].values())
    elif work_id == "2017/79":
        assert any(
            any(b.get("type") == "latex" for b in rev.get("blocks", []))
            for tl in bundle["nodes"].values()
            for rev in tl["revisions"]
        )
