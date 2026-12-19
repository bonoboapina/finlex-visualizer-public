import { create } from 'zustand'
import { loadActBundleWithMeta, loadCatalog } from '../lib/dataLoader'
import type { ActBundle, CatalogEntry } from '../types/schema'

export type HistoryViewMode = 'unified' | 'split' | 'clean'

export interface SelectionFilter {
  text: string
  start: number
  end: number
}

export interface ExpandedHistoryState {
  mode: HistoryViewMode
  selectionFilter?: SelectionFilter
}

export interface RefPeekState {
  href: string
  label: string
  anchorRect: {
    top: number
    left: number
    bottom: number
    right: number
  }
}

interface AppState {
  catalog: CatalogEntry[]
  catalogLoading: boolean
  catalogError: string | null

  activeWorkId: string | null
  bundle: ActBundle | null
  bundleLoading: boolean
  /** True while full multi-version diff history is compiling in background after fast fin@latest paint */
  historyLoading: boolean
  bundleError: string | null

  activeVersionId: string | null
  compareVersionId: string | null
  compareChangedOnly: boolean

  /** Pinned provision scope (steps breadcrumb + filters timeline rail) */
  pinnedNodeId: string | null
  /** Open inline provision history drawers keyed by canonicalId */
  expandedHistory: Record<string, ExpandedHistoryState>

  commandPaletteOpen: boolean
  metadataOpen: boolean
  tocOpen: boolean
  showBlameGutter: boolean
  showInlineDiffInVersion: boolean
  showExtraTrees: {
    entryIntoForce: boolean
    attachments: boolean
    conclusions: boolean
  }

  theme: 'light' | 'dark'
  fontStyle: 'serif' | 'sans'
  viewMode: 'reader' | 'canvas'

  refPeek: RefPeekState | null
  /** Scroll target requested by outline / command palette / ref jump */
  scrollTargetCanonicalId: string | null
  scrollRequestSeq: number

  // Actions
  initApp: () => Promise<void>
  mergeCatalogEntries: (entries: CatalogEntry[]) => void
  selectAct: (workId: string, targetCanonicalId?: string) => Promise<void>
  setActiveVersion: (versionId: string) => void
  stepVersion: (delta: -1 | 1) => void
  setCompareVersion: (versionId: string | null) => void
  setVersionRange: (versionAId: string, versionBId: string) => void
  toggleCompareChangedOnly: () => void
  setPinnedNode: (canonicalId: string | null) => void
  toggleHistoryDrawer: (canonicalId: string, selectionFilter?: SelectionFilter) => void
  setHistoryMode: (canonicalId: string, mode: HistoryViewMode) => void
  clearHistorySelectionFilter: (canonicalId: string) => void
  closeHistoryDrawer: (canonicalId: string) => void
  setCommandPaletteOpen: (open: boolean) => void
  setMetadataOpen: (open: boolean) => void
  toggleToc: () => void
  toggleBlameGutter: () => void
  toggleInlineDiffInVersion: () => void
  toggleExtraTree: (key: 'entryIntoForce' | 'attachments' | 'conclusions') => void
  toggleTheme: () => void
  toggleFontStyle: () => void
  setViewMode: (mode: 'reader' | 'canvas') => void
  toggleViewMode: () => void
  setRefPeek: (peek: RefPeekState | null) => void
  requestScrollToNode: (canonicalId: string) => void
}

let activeSelectSeq = 0

function bundleToCatalogEntry(bundle: ActBundle): CatalogEntry {
  const latestVer = bundle.versions[bundle.versions.length - 1]
  return {
    workId: bundle.workId,
    docNumber: bundle.docNumber || bundle.workId,
    title: bundle.title,
    eliUri: bundle.eliUri,
    isInForce: bundle.isInForce,
    dateIssued: bundle.metadata.dateIssued,
    administrativeBranch: bundle.metadata.administrativeBranch,
    typeStatute: bundle.metadata.typeStatute,
    keywords: bundle.metadata.keywords,
    versionCount: bundle.versions.length,
    amendmentCount: Math.max(0, bundle.versions.length - 1),
    latestVersionId: latestVer?.versionId ?? 'latest',
    latestDate: latestVer?.dateEntryIntoForce ?? latestVer?.dateConsolidated,
    nodeCount: Object.keys(bundle.nodes).length,
    bundleFile: `acts/${bundle.workId.replace(/\//g, '_')}.json.gz`,
  }
}

export const useAppStore = create<AppState>((set, get) => ({
  catalog: [],
  catalogLoading: false,
  catalogError: null,

  activeWorkId: null,
  bundle: null,
  bundleLoading: false,
  historyLoading: false,
  bundleError: null,

  activeVersionId: null,
  compareVersionId: null,
  compareChangedOnly: false,

  pinnedNodeId: null,
  expandedHistory: {},

  commandPaletteOpen: false,
  metadataOpen: false,
  tocOpen: true,
  showBlameGutter: true,
  showInlineDiffInVersion: true,
  showExtraTrees: {
    entryIntoForce: true,
    attachments: true,
    conclusions: false,
  },

  theme: 'light',
  fontStyle: 'serif',
  viewMode: 'reader',

  refPeek: null,
  scrollTargetCanonicalId: null,
  scrollRequestSeq: 0,

  mergeCatalogEntries: (incoming) => {
    if (!incoming || incoming.length === 0) return
    set((state) => {
      const byId = new Map(state.catalog.map((c) => [c.workId, c]))
      for (const entry of incoming) {
        const prev = byId.get(entry.workId)
        byId.set(entry.workId, prev ? { ...prev, ...entry } : entry)
      }
      return { catalog: Array.from(byId.values()) }
    })
  },

  initApp: async () => {
    if (get().catalog.length > 0 || get().catalogLoading) return
    set({ catalogLoading: true, catalogError: null })
    try {
      const catalog = await loadCatalog()
      set({ catalog, catalogLoading: false })

      if (!get().activeWorkId) {
        const preferred =
          catalog.find((c) => c.workId === '2018/729') ??
          catalog.find((c) => c.workId === '2014/527') ??
          catalog[0]
        await get().selectAct(preferred ? preferred.workId : '2018/729')
      }
    } catch (err) {
      set({
        catalogLoading: false,
        catalogError: err instanceof Error ? err.message : 'Failed to load catalog',
      })
    }
  },

  selectAct: async (workId, targetCanonicalId) => {
    const seq = ++activeSelectSeq
    set({
      activeWorkId: workId,
      bundleLoading: true,
      historyLoading: false,
      bundleError: null,
      compareVersionId: null,
      pinnedNodeId: null,
      expandedHistory: {},
      refPeek: null,
    })
    try {
      const res = await loadActBundleWithMeta(workId)
      if (seq !== activeSelectSeq) return

      const latestVersionId =
        res.bundle.versions.length > 0
          ? res.bundle.versions[res.bundle.versions.length - 1].versionId
          : null

      set((state) => ({
        bundle: res.bundle,
        bundleLoading: false,
        historyLoading: false,
        activeVersionId: latestVersionId,
        scrollTargetCanonicalId: targetCanonicalId ?? null,
        scrollRequestSeq: targetCanonicalId ? state.scrollRequestSeq + 1 : state.scrollRequestSeq,
      }))
      get().mergeCatalogEntries([bundleToCatalogEntry(res.bundle)])
    } catch (err) {
      if (seq !== activeSelectSeq) return
      set({
        bundleLoading: false,
        historyLoading: false,
        bundleError: err instanceof Error ? err.message : `Failed to load act ${workId}`,
      })
    }
  },

  setActiveVersion: (versionId) =>
    set({
      activeVersionId: versionId,
      compareVersionId: null,
    }),

  stepVersion: (delta) => {
    const { bundle, activeVersionId } = get()
    if (!bundle || !activeVersionId) return
    const idx = bundle.versions.findIndex((v) => v.versionId === activeVersionId)
    if (idx < 0) return
    const nextIdx = Math.max(0, Math.min(bundle.versions.length - 1, idx + delta))
    if (nextIdx !== idx) {
      set({
        activeVersionId: bundle.versions[nextIdx].versionId,
        compareVersionId: null,
      })
    }
  },

  setCompareVersion: (versionId) => {
    const { activeVersionId } = get()
    if (!versionId || versionId === activeVersionId) {
      set({ compareVersionId: null })
      return
    }
    set({ compareVersionId: versionId })
  },

  setVersionRange: (versionAId, versionBId) => {
    if (versionAId === versionBId) {
      set({ activeVersionId: versionAId, compareVersionId: null })
      return
    }
    const { bundle } = get()
    if (!bundle) {
      set({ activeVersionId: versionBId, compareVersionId: versionAId })
      return
    }
    const idxA = bundle.versions.findIndex((v) => v.versionId === versionAId)
    const idxB = bundle.versions.findIndex((v) => v.versionId === versionBId)
    if (idxA >= 0 && idxB >= 0) {
      const older = idxA <= idxB ? versionAId : versionBId
      const newer = idxA <= idxB ? versionBId : versionAId
      set({ activeVersionId: newer, compareVersionId: older })
    } else {
      set({ activeVersionId: versionBId, compareVersionId: versionAId })
    }
  },

  toggleCompareChangedOnly: () =>
    set((s) => ({ compareChangedOnly: !s.compareChangedOnly })),

  setPinnedNode: (canonicalId) =>
    set((s) => ({ pinnedNodeId: s.pinnedNodeId === canonicalId ? null : canonicalId })),

  toggleHistoryDrawer: (canonicalId, selectionFilter) =>
    set((s) => {
      const existing = s.expandedHistory[canonicalId]
      if (existing && !selectionFilter) {
        const next = { ...s.expandedHistory }
        delete next[canonicalId]
        return { expandedHistory: next }
      }
      return {
        expandedHistory: {
          ...s.expandedHistory,
          [canonicalId]: {
            mode: existing?.mode ?? 'unified',
            selectionFilter: selectionFilter ?? existing?.selectionFilter,
          },
        },
      }
    }),

  setHistoryMode: (canonicalId, mode) =>
    set((s) => {
      const existing = s.expandedHistory[canonicalId]
      if (!existing) return s
      return {
        expandedHistory: {
          ...s.expandedHistory,
          [canonicalId]: { ...existing, mode },
        },
      }
    }),

  clearHistorySelectionFilter: (canonicalId) =>
    set((s) => {
      const existing = s.expandedHistory[canonicalId]
      if (!existing) return s
      return {
        expandedHistory: {
          ...s.expandedHistory,
          [canonicalId]: { mode: existing.mode },
        },
      }
    }),

  closeHistoryDrawer: (canonicalId) =>
    set((s) => {
      if (!s.expandedHistory[canonicalId]) return s
      const next = { ...s.expandedHistory }
      delete next[canonicalId]
      return { expandedHistory: next }
    }),

  setCommandPaletteOpen: (open) => set({ commandPaletteOpen: open }),
  setMetadataOpen: (open) => set({ metadataOpen: open }),
  toggleToc: () => set((s) => ({ tocOpen: !s.tocOpen })),
  toggleBlameGutter: () => set((s) => ({ showBlameGutter: !s.showBlameGutter })),
  toggleInlineDiffInVersion: () =>
    set((s) => ({ showInlineDiffInVersion: !s.showInlineDiffInVersion })),
  toggleExtraTree: (key) =>
    set((s) => ({
      showExtraTrees: {
        ...s.showExtraTrees,
        [key]: !s.showExtraTrees[key],
      },
    })),
  toggleTheme: () =>
    set((s) => ({ theme: s.theme === 'light' ? 'dark' : 'light' })),
  toggleFontStyle: () =>
    set((s) => ({ fontStyle: s.fontStyle === 'serif' ? 'sans' : 'serif' })),
  setViewMode: (viewMode) => set({ viewMode }),
  toggleViewMode: () =>
    set((s) => ({ viewMode: s.viewMode === 'reader' ? 'canvas' : 'reader' })),
  setRefPeek: (peek) => set({ refPeek: peek }),
  requestScrollToNode: (canonicalId) =>
    set((s) => ({
      scrollTargetCanonicalId: canonicalId,
      scrollRequestSeq: s.scrollRequestSeq + 1,
    })),
}))

/**
 * Guardrail #3: Transient hover/scrub store isolated from the main store.
 * Timeline rail scrubbing updates this store ONLY — StatuteReader and
 * ProvisionRow never subscribe to hoveredVersionId, so scrubbing never
 * re-renders the virtualized legal document tree.
 */
interface TransientScrubState {
  hoveredVersionId: string | null
  hoveredClientY: number
  hoveredNodeId: string | null
  hoveredAncestorChain: string[]
  setHoveredVersion: (versionId: string | null, clientY?: number) => void
  setHoveredNode: (canonicalId: string | null, ancestorChain?: string[]) => void
}

export const useScrubStore = create<TransientScrubState>((set) => ({
  hoveredVersionId: null,
  hoveredClientY: 0,
  hoveredNodeId: null,
  hoveredAncestorChain: [],
  setHoveredVersion: (versionId, clientY = 0) =>
    set({ hoveredVersionId: versionId, hoveredClientY: clientY }),
  setHoveredNode: (canonicalId, ancestorChain = []) =>
    set({ hoveredNodeId: canonicalId, hoveredAncestorChain: ancestorChain }),
}))
