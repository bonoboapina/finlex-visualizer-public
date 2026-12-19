# Finlex Akoma Ntoso Legal Diff & Timeline Visualizer

Local-first visualizer for Finnish consolidated legislation (*Ajantasaistettu lainsäädäntö*), built around IDE/Git diff paradigms: inline blame gutters, churn heatbars, word-level semantic diffs, edge-of-screen commit timeline rail, and a pan/zoom spatial canvas.

See [design.md](./design.md) for the full architecture and UX specification.

---

## Project Status

### ✅ Completed: Phase 0 (Corpus Audit) & Phase 1 (Offline Python ETL)

1. **Corpus Discovery & Structural Audit**
   - [etl/audit_corpus.py](./etl/audit_corpus.py) scanned all **56,590 acts** (`1734`–`2026`, **66,582** `fin@*` snapshots) and deep-audited **772 XML snapshots** across 347 stratified acts, producing [data_format/corpus_profile.json](./data_format/corpus_profile.json).
   - Key Finlex AKN 3.0 quirks verified and handled:
     - **Stale XML metadata:** Late-2026 exports occasionally leave `FRBRversionNumber` and `FRBRalias[@name="eli"]` stale relative to the folder/URI version (`fin@YYYYNNNN`), and `dateConsolidated` often reflects the batch export date (`2026-04-17`). Version identity uses the `fin@` folder/`FRBRuri`, and consolidation dates reconcile the ELI URI date vs. `dateConsolidated`.
     - **No standard AKN temporal markup:** `@wId`, `@status`, `@period`, `<lifecycle>`, `<temporalData>`, `<ins>`, and `<del>` do not appear in the consolidated corpus; change history comes from consecutive `fin@*` snapshots, `finlex:originalVersion`, and unordered `<finlex:amendedBy>` entries.
     - **Sibling duplicate provisions (`multipleVersions`):** Acts such as `1734/4-000` embed multiple temporal/conditional variants of the same canonical `eId` in one snapshot (often separated by `<hcontainer name="noteAuthorial">`). Colliding siblings are disambiguated (`__v{origVer}` / `__dup{k}` + `variantOf`) instead of overwriting nodes.
     - **Edge cases:** `<part>` above `<chapter>`, `<intro>`/`<wrapUp>`, `statuteTextWrapper`, `contentAbsent` (empty repealed acts), missing `eId` on `<paragraph>`, repealed `<section>` stubs missing `<num>`, `<foreign><finlex:latex>`, embedded `<table>`s, `attachments`, `entryIntoForce_*` anchors, `conclusions`, and partial `media/` folders on intermediate snapshots.

2. **TypeScript Data Contracts**
   - [data_format/schema.ts](./data_format/schema.ts) defines `ActBundle`, `ActVersionMeta`, `ProvisionTimeline`, `ProvisionRevision`, `ContentBlock`, and `CatalogEntry`.

3. **Offline ETL Pipeline ([etl/](./etl/))**
   - Built with Python + `uv` + `lxml` (no Node required):
     - [etl/finlex_etl/models.py](./etl/finlex_etl/models.py) — normalized AST dataclasses.
     - [etl/finlex_etl/parser.py](./etl/finlex_etl/parser.py) — AKN 3.0 parser, canonical `eId` stripping (`v\d{8}(?=__|$)`), sibling variant disambiguation, `<finlex:amendedBy>` joining, and block/ref extraction.
     - [etl/finlex_etl/diff_engine.py](./etl/finlex_etl/diff_engine.py) — node alignment (`@wId` → exact `canonicalId` → chapter-scoped trigram/`SequenceMatcher` similarity $\ge 0.72$ for `RENUMBERED`), lossless whitespace-preserving word diffs (`diffFromPrev`), sparse `ProvisionTimeline` builder, and round-trip invariant verifier (`verify_bundle_roundtrip`).
     - [etl/finlex_etl/cli.py](./etl/finlex_etl/cli.py) — `finlex-etl` CLI (`--act`, `--limit`, `--multi-version-only`, `--workers`, `--verify`, `--copy-media`).
   - Verified with [etl/tests/test_etl.py](./etl/tests/test_etl.py) (`9/9` passing, including real-corpus round-trip checks on `2018/729`, `1734/1-000`, `2022/824`, `2017/79`, and `1734/4-000`).

4. **Compiled Corpus Output (`dist/`, ~1.3 GB total — not intended for git)**
   - `56,590` acts (`1,952` multi-version acts), `66,582` versions, `846,280` canonical nodes, `363,125` amendment operations.
   - `dist/acts/{year}_{number}.json.gz` (**297 MB** total) — compressed `ActBundle` files.
   - `dist/catalog.json.gz` (**3.8 MB**) — full act index for client-side search / `Cmd+K`.
   - `dist/catalog.sqlite` (**20 MB**) — SQLite database with `acts` and `acts_fts` (FTS5).
   - `dist/media/{year}_{number}/` (**962 MB**) — deduplicated images and `corrigenda/` PDFs.

---

### ✅ Completed: Phase 2 (MVP SPA) & Phase 3 (Spatial Canvas) (`web/`)

Built with **React 19 + TypeScript + Vite 8 + Tailwind CSS v4 + Zustand + `@tanstack/react-virtual` + `diff` + KaTeX + Lucide**. Verified via `tsc -b && vite build` and live browser testing against the 20-act environmental corpus subset (`2014/527` *Ympäristönsuojelulaki* 55 versions, `1994/1415` *Merensuojelulaki*, `2011/646` *Jätelaki*, etc.).

1. **Data Serving & State Layer**
   - [web/vite.config.ts](./web/vite.config.ts) — dev/preview middleware serving `/catalog.json.gz`, `/acts/*.json.gz`, and `/media/*` directly from `../dist/` with `Content-Type: application/json; charset=utf-8` + `Content-Encoding: gzip`.
   - [web/src/lib/dataLoader.ts](./web/src/lib/dataLoader.ts) — cached loader with gzip magic-byte auto-detection (`DecompressionStream("gzip")` fallback for static hosts).
   - [web/src/lib/astHelpers.ts](./web/src/lib/astHelpers.ts) & [web/src/lib/diffHelpers.ts](./web/src/lib/diffHelpers.ts) — single-version and arbitrary $V_a \leftrightarrow V_b$ tree flattening, on-demand word diffs (`diff`), character-range text-selection history tracing, and AKN `<ref>` parsing.
   - [web/src/store/useAppStore.ts](./web/src/store/useAppStore.ts) — main app store + isolated transient [`useScrubStore`](./web/src/store/useAppStore.ts) so timeline hover/scrubbing never re-renders the virtualized document tree.

2. **Phase 2 — Core IDE-Style Legal Reader**
   - **Command Palette (`Cmd+K`):** [CommandPalette.tsx](./web/src/components/CommandPalette.tsx) searches `catalog.json.gz` (title, `workId`, `docNumber`, keywords, branch) and switches to in-act section jump (`§` / `#` / `Tab`).
   - **Virtualized Statute Reader:** [StatuteReader.tsx](./web/src/components/StatuteReader.tsx), [ProvisionRow.tsx](./web/src/components/ProvisionRow.tsx), and [RichContent.tsx](./web/src/components/RichContent.tsx) render `treeByVersion[v]` with `data-canonical-id`, legal numbering, `<table>`s, KaTeX `<finlex:latex>`, `media/` images (with fallback), `variantOf` / `noteAuthorial` badges, and toggleable extra trees (*Voimaantulo*, *Liitteet*, *Päätössanat*).
   - **Hover Scoping & Gutter Blame:** [ScopeBreadcrumbBar.tsx](./web/src/components/ScopeBreadcrumbBar.tsx) + 3px churn heatbar + blame badges (`5.12.2024/754 · N`) + pin-to-timeline filtering.
   - **Edge-of-Screen Timeline Rail:** [TimelineRail.tsx](./web/src/components/TimelineRail.tsx) with log-scaled stacked churn bars, transient hover commit preview card, `Click` to snap to $V_t$, `Shift+Click` for $V_a \leftrightarrow V_b$ compare mode (+ *"Vain muutokset"* filter), and node-scoped dimming.
   - **Inline & Text-Selection History Drawer:** [ProvisionHistoryDrawer.tsx](./web/src/components/ProvisionHistoryDrawer.tsx) (Unified / Side-by-Side / Clean tabs, `H` shortcut) + floating phrase-selection history chip when highlighting text inside a provision.
   - **Reference Peek & Metadata:** [ReferencePeekCard.tsx](./web/src/components/ReferencePeekCard.tsx) resolves `#entryIntoForce_*` anchors and cross-statute `/akn/` links live; [ActMetadataModal.tsx](./web/src/components/ActMetadataModal.tsx) displays ELI URI, keywords, pending HE proposals, repeals, and corrigenda.
   - **Theme & Typography:** Light/Dark mode + Serif/Sans reader font toggle in [TopBar.tsx](./web/src/components/TopBar.tsx).

3. **Phase 3 — Spatial Canvas (`web/src/components/canvas/`)**
   - [SpatialCanvas.tsx](./web/src/components/canvas/SpatialCanvas.tsx) & [useCanvasStore.ts](./web/src/store/useCanvasStore.ts) — GPU-accelerated `translate3d(x, y, 0) scale(z)` infinite viewport with `requestAnimationFrame` damped-inertia panning, cursor-centered trackpad pinch/`Ctrl+scroll` zoom, zoom/fit HUD (`F`), topological auto-layout (`Järjestä`), and interactive [CanvasMinimap.tsx](./web/src/components/canvas/CanvasMinimap.tsx).
   - [CanvasCardShell.tsx](./web/src/components/canvas/CanvasCardShell.tsx), [StatuteCardBody.tsx](./web/src/components/canvas/StatuteCardBody.tsx), [DiffCardBody.tsx](./web/src/components/canvas/DiffCardBody.tsx), and [AnchorCardBody.tsx](./web/src/components/canvas/AnchorCardBody.tsx) — draggable/resizable HTML cards preserving native text selection and inner scroll.
   - [BezierEdgeLayer.tsx](./web/src/components/canvas/BezierEdgeLayer.tsx) — world-space SVG cubic-bezier connectors with smart port routing, arrowheads, and readable Finnish midpoint pill labels.
   - **Phase 2 ↔ Phase 3 Integration:** `Lukija | Kangas` switcher in `TopBar`, *"Irrota kankaalle"* tear-off from `ProvisionHistoryDrawer`, and *"Kankaalle"* spawn from `ReferencePeekCard`.

---

### ✅ Static GitHub Pages Branch (`feat/gh-pages-static`) — Top 50 Laws + Browser IndexedDB Cache

This branch builds on `feat/finlex-api-only` to run as a **100% pure static frontend on GitHub Pages** with **zero backend servers**, using the user's browser as the persistent cache and Finlex Open Data directly for heavy media/PDFs:

- **Top-50 Static Corpus Builder ([etl/finlex_etl/build_static_corpus.py](./etl/finlex_etl/build_static_corpus.py)):**
  - CLI (`finlex-build-static`) compiles 50 major Finnish consolidated statutes (text-only gzipped `ActBundle` JSONs, level 9) into `web/public/data/acts/{slug}.json.gz`, `catalog.json.gz`, and `manifest.json`.
  - GitHub Actions workflow ([.github/workflows/deploy-pages.yml](./.github/workflows/deploy-pages.yml)) caches and refreshes the 50-law dataset weekly, builds `web/dist` with `VITE_BASE_PATH="/<repo>/"`, and deploys to GitHub Pages.
  - **GitHub Pages setup:** In repo **Settings → Pages → Build and deployment → Source**, choose **GitHub Actions**.
- **Browser `IndexedDB` Persistent Cache ([web/src/lib/idbCache.ts](./web/src/lib/idbCache.ts), [web/src/lib/dataLoader.ts](./web/src/lib/dataLoader.ts)):**
  - Auto-decompresses gzipped static `.json.gz` files (`DecompressionStream("gzip")`) and caches them permanently in **`IndexedDB`** (`finlex-static-cache-v1`) with version invalidation against `catalog.json.gz`, offline catalog fallback, cache stats display, and a **"Tyhjennä"** button in [ActMetadataModal.tsx](./web/src/components/ActMetadataModal.tsx).
  - Heavy images (`<img>`) and corrigenda PDFs (`<a>`) resolve **directly** to `https://opendata.finlex.fi/finlex/avoindata/v1/...` (0 B static storage, 0 proxy bandwidth; corrigenda links automatically fall back from `fin@latest` to concrete `fin@YYYYNNNN` / `fin@` versions to avoid Finlex's `404` quirk).
- **Installable PWA Shell:** [manifest.webmanifest](./web/public/manifest.webmanifest) + offline app-shell Service Worker ([sw.js](./web/public/sw.js)) registered in production builds.
- **Completed UI Polish Items:**
  - Click-and-drag range selection on [TimelineRail.tsx](./web/src/components/TimelineRail.tsx) (purely local drag state until `pointerup`, honoring Guardrail #3) alongside `Shift+Click` and atomic `setVersionRange`.
  - Spatial Canvas persistence via debounced `localStorage` (`finlex_canvas_state_v1`) + shareable **`#canvas=...`** URL hash with **"Kopioi linkki"** button in [SpatialCanvas.tsx](./web/src/components/canvas/SpatialCanvas.tsx).
  - Per-card $V_a \leftrightarrow V_b$ version comparison (`Vertaa` toggle, second version selector, *"Vain muutokset"* filter, inline word diffs) inside [StatuteCardBody.tsx](./web/src/components/canvas/StatuteCardBody.tsx).
  - Pure static `Cmd+K` search with `useDeferredValue` and external `Finlex.fi` links for statutes outside the top 50; zero 404 requests in [ReferencePeekCard.tsx](./web/src/components/ReferencePeekCard.tsx).

---

## Development & Verification Commands

### Build the Top-50 Static Corpus (Optional Locally; Automated in GitHub Actions)
```bash
uv run --directory etl finlex-build-static --out ../web/public/data --skip-existing
# Or without host Python:
docker compose --profile build run --rm builder
```

### Run Pure Static Frontend Locally
```bash
# With Docker (zero host Node needed):
docker compose up
# Or directly:
cd web && npm run dev
```

### Automated Tests & GitHub Pages Production Build
```bash
# Python ETL, API & static builder tests
uv run --directory etl pytest -v

# Frontend Vitest unit tests, lint, and subpath production build
cd web && npm test && npm run lint && VITE_BASE_PATH="/finlex-visualizer/" npm run build
```
