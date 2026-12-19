import React from 'react'
import { getChurnLevel, type OutlineEntry } from '../lib/astHelpers'
import { useAppStore } from '../store/useAppStore'

interface OutlineSidebarProps {
  outline: OutlineEntry[]
  hasExtraTrees: {
    entryIntoForce: boolean
    attachments: boolean
    conclusions: boolean
  }
}

const HEAT_COLORS = [
  'var(--heat-0)',
  'var(--heat-1)',
  'var(--heat-2)',
  'var(--heat-3)',
  'var(--heat-4)',
]

export const OutlineSidebar: React.FC<OutlineSidebarProps> = ({ outline, hasExtraTrees }) => {
  const pinnedNodeId = useAppStore((s) => s.pinnedNodeId)
  const requestScrollToNode = useAppStore((s) => s.requestScrollToNode)
  const showExtraTrees = useAppStore((s) => s.showExtraTrees)
  const toggleExtraTree = useAppStore((s) => s.toggleExtraTree)
  const compareVersionId = useAppStore((s) => s.compareVersionId)

  return (
    <aside
      id="outline-sidebar"
      aria-label="Sisällysluettelo"
      className="w-[236px] shrink-0 h-full hidden lg:flex flex-col border-r border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] select-none"
    >
      <div className="px-3.5 py-2.5 border-b border-[var(--border-subtle)] flex items-center justify-between">
        <span className="font-mono-code text-[10px] font-semibold uppercase tracking-[0.1em] text-[var(--ink-muted)]">
          Sisällys
        </span>
        <span className="font-mono-code text-[10px] text-[var(--ink-faint)]">
          {outline.length}
        </span>
      </div>

      <nav className="flex-1 overflow-y-auto overflow-x-hidden py-1.5 px-2 space-y-0.5">
        {outline.map((entry) => {
          const isPinned = pinnedNodeId === entry.canonicalId
          const heat = HEAT_COLORS[getChurnLevel(entry.churnScore)]
          const isExtraDivider = entry.sectionGroup !== 'main'

          return (
            <button
              key={entry.canonicalId}
              type="button"
              onClick={() => requestScrollToNode(entry.canonicalId)}
              className={`w-full flex items-start gap-2 px-2 py-1.5 rounded text-left transition-colors cursor-pointer ${
                isPinned
                  ? 'bg-[var(--accent-soft)] text-[var(--accent-ink)]'
                  : 'text-[var(--ink-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--ink-primary)]'
              } ${isExtraDivider ? 'mt-2 pt-2 border-t border-[var(--border-subtle)]' : ''}`}
            >
              <span
                className="w-1.5 h-1.5 rounded-full mt-1.5 shrink-0"
                style={{ backgroundColor: isExtraDivider ? 'var(--border-strong)' : heat }}
              />
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline gap-1.5 min-w-0">
                  <span
                    className={`font-mono-code text-[11px] truncate ${
                      entry.nodeType === 'part'
                        ? 'font-bold uppercase text-[var(--accent-ink)]'
                        : 'font-semibold text-[var(--ink-primary)]'
                    }`}
                  >
                    {entry.label}
                  </span>
                </div>
                {entry.heading && entry.heading !== entry.label && (
                  <div className="text-[11.5px] leading-snug text-[var(--ink-muted)] truncate">
                    {entry.heading}
                  </div>
                )}
              </div>
            </button>
          )
        })}
      </nav>

      {/* Extra Trees Toggles */}
      {!compareVersionId &&
        (hasExtraTrees.entryIntoForce ||
          hasExtraTrees.attachments ||
          hasExtraTrees.conclusions) && (
          <div className="p-2.5 border-t border-[var(--border-subtle)] space-y-1">
            <div className="font-mono-code text-[10px] uppercase tracking-wider text-[var(--ink-faint)] px-1 mb-1">
              Lisäosat
            </div>
            {hasExtraTrees.entryIntoForce && (
              <label className="flex items-center gap-2 px-1 py-0.5 text-xs text-[var(--ink-secondary)] cursor-pointer hover:text-[var(--ink-primary)]">
                <input
                  type="checkbox"
                  checked={showExtraTrees.entryIntoForce}
                  onChange={() => toggleExtraTree('entryIntoForce')}
                  className="accent-[var(--accent)]"
                />
                <span>Voimaantulo</span>
              </label>
            )}
            {hasExtraTrees.attachments && (
              <label className="flex items-center gap-2 px-1 py-0.5 text-xs text-[var(--ink-secondary)] cursor-pointer hover:text-[var(--ink-primary)]">
                <input
                  type="checkbox"
                  checked={showExtraTrees.attachments}
                  onChange={() => toggleExtraTree('attachments')}
                  className="accent-[var(--accent)]"
                />
                <span>Liitteet</span>
              </label>
            )}
            {hasExtraTrees.conclusions && (
              <label className="flex items-center gap-2 px-1 py-0.5 text-xs text-[var(--ink-secondary)] cursor-pointer hover:text-[var(--ink-primary)]">
                <input
                  type="checkbox"
                  checked={showExtraTrees.conclusions}
                  onChange={() => toggleExtraTree('conclusions')}
                  className="accent-[var(--accent)]"
                />
                <span>Päätössanat</span>
              </label>
            )}
          </div>
        )}
    </aside>
  )
}
