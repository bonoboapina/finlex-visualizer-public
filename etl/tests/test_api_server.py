from __future__ import annotations

import gzip
import json
from pathlib import Path

import httpx
from fastapi.testclient import TestClient

from finlex_etl.api_server import create_app
from finlex_etl.finlex_client import FinlexApiClient
from finlex_etl.parser import parse_akn_xml_list_catalog, parse_snapshot, parse_snapshot_bytes

REPO_ROOT = Path(__file__).resolve().parents[2]
SAMPLE_XML_PATH = REPO_ROOT / "data_format" / "tieliikennelaki.xml"

MINIMAL_ACT_V1 = b"""<?xml version="1.0" encoding="UTF-8"?>
<akomaNtoso xmlns="http://docs.oasis-open.org/legaldocml/ns/akn/3.0" xmlns:finlex="http://data.finlex.fi/schema/finlex">
  <act contains="multipleVersions" name="main">
    <meta>
      <identification source="#organization_fi.finlex">
        <FRBRWork>
          <FRBRuri value="/akn/fi/act/statute-consolidated/2020/100"/>
          <FRBRalias name="eli" value="http://data.finlex.fi/eli/sd/2020/100/ajantasa"/>
          <FRBRdate date="2020-01-15" name="dateIssued"/>
        </FRBRWork>
        <FRBRExpression>
          <FRBRuri value="/akn/fi/act/statute-consolidated/2020/100/fin@"/>
          <FRBRversionNumber value="20200100"/>
          <FRBRdate date="2020-01-15" name="dateConsolidated"/>
        </FRBRExpression>
      </identification>
      <proprietary source="#organization_fi.finlex">
        <finlex:isInForce value="true"/>
        <finlex:corrigenda>
          <finlex:corrigendum href="/akn/fi/act/statute/2020/100/fin@">
            <finlex:datePublished date="2020-02-01"/>
            <finlex:ref href="media/corrigenda/sk20200100_1.pdf">100/2020</finlex:ref>
          </finlex:corrigendum>
        </finlex:corrigenda>
      </proprietary>
    </meta>
    <preface><p><docNumber>100/2020</docNumber><docTitle>Testilaki rajapinnasta</docTitle></p></preface>
    <body>
      <hcontainer name="statuteProvisionsWrapper">
        <section eId="sec_1">
          <num>1 \xc2\xa7</num>
          <heading>Soveltamisala</heading>
          <subsection eId="sec_1__subsec_1">
            <content><p>T\xc3\xa4t\xc3\xa4 lakia sovelletaan vanhaan tekstiin.</p></content>
          </subsection>
        </section>
      </hcontainer>
    </body>
  </act>
</akomaNtoso>
"""

MINIMAL_ACT_V2 = b"""<?xml version="1.0" encoding="UTF-8"?>
<akomaNtoso xmlns="http://docs.oasis-open.org/legaldocml/ns/akn/3.0" xmlns:finlex="http://data.finlex.fi/schema/finlex">
  <act contains="multipleVersions" name="main">
    <meta>
      <identification source="#organization_fi.finlex">
        <FRBRWork>
          <FRBRuri value="/akn/fi/act/statute-consolidated/2020/100"/>
          <FRBRalias name="eli" value="http://data.finlex.fi/eli/sd/2020/100/ajantasa"/>
          <FRBRdate date="2020-01-15" name="dateIssued"/>
        </FRBRWork>
        <FRBRExpression>
          <FRBRuri value="/akn/fi/act/statute-consolidated/2020/100/fin@20220055"/>
          <FRBRversionNumber value="20220055"/>
          <FRBRdate date="2022-03-01" name="dateConsolidated"/>
        </FRBRExpression>
      </identification>
      <proprietary source="#organization_fi.finlex">
        <finlex:isInForce value="true"/>
        <finlex:amendedBy>
          <finlex:statuteReference>
            <finlex:ref href="/akn/fi/act/statute/2022/55">55/2022</finlex:ref>
            <finlex:inForce><finlex:dateEntryIntoForce date="2022-03-01"/></finlex:inForce>
            <finlex:noteEditorial>muutt. 1 \xc2\xa7:n 1 mom.</finlex:noteEditorial>
          </finlex:statuteReference>
        </finlex:amendedBy>
      </proprietary>
    </meta>
    <preface><p><docNumber>100/2020</docNumber><docTitle>Testilaki rajapinnasta</docTitle></p></preface>
    <body>
      <hcontainer name="statuteProvisionsWrapper">
        <section eId="sec_1">
          <num>1 \xc2\xa7</num>
          <heading>Soveltamisala</heading>
          <subsection eId="sec_1__subsec_1v20220055" finlex:originalVersion="@20220055" finlex:originalVersionLabel="1.3.2022/55">
            <content><p>T\xc3\xa4t\xc3\xa4 lakia sovelletaan uuteen tekstiin.</p></content>
          </subsection>
        </section>
      </hcontainer>
    </body>
  </act>
</akomaNtoso>
"""


def test_parse_snapshot_bytes_matches_file():
    assert SAMPLE_XML_PATH.is_file()
    raw = SAMPLE_XML_PATH.read_bytes()
    from_file = parse_snapshot(SAMPLE_XML_PATH, "2018/729", "fin@20230556", "20230556")
    from_bytes = parse_snapshot_bytes(raw, "2018/729", "fin@20230556", "20230556")
    assert from_bytes.title == from_file.title == "Tieliikennelaki"
    assert len(from_bytes.nodes) == len(from_file.nodes)
    assert from_bytes.root_ids == from_file.root_ids

    body_without_decl = raw.split(b"?>", 1)[-1]
    catalog_entries = parse_akn_xml_list_catalog(
        b"<AknXmlList><Results>" + body_without_decl + b"</Results></AknXmlList>"
    )
    assert len(catalog_entries) == 1
    assert catalog_entries[0]["workId"] == "2018/729"
    assert catalog_entries[0]["title"] == "Tieliikennelaki"


def test_api_server_progressive_compile_cache_search_and_lazy_media(tmp_path: Path):
    calls: list[tuple[str, str]] = []
    rate_limit_once = {"done": False}

    def handler(request: httpx.Request) -> httpx.Response:
        # Every upstream request MUST include User-Agent and Accept-Encoding: gzip
        assert "finlex-visualizer" in request.headers.get("user-agent", "")
        assert "gzip" in request.headers.get("accept-encoding", "")

        path = request.url.path
        calls.append((path, str(request.url.query)))

        # Simulate one 429 on list to test retry/backoff
        if path.endswith("/statute-consolidated/list") and not rate_limit_once["done"]:
            rate_limit_once["done"] = True
            return httpx.Response(429, headers={"Retry-After": "0"})

        if path.endswith("/statute-consolidated/list"):
            return httpx.Response(
                200,
                json=[
                    {
                        "akn_uri": "https://opendata.finlex.fi/finlex/avoindata/v1/akn/fi/act/statute-consolidated/2020/100/fin@",
                        "status": "MODIFIED",
                    },
                    {
                        "akn_uri": "https://opendata.finlex.fi/finlex/avoindata/v1/akn/fi/act/statute-consolidated/2020/100/fin@20220055",
                        "status": "MODIFIED",
                    },
                    {
                        "akn_uri": "https://opendata.finlex.fi/finlex/avoindata/v1/akn/fi/act/statute-consolidated/2020/100/swe@",
                        "status": "MODIFIED",
                    },
                ],
            )

        if path.endswith("/2020/100/fin%40latest") or path.endswith("/2020/100/fin@latest"):
            return httpx.Response(200, content=MINIMAL_ACT_V2, headers={"Content-Type": "application/xml"})

        if path.endswith("/2020/100/fin%40") or path.endswith("/2020/100/fin@"):
            return httpx.Response(200, content=MINIMAL_ACT_V1, headers={"Content-Type": "application/xml"})

        if path.endswith("/2020/100/fin%4020220055") or path.endswith("/2020/100/fin@20220055"):
            return httpx.Response(200, content=MINIMAL_ACT_V2, headers={"Content-Type": "application/xml"})

        if path.endswith("/statute-consolidated") and "titleContains=rajapinnasta" in str(request.url.query):
            body = b"<AknXmlList><Results>" + MINIMAL_ACT_V2.split(b"?>", 1)[-1] + b"</Results></AknXmlList>"
            return httpx.Response(200, content=body, headers={"Content-Type": "application/xml"})

        if path.endswith("/2020/100/fin%4020220055/corrigenda/sk20200100_1.pdf") or path.endswith(
            "/2020/100/fin@20220055/corrigenda/sk20200100_1.pdf"
        ):
            return httpx.Response(200, content=b"%PDF-1.4 fake", headers={"Content-Type": "application/pdf"})

        if path.endswith("/2020/100/fin%4020220055/media/sign.gif") or path.endswith(
            "/2020/100/fin@20220055/media/sign.gif"
        ):
            return httpx.Response(200, content=b"GIF89a", headers={"Content-Type": "image/gif"})

        return httpx.Response(404)

    mock_client = FinlexApiClient(transport=httpx.MockTransport(handler))
    app = create_app(cache_dir=tmp_path / "cache", client=mock_client)

    with TestClient(app) as tc:
        # 1. Health & starter catalog
        health = tc.get("/api/health").json()
        assert health["mode"] == "api-only"
        assert health["cache"]["catalogEntries"] >= 10
        assert health["cache"]["mediaCachedBytes"] == 0

        # 2. Fast phase: mode=latest returns immediate single-version preview
        r_latest = tc.get("/acts/2020_100.json.gz?mode=latest")
        assert r_latest.status_code == 200
        assert r_latest.headers["x-finlex-bundle-mode"] == "latest"
        b_latest = r_latest.json()
        assert b_latest["title"] == "Testilaki rajapinnasta"
        assert len(b_latest["versions"]) == 1

        # 3. Full phase: compiles both fin@ versions (skips swe@!), computes word diff, caches on disk
        r_full = tc.get("/acts/2020_100.json.gz?mode=full")
        assert r_full.status_code == 200
        assert r_full.headers["x-finlex-bundle-mode"] == "full"
        assert r_full.headers["x-finlex-cache"] == "miss"
        b_full = r_full.json()
        assert len(b_full["versions"]) == 2
        revs = b_full["nodes"]["sec_1__subsec_1"]["revisions"]
        assert len(revs) == 2
        assert revs[1]["changeType"] == "MODIFIED"
        assert any(op["op"] == "ins" and "uuteen" in op["text"] for op in revs[1]["diffFromPrev"])

        # 4. Subsequent request hits lightweight disk cache with ZERO upstream calls
        call_count_before = len(calls)
        r_cached = tc.get("/acts/2020_100.json.gz?mode=latest")
        assert r_cached.status_code == 200
        assert r_cached.headers["x-finlex-bundle-mode"] == "full"
        assert r_cached.headers["x-finlex-cache"] == "hit"
        assert len(calls) == call_count_before

        # 5. Live search finds the act & merges into catalog
        r_search = tc.get("/api/search?q=rajapinnasta")
        assert r_search.status_code == 200
        payload = r_search.json()
        assert payload["source"] == "live"
        assert any(e["workId"] == "2020/100" for e in payload["results"])

        # 6. Lazy on-demand media & corrigenda streaming (never stored on disk!)
        r_pdf = tc.get("/media/2020_100/corrigenda/sk20200100_1.pdf")
        assert r_pdf.status_code == 200
        assert r_pdf.headers["content-type"].startswith("application/pdf")
        assert r_pdf.content == b"%PDF-1.4 fake"

        r_img = tc.get("/media/2020_100/sign.gif")
        assert r_img.status_code == 200
        assert r_img.headers["content-type"].startswith("image/gif")
        assert r_img.content == b"GIF89a"

        # Verify cache only holds text JSON + SQLite, zero heavy media bytes
        stats = tc.get("/api/cache/stats").json()
        assert stats["cachedFullActs"] == 1
        assert stats["mediaCachedBytes"] == 0

        # Verify /catalog.json.gz returns valid catalog JSON (TestClient auto-decompresses gzip)
        r_cat = tc.get("/catalog.json.gz")
        assert r_cat.status_code == 200
        cat_data = r_cat.json()
        assert any(e["workId"] == "2020/100" for e in cat_data)
