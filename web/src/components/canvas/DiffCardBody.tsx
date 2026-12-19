import { ArrowRight, Columns2, Eye, FileDiff, FilterX, Loader2 } from 'lucide-react'
import React, { useEffect, useMemo, useState } from 'react'
import { loadActBundle } from '../../lib/dataLoader'
import { computeWordDiff, filterRevisionsBySelection } from '../../lib/diffHelpers'
import { type HistoryViewMode, useAppStore } from '../../store/useAppStore'
import { type DiffCanvasCard, useCanvasStore } from '../../store/useCanvasStore'
import type { ActBundle, ChangeType, DiffOp } from '../../types/schema'

interface DiffCardBodyProps {
  card: DiffCanvasCard
}

const CHANGE_BADGE: Record<ChangeType, { label: string; bg: string; ink: string }> = {
  ADDED: { label: 'LISÄTTY', bg: 'var(--diff-ins-bg)', ink: 'var(--diff-ins-ink)' },
  MODIFIED: { label: 'MUUTETTU', bg: 'var(--diff-mod-bg)', ink: 'var(--diff-mod-ink)' },
  REPEALED: { label: 'KUMOTTU', bg: 'var(--diff-del-bg)', ink: 'var(--diff-del-ink)' },
  RENUMBERED: { label: 'SIIRRETTY', bg: 'var(--diff-ren-bg)', ink: 'var(--diff-ren-ink)' },
}

export const DiffCardBody: React.FC<DiffCardBodyProps> = ({ card }) => {
  const fontStyle = useAppStore((s) => s.fontStyle)
  const updateDiffCardMode = useCanvasStore((s) => s.updateDiffCardMode)
  const clearDiffCardFilter = useCanvasStore((s) => s.clearDiffCardFilter)

  const [bundle, setBundle] = useState<ActBundle | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    loadActBundle(card.workId)
      .then((b) => {
        if (!cancelled) {
          setBundle(b)
          setLoading(false)
        }
      })
      .catch(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [card.workId])

  const timeline = bundle?.nodes[card.canonicalId]

  const versionMap = useMemo(() => {
    if (!bundle) return new Map()
    return new Map(bundle.versions.map((v, i) => [v.versionId, { meta: v, idx: i }]))
  }, [bundle])

  const entries = useMemo(() => {
    if (!timeline) return []
    const all = timeline.revisions.map((rev, idx) => ({
      rev,
      prevRev: idx > 0 ? timeline.revisions[idx - 1] : undefined,
    }))
    if (!card.selectionFilter) return all.reverse()

    const sourceVerIdx = card.sourceVersionId
      ? (versionMap.get(card.sourceVersionId)?.idx ?? Number.POSITIVE_INFINITY)
      : Number.POSITIVE_INFINITY
    let targetRevIdx = timeline.revisions.length - 1
    if (Number.isFinite(sourceVerIdx)) {
      for (let i = 0; i < timeline.revisions.length; i++) {
        const idx = versionMap.get(timeline.revisions[i].versionId)?.idx ?? 0
        if (idx <= sourceVerIdx) targetRevIdx = i
      }
    }

    const matches = filterRevisionsBySelection(
      timeline.revisions,
      targetRevIdx,
      card.selectionFilter.start,
      card.selectionFilter.end,
    )
    return matches
      .filter((m) => m.touched)
      .map((m) => ({
        rev: m.revision,
        prevRev: m.revisionIndex > 0 ? timeline.revisions[m.revisionIndex - 1] : undefined,
      }))
      .reverse()
  }, [timeline, card.selectionFilter, card.sourceVersionId, versionMap])

  if (loading) {
    return (
      <div className="flex-1 flex items-center justify-center gap-2 text-xs text-[var(--ink-muted)]">
        <Loader2 className="w-4 h-4 animate-spin text-[var(--accent)]" />
        <span>Ladataan historiaa…</span>
      </div>
    )
  }

  if (!timeline) {
    return (
      <div className="p-4 text-xs text-[var(--ink-muted)] font-mono-code">
        Säännöstä {card.canonicalId} ei löytynyt.
      </div>
    )
  }

  const tabs: { id: HistoryViewMode; label: string; icon: React.ReactNode }[] = [
    { id: 'unified', label: 'Unified', icon: <FileDiff className="w-3 h-3" /> },
    { id: 'split', label: 'Side-by-Side', icon: <Columns2 className="w-3 h-3" /> },
    { id: 'clean', label: 'Clean', icon: <Eye className="w-3 h-3" /> },
  ]

  return (
    <div className="flex-1 min-h-0 flex flex-col">
      {/* Toolbar */}
      <div className="flex items-center justify-between gap-2 px-3 py-1.5 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] shrink-0">
        <span className="font-mono-code text-[11px] text-[var(--ink-muted)]">
          {entries.length} / {timeline.revisions.length} versiota
        </span>
        <div className="inline-flex rounded border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] p-0.5">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => updateDiffCardMode(card.id, t.id)}
              className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium rounded cursor-pointer transition-colors ${
                card.mode === t.id
                  ? 'bg-[var(--bg-surface)] text-[var(--ink-primary)] shadow-xs'
                  : 'text-[var(--ink-muted)] hover:text-[var(--ink-primary)]'
              }`}
            >
              {t.icon}
              <span>{t.label}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Optional Selection Filter Banner */}
      {card.selectionFilter && (
        <div className="flex items-center justify-between gap-2 px-3 py-1.5 bg-[var(--accent-soft)] border-b border-[var(--border-subtle)] text-[11px] shrink-0">
          <span className="truncate italic text-[var(--accent-ink)]">
            Suodatin: &ldquo;{card.selectionFilter.text.slice(0, 60)}&rdquo;
          </span>
          <button
            type="button"
            onClick={() => clearDiffCardFilter(card.id)}
            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--ink-primary)] cursor-pointer shrink-0"
          >
            <FilterX className="w-3 h-3" />
            <span>Kaikki</span>
          </button>
        </div>
      )}

      {/* Revisions List */}
      <div
        className={`flex-1 overflow-y-auto divide-y divide-[var(--border-subtle)] ${
          fontStyle === 'serif' ? 'font-statute-serif' : 'font-statute-sans'
        }`}
      >
        {entries.map(({ rev, prevRev }) => {
          const vMeta = versionMap.get(rev.versionId)?.meta
          const badge = CHANGE_BADGE[rev.changeType]
          const diffOps: DiffOp[] | undefined =
            rev.diffFromPrev ??
            (prevRev && rev.changeType === 'MODIFIED'
              ? computeWordDiff(prevRev.text, rev.text)
              : undefined)

          return (
            <div key={`${rev.versionId}-${rev.rawEId}`} className="px-3.5 py-2.5">
              <div className="flex flex-wrap items-center gap-1.5 mb-1 font-sans text-[11px]">
                <span
                  className="font-mono-code text-[10px] font-semibold px-1.5 py-0.5 rounded"
                  style={{ backgroundColor: badge.bg, color: badge.ink }}
                >
                  {badge.label}
                </span>
                <span className="font-mono-code font-semibold text-[var(--ink-primary)]">
                  {rev.blameLabel ?? vMeta?.amendingActLabel ?? rev.versionId}
                </span>
                {(vMeta?.dateEntryIntoForce || vMeta?.dateConsolidated) && (
                  <span className="text-[var(--ink-muted)] font-mono-code text-[10px]">
                    {vMeta.dateEntryIntoForce ?? vMeta.dateConsolidated}
                  </span>
                )}
                {rev.movedFromId && (
                  <span className="inline-flex items-center gap-0.5 font-mono-code text-[10px] text-[var(--diff-ren-ink)]">
                    {rev.movedFromId} <ArrowRight className="w-2.5 h-2.5" /> {timeline.canonicalId}
                  </span>
                )}
              </div>

              {rev.text ? (
                card.mode === 'clean' ? (
                  <div className="whitespace-pre-wrap text-[13px] leading-[1.58] text-[var(--ink-primary)] break-words">
                    {rev.text}
                  </div>
                ) : card.mode === 'split' && prevRev ? (
                  <div className="grid grid-cols-2 gap-2 text-[12px] leading-[1.5]">
                    <div className="p-2 rounded border border-[var(--border-subtle)] bg-[var(--diff-del-bg-soft)] whitespace-pre-wrap break-words">
                      {(diffOps ?? computeWordDiff(prevRev.text, rev.text))
                        .filter((o) => o.op !== 'ins')
                        .map((o, i) =>
                          o.op === 'del' ? (
                            <del key={i} className="diff-del">
                              {o.text}
                            </del>
                          ) : (
                            <React.Fragment key={i}>{o.text}</React.Fragment>
                          ),
                        )}
                    </div>
                    <div className="p-2 rounded border border-[var(--border-subtle)] bg-[var(--diff-ins-bg-soft)] whitespace-pre-wrap break-words">
                      {(diffOps ?? computeWordDiff(prevRev.text, rev.text))
                        .filter((o) => o.op !== 'del')
                        .map((o, i) =>
                          o.op === 'ins' ? (
                            <ins key={i} className="diff-ins">
                              {o.text}
                            </ins>
                          ) : (
                            <React.Fragment key={i}>{o.text}</React.Fragment>
                          ),
                        )}
                    </div>
                  </div>
                ) : diffOps && diffOps.length > 0 ? (
                  <div className="whitespace-pre-wrap text-[13px] leading-[1.58] break-words">
                    {diffOps.map((op, i) =>
                      op.op === 'ins' ? (
                        <ins key={i} className="diff-ins">
                          {op.text}
                        </ins>
                      ) : op.op === 'del' ? (
                        <del key={i} className="diff-del">
                          {op.text}
                        </del>
                      ) : (
                        <React.Fragment key={i}>{op.text}</React.Fragment>
                      ),
                    )}
                  </div>
                ) : (
                  <div
                    className={`whitespace-pre-wrap text-[13px] leading-[1.58] break-words ${
                      rev.changeType === 'REPEALED'
                        ? 'line-through text-[var(--diff-del-ink)]'
                        : 'text-[var(--ink-primary)]'
                    }`}
                  >
                    {rev.text}
                  </div>
                )
              ) : (
                <div className="text-[11px] font-sans italic text-[var(--ink-muted)]">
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
