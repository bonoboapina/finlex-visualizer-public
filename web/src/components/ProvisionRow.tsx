import { GitCommitHorizontal, Pin } from 'lucide-react'
import React, { memo } from 'react'
import { getChurnLevel, type RenderRow } from '../lib/astHelpers'
import { useAppStore, useScrubStore } from '../store/useAppStore'
import type { ActBundle } from '../types/schema'
import { ProvisionHistoryDrawer } from './ProvisionHistoryDrawer'
import { RichContent } from './RichContent'

interface ProvisionRowProps {
  row: RenderRow
  bundle: ActBundle
  activeVersionId: string
  showBlameGutter: boolean
  fontStyle: 'serif' | 'sans'
  isPinnedExact: boolean
  isInPinnedScope: boolean
}

const HEAT_COLORS = [
  'var(--heat-0)',
  'var(--heat-1)',
  'var(--heat-2)',
  'var(--heat-3)',
  'var(--heat-4)',
]

export const ProvisionRow: React.FC<ProvisionRowProps> = memo(
  ({
    row,
    bundle,
    activeVersionId,
    showBlameGutter,
    fontStyle,
    isPinnedExact,
    isInPinnedScope,
  }) => {
    const drawerState = useAppStore((s) => s.expandedHistory[row.canonicalId])
    const toggleHistoryDrawer = useAppStore((s) => s.toggleHistoryDrawer)
    const setPinnedNode = useAppStore((s) => s.setPinnedNode)

    if (row.kind === 'divider') {
      return (
        <div className="pt-8 pb-3 px-4 md:px-6 border-t border-[var(--border-strong)] mt-6">
          <div className="text-[11px] font-mono-code font-semibold uppercase tracking-[0.12em] text-[var(--ink-muted)]">
            {row.dividerLabel}
          </div>
        </div>
      )
    }

    const rev = row.revision
    const tl = row.timeline
    if (!rev || !tl) return null

    const churnLevel = getChurnLevel(row.editCount)
    const heatColor = HEAT_COLORS[churnLevel]
    const hasHistory = row.revisionCount > 1

    const handleMouseEnter = () => {
      // Transient store update ONLY: updates breadcrumb bar without re-rendering other rows
      useScrubStore.getState().setHoveredNode(row.canonicalId, row.ancestorChain)
    }

    // Structural typography & indentation by legal hierarchy level
    const indentPx = (() => {
      switch (row.nodeType) {
        case 'part':
        case 'chapter':
        case 'crossHeading':
        case 'section':
        case 'entryIntoForce':
        case 'attachment':
        case 'conclusions':
          return 0
        case 'subsection':
        case 'intro':
        case 'wrapUp':
        case 'noteAuthorial':
          return 12
        case 'paragraph':
          return 30
        case 'subparagraph':
          return 50
        default:
          return Math.min(row.depth * 14, 56)
      }
    })()

    const verticalPadding = (() => {
      switch (row.nodeType) {
        case 'part':
          return 'pt-8 pb-3'
        case 'chapter':
          return 'pt-7 pb-2.5'
        case 'crossHeading':
          return 'pt-5 pb-1.5'
        case 'section':
          return 'pt-4 pb-1.5'
        case 'entryIntoForce':
          return 'pt-4 pb-2'
        default:
          return 'py-1.5'
      }
    })()

    const diffStatusAttr =
      row.diffStatus && row.diffStatus !== 'UNCHANGED' ? row.diffStatus : undefined

    const isRepealed = row.diffStatus === 'REPEALED'

    return (
      <article
        data-canonical-id={row.canonicalId}
        data-node-type={row.nodeType}
        data-in-scope={isInPinnedScope ? 'true' : undefined}
        data-exact-scope={isPinnedExact ? 'true' : undefined}
        data-diff-status={diffStatusAttr}
        onMouseEnter={handleMouseEnter}
        className={`provision-row group flex items-stretch border-b border-transparent ${verticalPadding}`}
      >
        {/* Left Blame & Churn Gutter */}
        {showBlameGutter && (
          <div className="w-[152px] md:w-[172px] shrink-0 flex items-start gap-2 pl-3 pr-2.5 select-none border-r border-[var(--border-subtle)]/70">
            {/* 3px Vertical Churn Heatbar */}
            <div
              className="w-[3px] self-stretch rounded-full shrink-0 mt-0.5"
              style={{ backgroundColor: heatColor }}
              title={`${row.editCount} muutosta (${row.revisionCount} tallennettua versiota)`}
            />

            {/* Blame & Revision Count Pill */}
            <div className="flex-1 min-w-0 flex items-center justify-between gap-1 pt-0.5">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation()
                  toggleHistoryDrawer(row.canonicalId)
                }}
                className={`min-w-0 flex items-center gap-1 text-left font-mono-code text-[11px] leading-tight rounded px-1 py-0.5 -ml-1 transition-colors cursor-pointer ${
                  drawerState
                    ? 'bg-[var(--accent-soft)] text-[var(--accent-ink)] font-medium'
                    : row.changedInActiveVersion
                      ? 'text-[var(--accent-ink)] hover:bg-[var(--accent-soft)] font-medium'
                      : 'text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-hover)]'
                }`}
                title={`Näytä muutoshistoria (${row.canonicalId})`}
              >
                <span className="truncate">
                  {row.effectiveBlameLabel ?? '—'}
                </span>
                {hasHistory && (
                  <span
                    className="shrink-0 inline-flex items-center gap-0.5 text-[10px] px-1 rounded bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] text-[var(--ink-secondary)]"
                    title={`${row.editCount} muutosta`}
                  >
                    <GitCommitHorizontal className="w-2.5 h-2.5" />
                    {row.editCount}
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation()
                  setPinnedNode(row.canonicalId)
                }}
                className={`p-0.5 rounded transition-opacity cursor-pointer shrink-0 ${
                  isPinnedExact
                    ? 'opacity-100 text-[var(--accent)] bg-[var(--accent-soft)]'
                    : 'opacity-0 group-hover:opacity-100 text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-hover)]'
                }`}
                title={
                  isPinnedExact
                    ? 'Poista aikajanasuodatus'
                    : 'Kiinnitä aikajanaan (suodata versiot)'
                }
              >
                <Pin className="w-3 h-3" />
              </button>
            </div>
          </div>
        )}

        {/* Right Legal Content Column */}
        <div
          className={`flex-1 min-w-0 px-4 md:px-7 ${
            fontStyle === 'serif' ? 'font-statute-serif' : 'font-statute-sans'
          }`}
          style={{ paddingLeft: `calc(1.25rem + ${indentPx}px)` }}
        >
          {/* Diff status & Variant / Authorial badges */}
          {(diffStatusAttr || tl.variantOf || row.nodeType === 'noteAuthorial') && (
            <div className="flex flex-wrap items-center gap-1.5 mb-1 font-sans">
              {diffStatusAttr && (
                <span
                  className="font-mono-code text-[10px] font-semibold uppercase tracking-wide px-1.5 py-0.5 rounded"
                  style={{
                    backgroundColor:
                      diffStatusAttr === 'ADDED'
                        ? 'var(--diff-ins-bg)'
                        : diffStatusAttr === 'REPEALED'
                          ? 'var(--diff-del-bg)'
                          : diffStatusAttr === 'RENUMBERED'
                            ? 'var(--diff-ren-bg)'
                            : 'var(--diff-mod-bg)',
                    color:
                      diffStatusAttr === 'ADDED'
                        ? 'var(--diff-ins-ink)'
                        : diffStatusAttr === 'REPEALED'
                          ? 'var(--diff-del-ink)'
                          : diffStatusAttr === 'RENUMBERED'
                            ? 'var(--diff-ren-ink)'
                            : 'var(--diff-mod-ink)',
                  }}
                >
                  {diffStatusAttr === 'ADDED'
                    ? '+ Lisätty'
                    : diffStatusAttr === 'REPEALED'
                      ? '− Kumottu'
                      : diffStatusAttr === 'RENUMBERED'
                        ? `⇄ Siirretty${rev.movedFromId ? ` (${rev.movedFromId})` : ''}`
                        : '~ Muutettu'}
                </span>
              )}
              {tl.variantOf && (
                <span
                  className="font-mono-code text-[10px] px-1.5 py-0.5 rounded bg-[var(--diff-mod-bg)] text-[var(--diff-mod-ink)]"
                  title={`Rinnakkaisversio kohteesta ${tl.variantOf}`}
                >
                  Rinnakkaisversio · {tl.variantOf}
                </span>
              )}
              {row.nodeType === 'noteAuthorial' && (
                <span className="font-mono-code text-[10px] px-1.5 py-0.5 rounded bg-[var(--bg-hover)] text-[var(--ink-muted)]">
                  Toimituksellinen huomautus
                </span>
              )}
            </div>
          )}

          {/* Structural Headings */}
          {row.nodeType === 'part' && (
            <h2 className="text-[19px] font-bold tracking-[-0.015em] text-[var(--ink-primary)] m-0 pb-1.5 border-b border-[var(--border-strong)]">
              {rev.num && (
                <span className="font-mono-code text-[13px] font-semibold uppercase tracking-wider text-[var(--accent-ink)] mr-2.5">
                  {rev.num}
                </span>
              )}
              {rev.heading}
            </h2>
          )}

          {row.nodeType === 'chapter' && (
            <h2 className="text-[17px] font-bold tracking-[-0.01em] text-[var(--ink-primary)] m-0 pb-1 border-b border-[var(--border-subtle)]">
              {rev.num && (
                <span className="font-mono-code text-[13px] font-semibold text-[var(--accent-ink)] mr-2">
                  {rev.num}
                </span>
              )}
              {rev.heading}
            </h2>
          )}

          {row.nodeType === 'crossHeading' && (
            <h3 className="text-[14px] font-semibold uppercase tracking-[0.04em] text-[var(--ink-secondary)] font-sans m-0">
              {rev.heading ?? rev.text}
            </h3>
          )}

          {row.nodeType === 'section' && (
            <h3
              className={`text-[15.5px] font-semibold text-[var(--ink-primary)] m-0 flex items-baseline gap-2 ${
                isRepealed ? 'line-through opacity-75' : ''
              }`}
            >
              {rev.num && (
                <span className="font-mono-code text-[14px] font-semibold text-[var(--ink-primary)] shrink-0">
                  {rev.num}
                </span>
              )}
              {rev.heading && <span>{rev.heading}</span>}
              {!rev.heading && !rev.num && <span>{row.shortLabel}</span>}
            </h3>
          )}

          {row.nodeType === 'entryIntoForce' && (rev.num || rev.heading) && (
            <h4 className="text-[14px] font-semibold font-sans text-[var(--ink-primary)] m-0 mb-1">
              {[rev.num, rev.heading].filter(Boolean).join(' — ')}
            </h4>
          )}

          {row.nodeType === 'attachment' && (rev.num || rev.heading) && (
            <h3 className="text-[15px] font-bold text-[var(--ink-primary)] m-0 mb-1.5">
              {[rev.num, rev.heading].filter(Boolean).join(' ')}
            </h3>
          )}

          {/* Body Content (paragraphs, subsections, tables, latex, images) */}
          {row.nodeType !== 'crossHeading' && (rev.text || (rev.blocks && rev.blocks.length > 0)) && (
            <div
              data-selectable-text={row.canonicalId}
              className={`text-[15px] text-[var(--ink-primary)] ${
                row.nodeType === 'noteAuthorial'
                  ? 'text-[13.5px] italic text-[var(--ink-secondary)] bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] rounded px-3 py-2'
                  : row.nodeType === 'paragraph' || row.nodeType === 'subparagraph'
                    ? 'flex items-baseline gap-2.5'
                    : ''
              }`}
            >
              {(row.nodeType === 'paragraph' || row.nodeType === 'subparagraph') && rev.num && (
                <span className="font-mono-code text-[13px] font-medium text-[var(--ink-secondary)] shrink-0 select-none">
                  {rev.num}
                </span>
              )}
              <div className="flex-1 min-w-0">
                <RichContent
                  workId={bundle.workId}
                  versionFolder={
                    bundle.versions.find((v) => v.versionId === activeVersionId)?.folderName
                  }
                  text={rev.text}
                  blocks={rev.blocks}
                  refs={rev.refs}
                  inlineDiffOps={row.inlineDiffOps}
                  repealedStrike={isRepealed}
                />
              </div>
            </div>
          )}

          {/* Inline Expandable VS Code Peek History Drawer */}
          {drawerState && (
            <ProvisionHistoryDrawer
              bundle={bundle}
              timeline={tl}
              activeVersionId={activeVersionId}
              drawerState={drawerState}
            />
          )}
        </div>
      </article>
    )
  },
)

ProvisionRow.displayName = 'ProvisionRow'
