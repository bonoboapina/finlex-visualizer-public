# Design Doc: Finlex Akoma Ntoso Legal Diff & Timeline Visualizer

## 1. Objective & Workspace

Build a local-first SPA that visualizes Finnish consolidated legislation (*Ajantasaistettu lainsäädäntö*) using IDE/Git diff paradigms (GitLens inline blame, churn gutters, semantic diffs, edge-of-screen commit timeline, and a smooth pan/zoom spatial canvas).

Existing workspace layout (`finlex-visualizer/`):
* `raw_data/statute-consolidated/{year}/...` — unzipped Finlex AKN XML corpus (spanning `1734` onward) plus relative `media/` assets.
* `etl/` — offline ingestion, AST normalizer, and diff/blame compiler.
* `data_format/` — shared schemas / sample profiles.
* `web/` (to create) — React/TypeScript SPA[cite: 2].

---

## 2. Finlex Akoma Ntoso 3.0 Profile (Observed Ground Truth)

Derived from real consolidated XML (`729/2018` *Tieliikennelaki*):

* **Namespaces:** Default AKN 3.0 (`[http://docs.oasis-open.org/legaldocml/ns/akn/3.0](http://docs.oasis-open.org/legaldocml/ns/akn/3.0)`), `finlex` (`[http://data.finlex.fi/schema/finlex](http://data.finlex.fi/schema/finlex)`), `mylly` (`[http://mylly.edita.fi/schema/mylly](http://mylly.edita.fi/schema/mylly)`).
* **Root:** `<act contains="multipleVersions" name="main">`.
* **Identity (`<meta><identification>`):**
  * `FRBRWork/FRBRuri`: statute ID (e.g., `/akn/fi/act/statute-consolidated/2018/729`).
  * `FRBRExpression/FRBRversionNumber`: amending statute version key `YYYYNNNN` (e.g., `20230556` for `556/2023`), `FRBRdate[@name="dateConsolidated"]`, `FRBRlanguage` (`fin` / `swe`).
  * `FRBRalias[@name="eli"]`: canonical ELI URI.
* **Change Metadata (`<meta><proprietary>`):** Standard AKN `<lifecycle>`, `<temporalData>`, `<passiveModifications>`, and inline `<ins>`/`<del>` are **not** populated in Finlex consolidated files; instead Finlex uses proprietary tags:
  * `<finlex:amendedBy>` → ordered list of `<finlex:statuteReference>` with `<finlex:ref>`, `<finlex:inForce><finlex:dateEntryIntoForce date="YYYY-MM-DD">`, and `<finlex:noteEditorial>` (e.g., `muutt. 114 §:ää ja liitettä`).
  * `<finlex:isInForce value="true|false"/>`, `<finlex:inForce>`, `<finlex:repeals>`, `<finlex:issuedUnderThisAct>`, `<finlex:pendingGovernmentProposals>` (HE links), `<finlex:corrigenda>` (PDFs under `media/corrigenda/`).
* **Body Structure (`<body>`):**
  * Wrapped in `<hcontainer name="statuteProvisionsWrapper">`.
  * Hierarchy: `chapter` → optional `crossHeading` → `section` → `subsection` → optional `intro` + `paragraph` → `subparagraph` → `content` (`p`, `table`, `block[@name="image"]/img`, inline `ref`, `i`, `sub`, `sup`).
* **Native Node-Level Blame & Versioned `eId`s (Critical):**
  * Amended nodes carry `finlex:originalVersion="@YYYYNNNN"` and `finlex:originalVersionLabel="D.M.YYYY/NNN"`.
  * **Parser gotcha:** Finlex bakes `vYYYYNNNN` directly into `eId` path segments (e.g., `chp_5__sec_89v20201040__subsec_2v20230333`, `chp_3__sec_39av20200360`).
  * Compute the **canonical node ID** by stripping `v\d{8}(?=__|$)` from every segment (`chp_5__sec_89__subsec_2`).
* **Cross-References & Edge Cases:**
  * External/internal links use `<ref href="/akn/fi/act/statute-consolidated/2021/82#sec_2">` and `#entryIntoForce_YYYYNNNN`.
  * Handle XML quirks defensively: missing `<num>` tags (e.g., `para_8` placing `8<i>)` inside `<p>`), embedded `<table>`, relative `media/` images, and occasional PDF-only or title-only acts[cite: 1].

*(Fallback check during Phase 0: also audit the corpus for any occurrences of standard AKN `@wId`, `@status`, `@period`, `<temporalData>`, or sibling duplicate provisions inside a single `multipleVersions` file.)*

---

## 3. System Architecture & ETL (`etl/`)

Do not parse raw XML in the browser. Compile `raw_data/statute-consolidated/` offline into two tiers:

1. **Corpus Discovery (Phase 0):** Walk `raw_data/statute-consolidated/` to verify exact subfolder structure beneath `{year}/` (how `fin@*` versions and `media/` are nested) and emit `data_format/corpus_profile.json`[cite: 2].
2. **Grouping & Ordering:** Group all Finnish (`fin`) XML snapshots by `FRBRWork` (`{year}/{number}`). Sort versions chronologically by `dateConsolidated` / `FRBRversionNumber` (joining entry-into-force dates and editorial notes from `<finlex:amendedBy>`)[cite: 1].
3. **AST Normalization:** Extract every structural node keyed by **canonical `eId`** (stripped of `v\d{8}`), retaining `rawEId`, `originalVersion`, `originalVersionLabel`, `num`, `heading`, rich text/inline `<ref>`s, tables, and image references[cite: 1].
4. **Semantic Diff & Blame Compiler:** For consecutive snapshots $(V_{t-1}, V_t)$:
   * Align nodes in priority order: `1. @wId (if present) → 2. canonical eId → 3. trigram/Levenshtein similarity (≥ 0.72 within same chapter for renumbered/moved sections)`.
   * Compute word/sentence-level `DiffOp[]` (Myers/Patience diff) on modified leaf nodes.
   * Emit sparse per-node revision histories (`ProvisionTimeline`) so unchanged nodes are stored once.
5. **Output Artifacts:**
   * `dist/catalog.sqlite` (or `catalog.json.gz` + FTS index): act ID, title, ELI URI, `isInForce`, keywords, version count, amendment count.
   * `dist/acts/{year}_{number}.json.gz`: complete `ActBundle` (<50 ms load per act).

---

## 4. Core TypeScript Data Contracts (`data_format/schema.ts`)

```ts
export interface ActBundle {
  workId: string;                              // "2018/729"
  eliUri: string;
  title: string;
  isInForce: boolean;
  metadata: {
    entryIntoForce?: string;
    repeals: string[];
    pendingProposals: { label: string; href: string }[];
    corrigenda: { date: string; ref: string; href: string }[];
  };
  versions: ActVersionMeta[];                  // Chronological
  nodes: Record<string, ProvisionTimeline>;    // Keyed by canonical eId
  treeByVersion: Record<string, string[]>;     // Ordered root canonical eIds
}

export interface ActVersionMeta {
  versionId: string;                           // "20230556" (from FRBRversionNumber)
  dateConsolidated: string;
  dateEntryIntoForce?: string;                 // Joined from finlex:amendedBy
  amendingActLabel?: string;                   // "556/2023"
  editorialNote?: string;                      // "muutt. 114 §:ää ja liitettä"
  stats: { added: number; modified: number; repealed: number };
}

export interface ProvisionTimeline {
  canonicalId: string;                         // "chp_5__sec_89__subsec_2"
  parentId: string | null;
  nodeType: "chapter" | "crossHeading" | "section" | "subsection" | "paragraph" | "subparagraph";
  revisions: ProvisionRevision[];              // Sparse: only appended when changed
}

export interface ProvisionRevision {
  versionId: string;
  rawEId: string;
  changeType: "ADDED" | "MODIFIED" | "REPEALED" | "RENUMBERED";
  blameVersion?: string;                       // finlex:originalVersion
  blameLabel?: string;                         // finlex:originalVersionLabel
  num?: string;
  heading?: string;
  text: string;
  refs: { text: string; href: string }[];
  diffFromPrev?: { op: "eq" | "ins" | "del"; text: string }[];
  childIds: string[];
}
```

---

## 5. Frontend SPA (`web/`)

**Stack:** React 19 + TypeScript + Vite + Tailwind CSS + Zustand + `@tanstack/react-virtual` + `diff` (for on-demand arbitrary $V_a \leftrightarrow V_b$ diffs).

### Rendering: Hybrid Spatial Camera + Virtualized DOM
* Do **not** draw legal text on `<canvas>` (breaks native text selection, subpixel rendering, and `Cmd+F`).
* Wrap virtualized HTML statute columns and floating diff cards inside a GPU-accelerated pan/zoom viewport (`translate3d(x, y, 0) scale(z)` with damped inertia and trackpad pinch-zoom), or host them as custom React `ShapeUtil`s in **`@tldraw/tldraw`** in Phase 3.

### Core IDE Interactions
1. **Edge-of-Screen Timeline Rail:**
   * Vertical commit rail showing every consolidated version; bar width = churn (`added + modified + repealed`).
   * Hover: preview date, amending statute (`333/2023`), and `editorialNote`.
   * Click: snap document to $V_t$. Shift+Click / range drag: enter arbitrary $V_a \leftrightarrow V_b$ diff mode.
   * Node-scoped filter: pinning any `§` or *momentti* dims unrelated ticks and highlights only versions modifying that `canonicalId`.
2. **Hover Scoping & Gutter Blame:**
   * Nested `data-canonical-id` wrappers highlight the innermost hovered provision (`paragraph` → `subsection` → `section` → `chapter`) with a breadcrumb pill to step up scope.
   * Left gutter displays churn heatbar + native blame badge (`3.3.2023/333 · 2 edits`)[cite: 1].
3. **Inline History & Selection Subarea Expansion:**
   * Clicking the gutter badge or pressing `H` opens an inline VS Code Peek-style diff accordion (or spawns a connected spatial card on the canvas) listing every revision for that `canonicalId` (Unified / Side-by-Side / Clean toggles).
   * **Text-selection history:** Highlighting a specific phrase/sentence filters the node's revisions to only those whose diff hunks intersect the selected character range.
4. **Reference Peek:** Hovering `<ref href="/akn/...">` opens a floating preview card of the target statute/section[cite: 1].

---

## 6. Execution Plan & Agent Guardrails

* **Phase 0 (Audit):** Script walks `raw_data/statute-consolidated/`, verifies nested version/language folder layout, tests canonical `eId` stripping across 50+ acts (including `2018/729` and `1889/39-001`), and writes `data_format/corpus_profile.json`[cite: 1, 2].
* **Phase 1 (ETL):** Build CLI (`--input raw_data/statute-consolidated --out dist --act 2018/729` or `--limit N`). Rust (`quick-xml` + `similar` + `rayon`) preferred for full-corpus speed; Python (`lxml`) acceptable for fast iteration. Must pass round-trip invariant test (reconstructed revisions match source XML text).
* **Phase 2 (MVP SPA):** Command palette search (`Cmd+K`), virtualized reader with `data-canonical-id` hover + gutter blame, edge timeline rail (scrub + $V_a \leftrightarrow V_b$ diff), inline node & text-selection history drawer.
* **Phase 3 (Spatial Canvas):** Pan/zoom infinite viewport (custom camera or `tldraw` SDK) with tear-off diff cards and bezier-linked cross-referenced statute cards.

**Hard Guardrails for Code Agent:**
1. Always support `--act 2018/729` single-act execution in ETL for sub-second test loops.
2. Never key AST nodes on raw `eId`—always strip `v\d{8}` segments first[cite: 1].
3. Keep timeline hover/scrub state in transient Zustand refs/selectors so scrubbing never re-renders the virtualized document tree.
4. Preserve legal numbering (`1 luku`, `2 §`, `1)`, `a)`) and inline `<ref>` / `<table>` / `media/` elements cleanly[cite: 1].