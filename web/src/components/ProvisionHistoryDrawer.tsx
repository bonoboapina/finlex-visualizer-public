import { ArrowRight, Columns2, Eye, FileDiff, FilterX, History, Network, X } from 'lucide-react'
import React, { useMemo } from 'react'
import { computeWordDiff, filterRevisionsBySelection } from '../lib/diffHelpers'
import {
  type ExpandedHistoryState,
  type HistoryViewMode,
  useAppStore,
} from '../store/useAppStore'
import { useCanvasStore } from '../store/useCanvasStore'
import type { ActBundle, ChangeType, DiffOp, ProvisionRevision, ProvisionTimeline } from '../types/schema'

interface ProvisionHistoryDrawerProps {
  bundle: ActBundle
  timeline: ProvisionTimeline
  activeVersionId: string
  drawerState: ExpandedHistoryState
}

const CHANGE_BADGE_STYLES: Record<ChangeType, { label: string; bg: string; ink: string }> = {
  ADDED: { label: 'LISÄTTY', bg: 'var(--diff-ins-bg)', ink: 'var(--diff-ins-ink)' },
  MODIFIED: { label: 'MUUTETTU', bg: 'var(--diff-mod-bg)', ink: 'var(--diff-mod-ink)' },
  REPEALED: { label: 'KUMOTTU', bg: 'var(--diff-del-bg)', ink: 'var(--diff-del-ink)' },
  RENUMBERED: { label: 'SIIRRETTY', bg: 'var(--diff-ren-bg)', ink: 'var(--diff-ren-ink)' },
}

const UnifiedDiffView: React.FC<{ ops: DiffOp[] }> = ({ ops }) => (
  <div className="whitespace-pre-wrap leading-[1.6] text-[13.5px] break-words">
    {ops.map((op, i) => {
      if (op.op === 'ins') {
        return (
          <ins key={i} className="diff-ins">
            {op.text}
          </ins>
        )
      }
      if (op.op === 'del') {
        return (
          <del key={i} className="diff-del">
            {op.text}
          </del>
        )
      }
      return <React.Fragment key={i}>{op.text}</React.Fragment>
    })}
  </div>
)

const SideBySideDiffView: React.FC<{ prevRev?: ProvisionRevision; currRev: ProvisionRevision; ops?: DiffOp[] }> = ({
  prevRev,
  currRev,
  ops,
}) => {
  const diffOps = ops ?? (prevRev ? computeWordDiff(prevRev.text, currRev.text) : undefined)
  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-[13px] leading-[1.6]">
      <div className="rounded border border-[var(--border-subtle)] bg-[var(--diff-del-bg-soft)] p-2.5">
        <div className="text-[11px] font-mono-code uppercase tracking-wide text-[var(--ink-muted)] mb-1">
          Aiempi ({prevRev?.blameLabel ?? prevRev?.versionId ?? '—'})
        </div>
        <div className="whitespace-pre-wrap break-words text-[var(--ink-secondary)]">
          {diffOps
            ? diffOps
                .filter((o) => o.op !== 'ins')
                .map((o, i) =>
                  o.op === 'del' ? (
                    <del key={i} className="diff-del">
                      {o.text}
                    </del>
                  ) : (
                    <React.Fragment key={i}>{o.text}</React.Fragment>
                  ),
                )
            : prevRev?.text || '—'}
        </div>
      </div>
      <div className="rounded border border-[var(--border-subtle)] bg-[var(--diff-ins-bg-soft)] p-2.5">
        <div className="text-[11px] font-mono-code uppercase tracking-wide text-[var(--ink-muted)] mb-1">
          Uusi ({currRev.blameLabel ?? currRev.versionId})
        </div>
        <div className="whitespace-pre-wrap break-words text-[var(--ink-primary)]">
          {diffOps
            ? diffOps
                .filter((o) => o.op !== 'del')
                .map((o, i) =>
                  o.op === 'ins' ? (
                    <ins key={i} className="diff-ins">
                      {o.text}
                    </ins>
                  ) : (
                    <React.Fragment key={i}>{o.text}</React.Fragment>
                  ),
                )
            : currRev.text || '—'}
        </div>
      </div>
    </div>
  )
}

export const ProvisionHistoryDrawer: React.FC<ProvisionHistoryDrawerProps> = ({
  bundle,
  timeline,
  activeVersionId,
  drawerState,
}) => {
  const setHistoryMode = useAppStore((s) => s.setHistoryMode)
  const closeHistoryDrawer = useAppStore((s) => s.closeHistoryDrawer)
  const clearHistorySelectionFilter = useAppStore((s) => s.clearHistorySelectionFilter)
  const setActiveVersion = useAppStore((s) => s.setActiveVersion)
  const setCompareVersion = useAppStore((s) => s.setCompareVersion)
  const setViewMode = useAppStore((s) => s.setViewMode)
  const fontStyle = useAppStore((s) => s.fontStyle)
  const spawnDiffCard = useCanvasStore((s) => s.spawnDiffCard)

  const versionMap = useMemo(
    () => new Map(bundle.versions.map((v, i) => [v.versionId, { meta: v, idx: i }])),
    [bundle.versions],
  )

  const activeVersionIdx = versionMap.get(activeVersionId)?.idx ?? bundle.versions.length - 1

  const activeRevIndex = useMemo(() => {
    let best = timeline.revisions.length - 1
    for (let i = 0; i < timeline.revisions.length; i++) {
      const idx = versionMap.get(timeline.revisions[i].versionId)?.idx ?? 0
      if (idx <= activeVersionIdx) best = i
    }
    return best
  }, [timeline.revisions, versionMap, activeVersionIdx])

  const filteredEntries = useMemo(() => {
    const all = timeline.revisions.map((rev, idx) => ({
      rev,
      idx,
      prevRev: idx > 0 ? timeline.revisions[idx - 1] : undefined,
      touched: true,
      reason: undefined as string | undefined,
    }))

    if (!drawerState.selectionFilter) {
      return all.reverse()
    }

    const matches = filterRevisionsBySelection(
      timeline.revisions,
      activeRevIndex,
      drawerState.selectionFilter.start,
      drawerState.selectionFilter.end,
    )
    return matches
      .filter((m) => m.touched)
      .map((m) => ({
        rev: m.revision,
        idx: m.revisionIndex,
        prevRev: m.revisionIndex > 0 ? timeline.revisions[m.revisionIndex - 1] : undefined,
        touched: m.touched,
        reason: m.reason,
      }))
      .reverse()
  }, [timeline.revisions, drawerState.selectionFilter, activeRevIndex])

  const modeTabs: { id: HistoryViewMode; label: string; icon: React.ReactNode }[] = [
    { id: 'unified', label: 'Unified', icon: <FileDiff className="w-3.5 h-3.5" /> },
    { id: 'split', label: 'Side-by-Side', icon: <Columns2 className="w-3.5 h-3.5" /> },
    { id: 'clean', label: 'Clean', icon: <Eye className="w-3.5 h-3.5" /> },
  ]

  return (
    <div
      className="mt-2.5 mb-2 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface-subtle)] overflow-hidden"
      style={{
        borderLeftWidth: '3px',
        borderLeftColor: 'var(--border-accent)',
        boxShadow: 'var(--shadow-sm)',
      }}
      onClick={(e) => e.stopPropagation()}
    >
      {/* Peek Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]">
        <div className="flex items-center gap-2 min-w-0">
          <History className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" />
          <span className="text-xs font-semibold text-[var(--ink-primary)] truncate">
            Muutoshistoria
          </span>
          <span className="font-mono-code text-[11px] text-[var(--ink-muted)] truncate">
            {timeline.canonicalId}
          </span>
          <span className="text-[11px] font-mono-code px-1.5 py-0.5 rounded bg-[var(--bg-hover)] text-[var(--ink-secondary)]">
            {filteredEntries.length} / {timeline.revisions.length} versiota
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              const latest = timeline.revisions[timeline.revisions.length - 1]
              spawnDiffCard({
                workId: bundle.workId,
                actTitle: bundle.title,
                actDocNumber: bundle.docNumber,
                canonicalId: timeline.canonicalId,
                provisionLabel:
                  [latest?.num, latest?.heading].filter(Boolean).join(' ') || timeline.canonicalId,
                sourceVersionId: activeVersionId,
                mode: drawerState.mode,
                selectionFilter: drawerState.selectionFilter,
              })
              setViewMode('canvas')
            }}
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] text-[var(--accent-ink)] hover:bg-[var(--accent-soft)] cursor-pointer"
            title="Irrota tämä muutoshistoria omaksi kortikseen avaruuskankaalle"
          >
            <Network className="w-3 h-3" />
            <span>Irrota kankaalle</span>
          </button>

          <div className="inline-flex rounded border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] p-0.5">
            {modeTabs.map((t) => {
              const active = drawerState.mode === t.id
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setHistoryMode(timeline.canonicalId, t.id)}
                  className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium rounded transition-colors cursor-pointer ${
                    active
                      ? 'bg-[var(--bg-surface)] text-[var(--ink-primary)] shadow-xs'
                      : 'text-[var(--ink-muted)] hover:text-[var(--ink-primary)]'
                  }`}
                >
                  {t.icon}
                  <span>{t.label}</span>
                </button>
              )
            })}
          </div>
          <button
            type="button"
            onClick={() => closeHistoryDrawer(timeline.canonicalId)}
            className="p-1 rounded text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
            title="Sulje muutoshistoria"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Text-Selection Filter Banner */}
      {drawerState.selectionFilter && (
        <div className="flex items-center justify-between gap-2 px-3 py-1.5 bg-[var(--accent-soft)] border-b border-[var(--border-subtle)] text-xs">
          <div className="flex items-center gap-2 min-w-0 text-[var(--accent-ink)]">
            <span className="font-semibold shrink-0">Valitun tekstin historia:</span>
            <span className="truncate italic">
              &ldquo;{drawerState.selectionFilter.text.slice(0, 90)}
              {drawerState.selectionFilter.text.length > 90 ? '…' : ''}&rdquo;
            </span>
          </div>
          <button
            type="button"
            onClick={() => clearHistorySelectionFilter(timeline.canonicalId)}
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium bg-[var(--bg-surface)] text-[var(--ink-primary)] border border-[var(--border-subtle)] hover:bg-[var(--bg-hover)] shrink-0 cursor-pointer"
          >
            <FilterX className="w-3 h-3" />
            Näytä kaikki ({timeline.revisions.length})
          </button>
        </div>
      )}

      {/* Revisions List */}
      <div
        className={`divide-y divide-[var(--border-subtle)] max-h-[420px] overflow-y-auto ${
          fontStyle === 'serif' ? 'font-statute-serif' : 'font-statute-sans'
        }`}
      >
        {filteredEntries.map(({ rev, prevRev }) => {
          const vMeta = versionMap.get(rev.versionId)?.meta
          const badge = CHANGE_BADGE_STYLES[rev.changeType]
          const isCurrent = rev.versionId === activeVersionId
          const diffOps =
            rev.diffFromPrev ??
            (prevRev && rev.changeType === 'MODIFIED'
              ? computeWordDiff(prevRev.text, rev.text)
              : undefined)

          return (
            <div
              key={`${rev.versionId}-${rev.rawEId}`}
              className={`px-3.5 py-3 ${isCurrent ? 'bg-[var(--bg-scoped)]' : ''}`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5 font-sans">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span
                    className="font-mono-code text-[10px] font-semibold px-1.5 py-0.5 rounded"
                    style={{ backgroundColor: badge.bg, color: badge.ink }}
                  >
                    {badge.label}
                  </span>
                  <span className="font-mono-code font-semibold text-[var(--ink-primary)]">
                    {rev.blameLabel ?? vMeta?.amendingActLabel ?? rev.versionId}
                  </span>
                  {vMeta?.dateEntryIntoForce && (
                    <span className="text-[11px] text-[var(--ink-muted)]">
                      voimaan {vMeta.dateEntryIntoForce}
                    </span>
                  )}
                  {!vMeta?.dateEntryIntoForce && vMeta?.dateConsolidated && (
                    <span className="text-[11px] text-[var(--ink-muted)]">
                      {vMeta.dateConsolidated}
                    </span>
                  )}
                  {rev.movedFromId && (
                    <span className="inline-flex items-center gap-1 font-mono-code text-[11px] text-[var(--diff-ren-ink)]">
                      {rev.movedFromId} <ArrowRight className="w-3 h-3" /> {timeline.canonicalId}
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-1.5 font-sans">
                  {!isCurrent && (
                    <>
                      <button
                        type="button"
                        onClick={() => setCompareVersion(rev.versionId)}
                        className="px-2 py-0.5 text-[11px] font-medium rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
                      >
                        Vertaa nykyiseen
                      </button>
                      <button
                        type="button"
                        onClick={() => setActiveVersion(rev.versionId)}
                        className="px-2 py-0.5 text-[11px] font-medium rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--accent-ink)] hover:bg-[var(--accent-soft)] cursor-pointer"
                      >
                        Siirry versioon
                      </button>
                    </>
                  )}
                  {isCurrent && (
                    <span className="text-[11px] font-mono-code text-[var(--accent-ink)] font-medium">
                      Nykyinen näkymä
                    </span>
                  )}
                </div>
              </div>

              {vMeta?.editorialNote && (
                <div className="text-[11px] font-sans text-[var(--ink-muted)] mb-2">
                  {vMeta.editorialNote}
                </div>
              )}

              {(rev.num || rev.heading) && (
                <div className="text-[13px] font-semibold text-[var(--ink-primary)] mb-1">
                  {[rev.num, rev.heading].filter(Boolean).join(' ')}
                </div>
              )}

              {rev.text ? (
                drawerState.mode === 'clean' ? (
                  <div className="whitespace-pre-wrap leading-[1.6] text-[13.5px] text-[var(--ink-primary)] break-words">
                    {rev.text}
                  </div>
                ) : drawerState.mode === 'split' && prevRev ? (
                  <SideBySideDiffView prevRev={prevRev} currRev={rev} ops={diffOps} />
                ) : diffOps && diffOps.length > 0 ? (
                  <UnifiedDiffView ops={diffOps} />
                ) : (
                  <div
                    className={`whitespace-pre-wrap leading-[1.6] text-[13.5px] break-words ${
                      rev.changeType === 'REPEALED'
                        ? 'line-through text-[var(--diff-del-ink)]'
                        : 'text-[var(--ink-primary)]'
                    }`}
                  >
                    {rev.text}
                  </div>
                )
              ) : (
                <div className="text-xs font-sans italic text-[var(--ink-muted)]">
                  Rakennemuutos ({rev.childIds.length} alakohtaa)
                </div>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}
