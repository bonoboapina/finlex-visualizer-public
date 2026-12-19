import { GitCompare, Pin } from 'lucide-react'
import React, { useEffect, useMemo, useRef, useState } from 'react'
import { getVersionsTouchingSubtree } from '../lib/astHelpers'
import { useAppStore, useScrubStore } from '../store/useAppStore'
import type { ActBundle, ActVersionMeta, ChangeType } from '../types/schema'

interface TimelineRailProps {
  bundle: ActBundle
}

const TOUCH_DOT_COLOR: Record<ChangeType, string> = {
  ADDED: 'var(--diff-ins-bar)',
  MODIFIED: 'var(--diff-mod-bar)',
  REPEALED: 'var(--diff-del-bar)',
  RENUMBERED: 'var(--diff-ren-bar)',
}

/**
 * Isolated transient hover card subscribing ONLY to useScrubStore.
 * Moves with the hovered tick without re-rendering the reader or rail list.
 */
const TimelineHoverCard: React.FC<{
  versionMap: Map<string, ActVersionMeta>
  pinnedTouched?: Map<string, ChangeType> | null
}> = ({ versionMap, pinnedTouched }) => {
  const hoveredVersionId = useScrubStore((s) => s.hoveredVersionId)
  const hoveredClientY = useScrubStore((s) => s.hoveredClientY)

  if (!hoveredVersionId) return null
  const ver = versionMap.get(hoveredVersionId)
  if (!ver) return null

  const clampedTop = Math.max(64, Math.min(window.innerHeight - 170, hoveredClientY - 42))
  const totalChurn =
    ver.stats.added + ver.stats.modified + ver.stats.repealed + ver.stats.renumbered
  const pinnedChange = pinnedTouched?.get(ver.versionId)

  return (
    <div
      className="fixed right-[84px] z-50 w-[290px] rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] p-3 pointer-events-none"
      style={{ top: `${clampedTop}px`, boxShadow: 'var(--shadow-lg)' }}
    >
      <div className="flex items-center justify-between gap-2 mb-1">
        <span className="font-mono-code text-xs font-semibold text-[var(--ink-primary)]">
          {ver.amendingActLabel ?? (ver.isBase ? 'Alkuperäinen' : ver.versionId)}
        </span>
        <span className="font-mono-code text-[11px] text-[var(--ink-muted)]">
          {ver.dateEntryIntoForce ?? ver.dateConsolidated}
        </span>
      </div>

      {ver.dateEntryIntoForce && ver.dateConsolidated && (
        <div className="text-[11px] text-[var(--ink-faint)] font-mono-code mb-1.5">
          Voimaan {ver.dateEntryIntoForce} · Ajantas. {ver.dateConsolidated}
        </div>
      )}

      {pinnedChange && (
        <div className="mb-1.5 inline-flex items-center gap-1.5 text-[11px] font-medium px-1.5 py-0.5 rounded bg-[var(--accent-soft)] text-[var(--accent-ink)]">
          <span
            className="w-2 h-2 rounded-full"
            style={{ backgroundColor: TOUCH_DOT_COLOR[pinnedChange] }}
          />
          Kiinnitetty säännös: {pinnedChange}
        </div>
      )}

      {ver.editorialNote && (
        <p className="text-xs text-[var(--ink-secondary)] leading-snug m-0 mb-2 line-clamp-3">
          {ver.editorialNote}
        </p>
      )}

      <div className="flex items-center justify-between pt-2 border-t border-[var(--border-subtle)] text-[11px] font-mono-code">
        <div className="flex items-center gap-2">
          <span style={{ color: 'var(--diff-ins-ink)' }}>+{ver.stats.added}</span>
          <span style={{ color: 'var(--diff-mod-ink)' }}>~{ver.stats.modified}</span>
          <span style={{ color: 'var(--diff-del-ink)' }}>−{ver.stats.repealed}</span>
          {ver.stats.renumbered > 0 && (
            <span style={{ color: 'var(--diff-ren-ink)' }}>⇄{ver.stats.renumbered}</span>
          )}
        </div>
        <span className="text-[10px] text-[var(--ink-faint)]">
          {totalChurn} muutos{totalChurn === 1 ? '' : 'ta'}
        </span>
      </div>

      <div className="mt-1.5 text-[10px] text-[var(--ink-faint)] flex items-center justify-between">
        <span>Klikkaa: avaa versio</span>
        <span>Vedä / ⇧+Click: vertaa</span>
      </div>
    </div>
  )
}

export const TimelineRail: React.FC<TimelineRailProps> = ({ bundle }) => {
  const activeVersionId = useAppStore((s) => s.activeVersionId)
  const compareVersionId = useAppStore((s) => s.compareVersionId)
  const pinnedNodeId = useAppStore((s) => s.pinnedNodeId)
  const setActiveVersion = useAppStore((s) => s.setActiveVersion)
  const setCompareVersion = useAppStore((s) => s.setCompareVersion)
  const setVersionRange = useAppStore((s) => s.setVersionRange)
  const setPinnedNode = useAppStore((s) => s.setPinnedNode)

  // Guardrail #3: click-and-drag range selection stays purely local until pointerup
  const [dragRange, setDragRange] = useState<{ startIdx: number; currentIdx: number } | null>(null)
  const dragRangeRef = useRef<{ startIdx: number; currentIdx: number } | null>(null)
  const justDraggedRef = useRef(false)

  const isDragging = dragRange !== null

  useEffect(() => {
    if (!isDragging) return

    const finishDrag = () => {
      const current = dragRangeRef.current
      dragRangeRef.current = null
      setDragRange(null)
      if (!current) return
      if (current.startIdx !== current.currentIdx) {
        const a = bundle.versions[current.startIdx]
        const b = bundle.versions[current.currentIdx]
        if (a && b) {
          justDraggedRef.current = true
          setVersionRange(a.versionId, b.versionId)
        }
      }
    }

    window.addEventListener('pointerup', finishDrag)
    window.addEventListener('pointercancel', finishDrag)
    return () => {
      window.removeEventListener('pointerup', finishDrag)
      window.removeEventListener('pointercancel', finishDrag)
    }
  }, [isDragging, bundle.versions, setVersionRange])

  const versionMap = useMemo(
    () => new Map(bundle.versions.map((v) => [v.versionId, v])),
    [bundle.versions],
  )

  const pinnedTouched = useMemo(() => {
    if (!pinnedNodeId) return null
    return getVersionsTouchingSubtree(bundle, pinnedNodeId)
  }, [bundle, pinnedNodeId])

  const maxLogChurn = useMemo(() => {
    let maxVal = 1
    for (let i = 0; i < bundle.versions.length; i++) {
      const s = bundle.versions[i].stats
      // Skip base snapshot huge initial "added" count from scaling amendments down
      const total = i === 0 ? 12 : s.added + s.modified + s.repealed + s.renumbered
      const lg = Math.log1p(total)
      if (lg > maxVal) maxVal = lg
    }
    return maxVal
  }, [bundle.versions])

  const activeIdx = bundle.versions.findIndex((v) => v.versionId === activeVersionId)
  const compareIdx = compareVersionId
    ? bundle.versions.findIndex((v) => v.versionId === compareVersionId)
    : -1
  const rangeMin = compareIdx >= 0 ? Math.min(activeIdx, compareIdx) : -1
  const rangeMax = compareIdx >= 0 ? Math.max(activeIdx, compareIdx) : -1

  const dragMin = dragRange ? Math.min(dragRange.startIdx, dragRange.currentIdx) : -1
  const dragMax = dragRange ? Math.max(dragRange.startIdx, dragRange.currentIdx) : -1
  const isDragSpan = dragRange !== null && dragMin !== dragMax

  // Determine which ticks should display year labels without crowding
  const yearLabels = useMemo(() => {
    const shown = new Set<number>()
    let lastYear = ''
    let lastShownIdx = -10
    const minSpacing = bundle.versions.length > 35 ? 4 : bundle.versions.length > 18 ? 2 : 1
    bundle.versions.forEach((v, idx) => {
      const yr = (v.dateEntryIntoForce ?? v.dateConsolidated ?? v.versionId).slice(0, 4)
      if (
        yr &&
        yr !== lastYear &&
        (idx - lastShownIdx >= minSpacing || idx === 0 || idx === bundle.versions.length - 1)
      ) {
        shown.add(idx)
        lastYear = yr
        lastShownIdx = idx
      }
    })
    return shown
  }, [bundle.versions])

  return (
    <aside
      id="timeline-rail"
      aria-label="Aikajana"
      className="w-[74px] shrink-0 h-full flex flex-col border-l border-[var(--border-subtle)] bg-[var(--bg-rail)] select-none"
      onMouseLeave={() => useScrubStore.getState().setHoveredVersion(null, 0)}
    >
      {/* Rail Header */}
      <div className="px-1.5 py-2 border-b border-[var(--border-subtle)] text-center">
        <div className="font-mono-code text-[10px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
          Aikajana
        </div>
        <div className="font-mono-code text-[11px] font-semibold text-[var(--ink-primary)] mt-0.5">
          {bundle.versions.length} v.
        </div>
        {pinnedTouched && (
          <button
            type="button"
            onClick={() => setPinnedNode(null)}
            className="mt-1 inline-flex items-center justify-center gap-0.5 px-1 py-0.5 rounded bg-[var(--accent-soft)] text-[var(--accent-ink)] font-mono-code text-[9px] font-semibold w-full cursor-pointer"
            title="Poista aikajanasuodatus"
          >
            <Pin className="w-2.5 h-2.5 shrink-0" />
            <span>{pinnedTouched.size}</span>
          </button>
        )}
        {isDragSpan ? (
          <div
            id="timeline-drag-range-pill"
            className="mt-1 inline-flex items-center justify-center gap-0.5 px-1 py-0.5 rounded bg-[var(--accent)] text-white font-mono-code text-[9px] font-semibold w-full"
            title="Vapauta verrataksesi valittuja versioita"
          >
            <span>
              {dragMin + 1}..{dragMax + 1}
            </span>
          </div>
        ) : (
          compareVersionId && (
            <div
              className="mt-1 inline-flex items-center justify-center gap-0.5 px-1 py-0.5 rounded bg-[var(--diff-mod-bg)] text-[var(--diff-mod-ink)] font-mono-code text-[9px] font-semibold w-full"
              title="Vertailutila käytössä"
            >
              <GitCompare className="w-2.5 h-2.5" />
              <span>DIFF</span>
            </div>
          )
        )}
      </div>

      {/* Scrollable / Compact Version Ticks */}
      <div className="flex-1 overflow-y-auto py-2 px-1 flex flex-col gap-[2px]">
        {bundle.versions.map((ver, idx) => {
          const isActive = ver.versionId === activeVersionId
          const isCompare = ver.versionId === compareVersionId
          const inCompareRange = rangeMin >= 0 && idx >= rangeMin && idx <= rangeMax
          const inDragRange = isDragSpan && idx >= dragMin && idx <= dragMax
          const isDragEndpoint = isDragSpan && (idx === dragMin || idx === dragMax)

          const touchedType = pinnedTouched?.get(ver.versionId)
          const isDimmed =
            pinnedTouched !== null && !touchedType && !isActive && !isCompare && !inDragRange

          const s = ver.stats
          const rawTotal = idx === 0 ? 12 : s.added + s.modified + s.repealed + s.renumbered
          const barPct = Math.max(14, Math.min(100, (Math.log1p(rawTotal) / maxLogChurn) * 100))

          const segSum = Math.max(1, s.added + s.modified + s.repealed + s.renumbered)
          const addPct = (s.added / segSum) * 100
          const modPct = (s.modified / segSum) * 100
          const delPct = (s.repealed / segSum) * 100
          const renPct = (s.renumbered / segSum) * 100

          const yearText = (ver.dateEntryIntoForce ?? ver.dateConsolidated ?? ver.versionId).slice(
            0,
            4,
          )

          return (
            <button
              key={ver.versionId}
              type="button"
              data-version-id={ver.versionId}
              data-version-index={idx}
              onPointerDown={(e) => {
                if (e.button === 0 && !e.shiftKey) {
                  justDraggedRef.current = false
                  const next = { startIdx: idx, currentIdx: idx }
                  dragRangeRef.current = next
                  setDragRange(next)
                }
              }}
              onPointerEnter={() => {
                if (dragRangeRef.current && dragRangeRef.current.currentIdx !== idx) {
                  const next = { startIdx: dragRangeRef.current.startIdx, currentIdx: idx }
                  dragRangeRef.current = next
                  setDragRange(next)
                }
              }}
              onMouseEnter={(e) => {
                useScrubStore.getState().setHoveredVersion(ver.versionId, e.clientY)
              }}
              onMouseMove={(e) => {
                if (useScrubStore.getState().hoveredVersionId === ver.versionId) {
                  useScrubStore.getState().setHoveredVersion(ver.versionId, e.clientY)
                }
              }}
              onClick={(e) => {
                if (justDraggedRef.current) {
                  justDraggedRef.current = false
                  return
                }
                if (e.shiftKey) {
                  setCompareVersion(ver.versionId)
                } else {
                  setActiveVersion(ver.versionId)
                }
              }}
              className={`group relative w-full flex flex-col justify-center px-1 py-[3px] rounded-[3px] transition-opacity cursor-pointer ${
                isDragEndpoint
                  ? 'bg-[var(--accent)]/25 ring-1 ring-[var(--accent)]'
                  : inDragRange
                    ? 'bg-[var(--accent-soft)]'
                    : isActive
                      ? 'bg-[var(--accent)]/15 ring-1 ring-[var(--accent)]'
                      : isCompare
                        ? 'bg-[var(--diff-mod-bg)] ring-1 ring-[var(--diff-mod-bar)]'
                        : inCompareRange
                          ? 'bg-[var(--accent-soft)]/70'
                          : 'hover:bg-[var(--bg-hover)]'
              }`}
              style={{ opacity: isDimmed ? 0.2 : 1 }}
            >
              {/* Year milestone label */}
              {yearLabels.has(idx) && (
                <span className="font-mono-code text-[9px] leading-none text-[var(--ink-faint)] mb-[2px] text-left">
                  {yearText}
                </span>
              )}

              <div className="w-full flex items-center gap-1">
                {/* Pin/Active indicator dot */}
                <span
                  className="w-1.5 h-1.5 rounded-full shrink-0"
                  style={{
                    backgroundColor: isDragEndpoint
                      ? 'var(--accent)'
                      : isActive
                        ? 'var(--accent)'
                        : isCompare
                          ? 'var(--diff-mod-bar)'
                          : touchedType
                            ? TOUCH_DOT_COLOR[touchedType]
                            : 'transparent',
                  }}
                />

                {/* Stacked Churn Bar */}
                <div className="flex-1 h-[5px] bg-[var(--border-subtle)]/70 rounded-full overflow-hidden flex justify-end">
                  <div
                    className="h-full flex overflow-hidden rounded-full"
                    style={{ width: `${barPct}%` }}
                  >
                    {idx === 0 ? (
                      <div
                        className="h-full w-full"
                        style={{ backgroundColor: 'var(--ink-muted)' }}
                      />
                    ) : (
                      <>
                        {s.added > 0 && (
                          <div
                            style={{
                              width: `${addPct}%`,
                              backgroundColor: 'var(--diff-ins-bar)',
                            }}
                          />
                        )}
                        {s.modified > 0 && (
                          <div
                            style={{
                              width: `${modPct}%`,
                              backgroundColor: 'var(--diff-mod-bar)',
                            }}
                          />
                        )}
                        {s.renumbered > 0 && (
                          <div
                            style={{
                              width: `${renPct}%`,
                              backgroundColor: 'var(--diff-ren-bar)',
                            }}
                          />
                        )}
                        {s.repealed > 0 && (
                          <div
                            style={{
                              width: `${delPct}%`,
                              backgroundColor: 'var(--diff-del-bar)',
                            }}
                          />
                        )}
                        {rawTotal === 0 && (
                          <div
                            className="w-full"
                            style={{ backgroundColor: 'var(--border-strong)' }}
                          />
                        )}
                      </>
                    )}
                  </div>
                </div>
              </div>
            </button>
          )
        })}
      </div>

      {/* Footer Hint */}
      <div className="px-1 py-1.5 border-t border-[var(--border-subtle)] text-center font-mono-code text-[9px] text-[var(--ink-faint)] leading-tight">
        Vedä / ⇧+Click
        <br />
        vertaa
      </div>

      {/* Floating Transient Hover Preview */}
      <TimelineHoverCard versionMap={versionMap} pinnedTouched={pinnedTouched} />
    </aside>
  )
}
