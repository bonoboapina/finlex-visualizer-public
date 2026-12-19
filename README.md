# Finlex Diff — Finnish Legal Diff & Timeline Visualizer

**Live demo:** https://bonoboapina.github.io/finlex-visualizer-public/

An IDE-style viewer for Finnish consolidated legislation (*Ajantasaistettu lainsäädäntö*), inspired by Git diff, blame gutters, and spatial research canvases. Built to make statutory amendment history readable at a glance — entirely as a static web app on GitHub Pages with no backend server.

---

## What It Does

- **IDE-Style Statute Reader:** Virtualized reading view for long statutes with legal numbering, tables, LaTeX formulas, attachments, entry-into-force (*Voimaantulo*) blocks, and Light/Dark + Serif/Sans typography controls.
- **Gutter Blame & Churn Heatbar:** Every provision shows a 3px churn heatbar and blame badge (`statute · revision count`) indicating when it last changed and how frequently it has been amended.
- **Interactive Timeline Rail:** Edge-of-screen commit timeline with log-scaled stacked churn bars. Click any version to jump in time, or **click-and-drag** (or `Shift+Click`) across two points to diff arbitrary versions $V_a \leftrightarrow V_b$ with a *"Vain muutokset"* (changed-only) filter.
- **Provision & Phrase History Tracing:** Inspect full revision history (Unified / Side-by-Side / Clean views) for any provision, or **highlight any phrase** inside a section to filter its history to the exact revisions that introduced or modified that text.
- **Inline Cross-Reference Peek:** Hover or click `#entryIntoForce_*` anchors and statutory `<ref>` links to preview referenced provisions without losing your place.
- **Spatial Canvas (`Kangas`):** Pan/zoom infinite workspace for comparing multiple statutes or torn-off diffs side-by-side, with per-card $V_a \leftrightarrow V_b$ version diffing, bezier links, topological auto-layout, minimap, `localStorage` persistence, and shareable `#canvas=` links.
- **Browser-First Caching:** Bundles are stored in your browser's **`IndexedDB`** (`finlex-static-cache-v1`) with an offline app-shell Service Worker, so repeat visits and switching between previously opened laws are instant.

---

## Architecture (Zero-Backend Static)

1. **Weekly Data Build (GitHub Actions):** [finlex-build-static](./etl/finlex_etl/build_static_corpus.py) fetches Finnish Akoma Ntoso 3.0 XML snapshots for the **top 50 consolidated Finnish laws** from the [Finlex Open Data API v1](https://opendata.finlex.fi/swagger-ui/index.html), computes normalized ASTs and word-level diffs, and writes level-9 gzipped JSON bundles (`~7.7 MB` total).
2. **Static SPA (GitHub Pages):** The React + TypeScript + Vite frontend compiles into `web/dist/` (`~9.6 MB` including all 50 laws) and deploys via [.github/workflows/deploy-pages.yml](./.github/workflows/deploy-pages.yml).
3. **On-Demand Heavy Media:** Embedded images (`<img>`) and corrigenda PDFs (`<a>`) are never copied into the repo or Pages artifact — they load directly from `opendata.finlex.fi` only when viewed or clicked (`0 B` hosted media).

---

## Strengths

- **Zero infrastructure & zero hosting cost:** Runs 100% on GitHub Pages with no API server, database, or proxy to maintain.
- **Lightweight footprint:** `~7.7 MB` of gzipped text data (`~9.6 MB` total site build) compared to `~1.3 GB` for the full offline Finlex corpus.
- **Fast, local-first UX:** Once a statute is opened, it is cached in browser `IndexedDB` for instant reloads and offline reading; word diffs, timeline scrubbing, and spatial canvas layouts all run client-side.
- **Shareable research state:** Spatial Canvas layouts persist automatically in `localStorage` and can be shared via `#canvas=` URL hashes.
- **Automated updates:** GitHub Actions refreshes the 50-law dataset every Monday at 04:00 UTC (and supports manual refresh via `workflow_dispatch`).

## Weaknesses & Limitations

- **Curated 50-law subset only:** Because Finlex Open Data does not return CORS headers on XML/JSON endpoints, a pure static browser app cannot fetch arbitrary unbundled statutes directly from `opendata.finlex.fi`. Statutes outside the bundled top 50 link out to `Finlex.fi` instead. *(Supporting all 56,000+ laws on demand requires a small backend proxy.)*
- **Weekly freshness, not real-time:** Statutory updates appear after the scheduled weekly build (or a manual workflow run), not immediately upon publication in Finlex.
- **Finnish (`fin`) language only:** Swedish (`swe`) versions are intentionally skipped to keep the static bundle small.
- **Media & PDFs require internet access:** Images (e.g., traffic signs in *Tieliikennelaki*) and corrigenda PDFs stream directly from Finlex and are not cached offline.
- **Slow cold CI builds:** Fetching all 50 multi-version statutes from scratch takes ~10–12 minutes due to Finlex API rate-limit pacing (subsequent pushes reuse the GitHub Actions cache and build in ~1 minute).
- **Informational tool only:** Parsed automatically from Finlex Akoma Ntoso XML (which has historical metadata quirks across older exports). Always verify legally binding wording against official [Finlex.fi](https://www.finlex.fi/) publications.

---

## Local Development

```bash
# 1. Build the top-50 static dataset locally into web/public/data/
uv run --directory etl finlex-build-static --out ../web/public/data --skip-existing

# 2. Run the frontend dev server
cd web && npm install && npm run dev
```

Or using Docker (no local Node/Python needed):

```bash
docker compose --profile build run --rm builder
docker compose up
```

### Tests & Production Build

```bash
# Python ETL & static builder tests
uv run --directory etl pytest -v

# Frontend unit tests, lint, and subpath production build
cd web && npm test && npm run lint && VITE_BASE_PATH="/finlex-visualizer-public/" npm run build
```

---

## Data Source

Legislation data is sourced from the **Finlex Open Data API v1** (`https://opendata.finlex.fi/finlex/avoindata/v1`, Akoma Ntoso 3.0 XML), maintained by the Ministry of Justice of Finland.
