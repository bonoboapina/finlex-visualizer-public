import { AlertCircle, Loader2 } from 'lucide-react'
import React, { Suspense, useEffect, useMemo } from 'react'
import { ActMetadataModal } from './components/ActMetadataModal'
import { CommandPalette } from './components/CommandPalette'
import { OutlineSidebar } from './components/OutlineSidebar'
import { ReferencePeekCard } from './components/ReferencePeekCard'
import { ScopeBreadcrumbBar } from './components/ScopeBreadcrumbBar'
import { StatuteReader } from './components/StatuteReader'
import { TimelineRail } from './components/TimelineRail'
import { TopBar } from './components/TopBar'
import { flattenCompareVersions, flattenSingleVersion } from './lib/astHelpers'
import { useAppStore, useScrubStore } from './store/useAppStore'
import { hasCanvasUrlHash, hydrateCanvasPersistence } from './store/useCanvasStore'

const SpatialCanvas = React.lazy(() =>
  import('./components/canvas/SpatialCanvas').then((m) => ({ default: m.SpatialCanvas })),
)

export function App() {
  const initApp = useAppStore((s) => s.initApp)
  const catalogLoading = useAppStore((s) => s.catalogLoading)
  const catalogError = useAppStore((s) => s.catalogError)
  const bundle = useAppStore((s) => s.bundle)
  const bundleLoading = useAppStore((s) => s.bundleLoading)
  const bundleError = useAppStore((s) => s.bundleError)
  const activeVersionId = useAppStore((s) => s.activeVersionId)
  const compareVersionId = useAppStore((s) => s.compareVersionId)
  const compareChangedOnly = useAppStore((s) => s.compareChangedOnly)
  const tocOpen = useAppStore((s) => s.tocOpen)
  const showInlineDiffInVersion = useAppStore((s) => s.showInlineDiffInVersion)
  const showExtraTrees = useAppStore((s) => s.showExtraTrees)
  const theme = useAppStore((s) => s.theme)
  const viewMode = useAppStore((s) => s.viewMode)

  useEffect(() => {
    if (hasCanvasUrlHash() && hydrateCanvasPersistence()) {
      useAppStore.getState().setViewMode('canvas')
    }
    void initApp()
  }, [initApp])

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme)
  }, [theme])

  // Global IDE keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      const inInput =
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.isContentEditable

      // Cmd+K / Ctrl+K -> Command Palette
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        const curr = useAppStore.getState().commandPaletteOpen
        useAppStore.getState().setCommandPaletteOpen(!curr)
        return
      }

      if (inInput) return

      // H -> Toggle inline history drawer for hovered or pinned provision (Reader mode)
      if (e.key.toLowerCase() === 'h' && !e.metaKey && !e.ctrlKey && !e.altKey) {
        if (useAppStore.getState().viewMode === 'reader') {
          const pinned = useAppStore.getState().pinnedNodeId
          const hovered = useScrubStore.getState().hoveredNodeId
          const targetId = pinned ?? hovered
          if (targetId) {
            e.preventDefault()
            useAppStore.getState().toggleHistoryDrawer(targetId)
          }
        }
        return
      }

      // Alt+ArrowLeft / Alt+ArrowRight -> Step versions chronologically
      if (e.altKey && e.key === 'ArrowLeft') {
        e.preventDefault()
        useAppStore.getState().stepVersion(-1)
        return
      }
      if (e.altKey && e.key === 'ArrowRight') {
        e.preventDefault()
        useAppStore.getState().stepVersion(1)
        return
      }

      // Escape -> Close peek / metadata / unpin
      if (e.key === 'Escape') {
        const state = useAppStore.getState()
        if (state.refPeek) {
          state.setRefPeek(null)
        } else if (state.metadataOpen) {
          state.setMetadataOpen(false)
        } else if (state.pinnedNodeId) {
          state.setPinnedNode(null)
        }
      }
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  // Flatten AST for either single-version or V_a <-> V_b compare mode
  const flattened = useMemo(() => {
    if (!bundle || !activeVersionId) {
      return { rows: [], outline: [], compareSummary: null }
    }
    if (compareVersionId) {
      const cmp = flattenCompareVersions(
        bundle,
        compareVersionId,
        activeVersionId,
        compareChangedOnly,
      )
      return {
        rows: cmp.rows,
        outline: cmp.outline,
        compareSummary: cmp.summary,
      }
    }
    const single = flattenSingleVersion(bundle, activeVersionId, {
      showInlineDiffInVersion,
      showExtraTrees,
    })
    return {
      rows: single.rows,
      outline: single.outline,
      compareSummary: null,
    }
  }, [
    bundle,
    activeVersionId,
    compareVersionId,
    compareChangedOnly,
    showInlineDiffInVersion,
    showExtraTrees,
  ])

  const rowMap = useMemo(() => {
    const map = new Map(flattened.rows.map((r) => [r.canonicalId, r]))
    return map
  }, [flattened.rows])

  const hasExtraTrees = useMemo(() => {
    if (!bundle || !activeVersionId) {
      return { entryIntoForce: false, attachments: false, conclusions: false }
    }
    const et = bundle.extraTreesByVersion?.[activeVersionId]
    return {
      entryIntoForce: Boolean(et?.entryIntoForce && et.entryIntoForce.length > 0),
      attachments: Boolean(et?.attachments && et.attachments.length > 0),
      conclusions: Boolean(et?.conclusions && et.conclusions.length > 0),
    }
  }, [bundle, activeVersionId])

  const error = catalogError ?? bundleError
  const loading = catalogLoading || bundleLoading

  return (
    <div className="h-screen w-screen flex flex-col overflow-hidden bg-[var(--bg-canvas)] text-[var(--ink-primary)]">
      <TopBar compareSummary={flattened.compareSummary} />

      {bundle && activeVersionId && viewMode === 'reader' && (
        <ScopeBreadcrumbBar rowMap={rowMap} />
      )}

      <main className="flex-1 min-h-0 flex overflow-hidden">
        {error ? (
          <div className="flex-1 flex items-center justify-center p-6">
            <div className="max-w-md w-full rounded-lg border border-[var(--diff-del-bar)]/40 bg-[var(--diff-del-bg-soft)] p-5">
              <div className="flex items-center gap-2 text-[var(--diff-del-ink)] font-semibold text-sm mb-1.5">
                <AlertCircle className="w-4 h-4" />
                <span>Tietojen lataus epäonnistui</span>
              </div>
              <p className="text-xs text-[var(--ink-secondary)] font-mono-code m-0">{error}</p>
            </div>
          </div>
        ) : loading && !bundle ? (
          <div className="flex-1 flex flex-col items-center justify-center gap-3 text-[var(--ink-muted)]">
            <Loader2 className="w-6 h-6 animate-spin text-[var(--accent)]" />
            <span className="text-sm">Haetaan säädöstä Finlexin avoimen datan rajapinnasta…</span>
          </div>
        ) : bundle && activeVersionId ? (
          viewMode === 'canvas' ? (
            <Suspense
              fallback={
                <div className="flex-1 flex items-center justify-center gap-2 text-sm text-[var(--ink-muted)]">
                  <Loader2 className="w-5 h-5 animate-spin text-[var(--accent)]" />
                  <span>Ladataan avaruuskangasta…</span>
                </div>
              }
            >
              <SpatialCanvas />
            </Suspense>
          ) : (
            <>
              {tocOpen && (
                <OutlineSidebar outline={flattened.outline} hasExtraTrees={hasExtraTrees} />
              )}

              <div className="relative flex-1 min-w-0 h-full flex">
                {bundleLoading && (
                  <div className="absolute inset-0 z-20 flex items-center justify-center bg-[var(--bg-surface)]/70 backdrop-blur-[1px]">
                    <Loader2 className="w-5 h-5 animate-spin text-[var(--accent)]" />
                  </div>
                )}
                <StatuteReader
                  bundle={bundle}
                  activeVersionId={activeVersionId}
                  rows={flattened.rows}
                  rowMap={rowMap}
                />
              </div>

              <TimelineRail bundle={bundle} />
            </>
          )
        ) : null}
      </main>

      <CommandPalette rows={flattened.rows} />
      <ReferencePeekCard />
      <ActMetadataModal />
    </div>
  )
}

export default App
