import { ChevronRight, History, Pin, PinOff } from 'lucide-react'
import React from 'react'
import type { RenderRow } from '../lib/astHelpers'
import { useAppStore, useScrubStore } from '../store/useAppStore'

interface ScopeBreadcrumbBarProps {
  rowMap: Map<string, RenderRow>
}

export const ScopeBreadcrumbBar: React.FC<ScopeBreadcrumbBarProps> = ({ rowMap }) => {
  const pinnedNodeId = useAppStore((s) => s.pinnedNodeId)
  const setPinnedNode = useAppStore((s) => s.setPinnedNode)
  const toggleHistoryDrawer = useAppStore((s) => s.toggleHistoryDrawer)
  const requestScrollToNode = useAppStore((s) => s.requestScrollToNode)

  const hoveredNodeId = useScrubStore((s) => s.hoveredNodeId)
  const hoveredChain = useScrubStore((s) => s.hoveredAncestorChain)

  const activeNodeId = pinnedNodeId ?? hoveredNodeId
  const activeChain = React.useMemo(() => {
    if (pinnedNodeId) {
      return rowMap.get(pinnedNodeId)?.ancestorChain ?? [pinnedNodeId]
    }
    return hoveredChain
  }, [pinnedNodeId, hoveredChain, rowMap])

  const activeRow = activeNodeId ? rowMap.get(activeNodeId) : undefined

  return (
    <div
      id="scope-breadcrumb-bar"
      className="h-8 shrink-0 flex items-center justify-between gap-3 px-4 border-b border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] text-xs select-none"
    >
      <div className="flex items-center gap-1 min-w-0 overflow-x-auto">
        {activeChain.length === 0 ? (
          <span className="text-[var(--ink-faint)] font-mono-code text-[11px]">
            Vie osoitin pykälän päälle tarkastellaksesi rakennetta · Valitse tekstiä suodattaaksesi historiaa
          </span>
        ) : (
          <>
            {pinnedNodeId && (
              <span className="inline-flex items-center gap-1 font-mono-code text-[10px] font-semibold uppercase tracking-wide px-1.5 py-0.5 mr-1 rounded bg-[var(--accent-soft)] text-[var(--accent-ink)] shrink-0">
                <Pin className="w-2.5 h-2.5" />
                Kiinnitetty
              </span>
            )}
            {activeChain.map((cid, idx) => {
              const r = rowMap.get(cid)
              const label = r?.shortLabel ?? cid
              const isLast = idx === activeChain.length - 1
              const isPinnedThis = pinnedNodeId === cid
              return (
                <React.Fragment key={cid}>
                  {idx > 0 && (
                    <ChevronRight className="w-3 h-3 text-[var(--ink-faint)] shrink-0" />
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setPinnedNode(cid)
                      requestScrollToNode(cid)
                    }}
                    className={`px-1.5 py-0.5 rounded font-mono-code text-[11px] truncate max-w-[180px] transition-colors cursor-pointer ${
                      isPinnedThis
                        ? 'bg-[var(--accent)] text-white font-medium'
                        : isLast
                          ? 'text-[var(--ink-primary)] font-medium hover:bg-[var(--bg-hover)]'
                          : 'text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-hover)]'
                    }`}
                    title={`Kiinnitä aikajanaan: ${cid}`}
                  >
                    {label}
                  </button>
                </React.Fragment>
              )
            })}
          </>
        )}
      </div>

      {activeNodeId && activeRow && (
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => toggleHistoryDrawer(activeNodeId)}
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-hover)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] cursor-pointer"
            title="Avaa/sulje muutoshistoria (H)"
          >
            <History className="w-3 h-3" />
            <span>Historia</span>
            <kbd className="kbd-key ml-0.5">H</kbd>
          </button>

          {pinnedNodeId ? (
            <button
              type="button"
              onClick={() => setPinnedNode(null)}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium text-[var(--accent-ink)] bg-[var(--accent-soft)] hover:opacity-90 cursor-pointer"
              title="Poista aikajanasuodatus (Esc)"
            >
              <PinOff className="w-3 h-3" />
              <span>Poista kiinnitys</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setPinnedNode(activeNodeId)}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
              title="Suodata oikean reunan aikajana tälle säännökselle"
            >
              <Pin className="w-3 h-3" />
              <span>Suodata aikajana</span>
            </button>
          )}
        </div>
      )}
    </div>
  )
}
