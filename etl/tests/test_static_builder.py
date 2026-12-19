from __future__ import annotations

import asyncio
import gzip
import json
from pathlib import Path

import httpx

from finlex_etl.build_static_corpus import TOP_50_WORK_IDS, build_static_corpus
from finlex_etl.finlex_client import FinlexApiClient

SAMPLE_V1 = b"""<?xml version="1.0" encoding="UTF-8"?>
<akomaNtoso xmlns="http://docs.oasis-open.org/legaldocml/ns/akn/3.0" xmlns:finlex="http://data.finlex.fi/schema/finlex">
  <act contains="multipleVersions" name="main">
    <meta>
      <identification source="#organization_fi.finlex">
        <FRBRWork>
          <FRBRuri value="/akn/fi/act/statute-consolidated/2020/10"/>
          <FRBRalias name="eli" value="http://data.finlex.fi/eli/sd/2020/10/ajantasa"/>
          <FRBRdate date="2020-01-01" name="dateIssued"/>
        </FRBRWork>
        <FRBRExpression>
          <FRBRuri value="/akn/fi/act/statute-consolidated/2020/10/fin@"/>
          <FRBRversionNumber value="20200010"/>
          <FRBRdate date="2020-01-01" name="dateConsolidated"/>
        </FRBRExpression>
      </identification>
      <proprietary source="#organization_fi.finlex">
        <finlex:isInForce value="true"/>
      </proprietary>
    </meta>
    <preface><p><docNumber>10/2020</docNumber><docTitle>Staattinen testilaki</docTitle></p></preface>
    <body>
      <hcontainer name="statuteProvisionsWrapper">
        <section eId="sec_1">
          <num>1 \xc2\xa7</num>
          <heading>Alku</heading>
          <subsection eId="sec_1__subsec_1">
            <content><p>Alkuper\xc3\xa4inen teksti.</p></content>
          </subsection>
        </section>
      </hcontainer>
    </body>
  </act>
</akomaNtoso>
"""

SAMPLE_V2 = b"""<?xml version="1.0" encoding="UTF-8"?>
<akomaNtoso xmlns="http://docs.oasis-open.org/legaldocml/ns/akn/3.0" xmlns:finlex="http://data.finlex.fi/schema/finlex">
  <act contains="multipleVersions" name="main">
    <meta>
      <identification source="#organization_fi.finlex">
        <FRBRWork>
          <FRBRuri value="/akn/fi/act/statute-consolidated/2020/10"/>
          <FRBRalias name="eli" value="http://data.finlex.fi/eli/sd/2020/10/ajantasa"/>
          <FRBRdate date="2020-01-01" name="dateIssued"/>
        </FRBRWork>
        <FRBRExpression>
          <FRBRuri value="/akn/fi/act/statute-consolidated/2020/10/fin@20220050"/>
          <FRBRversionNumber value="20220050"/>
          <FRBRdate date="2022-05-01" name="dateConsolidated"/>
        </FRBRExpression>
      </identification>
      <proprietary source="#organization_fi.finlex">
        <finlex:isInForce value="true"/>
        <finlex:amendedBy>
          <finlex:statuteReference>
            <finlex:ref href="/akn/fi/act/statute/2022/50">50/2022</finlex:ref>
            <finlex:inForce><finlex:dateEntryIntoForce date="2022-05-01"/></finlex:inForce>
          </finlex:statuteReference>
        </finlex:amendedBy>
      </proprietary>
    </meta>
    <preface><p><docNumber>10/2020</docNumber><docTitle>Staattinen testilaki</docTitle></p></preface>
    <body>
      <hcontainer name="statuteProvisionsWrapper">
        <section eId="sec_1">
          <num>1 \xc2\xa7</num>
          <heading>Alku</heading>
          <subsection eId="sec_1__subsec_1v20220050" finlex:originalVersion="@20220050">
            <content><p>P\xc3\xa4ivitetty teksti.</p></content>
          </subsection>
        </section>
      </hcontainer>
    </body>
  </act>
</akomaNtoso>
"""


def test_top_50_work_ids_count_and_uniqueness():
    assert len(TOP_50_WORK_IDS) == 50
    assert len(set(TOP_50_WORK_IDS)) == 50


def test_build_static_corpus_and_skip_existing(tmp_path: Path):
    calls: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(request.url.path)
        if request.url.path.endswith("/statute-consolidated/list"):
            return httpx.Response(
                200,
                json=[
                    {
                        "akn_uri": "https://opendata.finlex.fi/finlex/avoindata/v1/akn/fi/act/statute-consolidated/2020/10/fin@",
                    },
                    {
                        "akn_uri": "https://opendata.finlex.fi/finlex/avoindata/v1/akn/fi/act/statute-consolidated/2020/10/fin@20220050",
                    },
                ],
            )
        if request.url.path.endswith("/2020/10/fin%40") or request.url.path.endswith("/2020/10/fin@"):
            return httpx.Response(200, content=SAMPLE_V1, headers={"Content-Type": "application/xml"})
        if request.url.path.endswith("/2020/10/fin%4020220050") or request.url.path.endswith("/2020/10/fin@20220050"):
            return httpx.Response(200, content=SAMPLE_V2, headers={"Content-Type": "application/xml"})
        return httpx.Response(404)

    async def run() -> None:
        client = FinlexApiClient(transport=httpx.MockTransport(handler))
        try:
            out_dir = tmp_path / "data"
            manifest, failures = await build_static_corpus(out_dir, ["2020/10"], client=client)
            assert failures == 0
            assert manifest["actCount"] == 1
            assert manifest["workIds"] == ["2020/10"]

            act_gz = out_dir / "acts" / "2020_10.json.gz"
            cat_gz = out_dir / "catalog.json.gz"
            man_json = out_dir / "manifest.json"
            assert act_gz.is_file()
            assert cat_gz.is_file()
            assert man_json.is_file()

            bundle = json.loads(gzip.decompress(act_gz.read_bytes()).decode("utf-8"))
            assert bundle["workId"] == "2020/10"
            assert len(bundle["versions"]) == 2

            catalog = json.loads(gzip.decompress(cat_gz.read_bytes()).decode("utf-8"))
            assert len(catalog) == 1
            assert catalog[0]["bundleFile"] == "data/acts/2020_10.json.gz"
            assert catalog[0]["versionCount"] == 2
            assert catalog[0]["amendmentCount"] == 1

            # Second run with --skip-existing must make ZERO upstream HTTP calls
            calls_before = len(calls)
            manifest2, failures2 = await build_static_corpus(
                out_dir, ["2020/10"], skip_existing=True, client=client
            )
            assert failures2 == 0
            assert manifest2["actCount"] == 1
            assert len(calls) == calls_before
        finally:
            await client.aclose()

    asyncio.run(run())
