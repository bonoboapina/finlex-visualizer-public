import { useVirtualizer } from '@tanstack/react-virtual'
import {
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  Filter,
  GitCommitHorizontal,
  GitCompare,
  Loader2,
  SplitSquareHorizontal,
  X,
} from 'lucide-react'
import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  buildVersionIndexMap,
  flattenCompareVersions,
  flattenSingleVersion,
  getChurnLevel,
  getRevisionAtVersionIndex,
} from '../../lib/astHelpers'
import { loadActBundle } from '../../lib/dataLoader'
import { parseAknHref } from '../../lib/diffHelpers'
import { useAppStore } from '../../store/useAppStore'
import { type StatuteCanvasCard, useCanvasStore } from '../../store/useCanvasStore'
import type { ActBundle, DiffOp, ProvisionRef } from '../../types/schema'

interface StatuteCardBodyProps {
  card: StatuteCanvasCard
}

const HEAT_COLORS = [
  'var(--heat-0)',
  'var(--heat-1)',
  'var(--heat-2)',
  'var(--heat-3)',
  'var(--heat-4)',
]

const InlineDiffOps: React.FC<{ ops: DiffOp[] }> = ({ ops }) => (
  <>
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
  </>
)

export const StatuteCardBody: React.FC<StatuteCardBodyProps> = ({ card }) => {
  const catalog = useAppStore((s) => s.catalog)
  const fontStyle = useAppStore((s) => s.fontStyle)
  const selectAct = useAppStore((s) => s.selectAct)
  const setViewMode = useAppStore((s) => s.setViewMode)
  const setRefPeek = useAppStore((s) => s.setRefPeek)

  const spawnDiffCard = useCanvasStore((s) => s.spawnDiffCard)
  const spawnStatuteRefCard = useCanvasStore((s) => s.spawnStatuteRefCard)
  const spawnAnchorCard = useCanvasStore((s) => s.spawnAnchorCard)
  const updateStatuteCardVersion = useCanvasStore((s) => s.updateStatuteCardVersion)
  const toggleStatuteCardCompareChangedOnly = useCanvasStore(
    (s) => s.toggleStatuteCardCompareChangedOnly,
  )

  const [bundleState, setBundleState] = useState<{
    workId: string
    bundle: ActBundle | null
    error: string | null
  }>({ workId: '', bundle: null, error: null })
  const scrollRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let cancelled = false
    loadActBundle(card.workId)
      .then((b) => {
        if (!cancelled) {
          setBundleState({ workId: card.workId, bundle: b, error: null })
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setBundleState({
            workId: card.workId,
            bundle: null,
            error: err instanceof Error ? err.message : 'Lataus epäonnistui',
          })
        }
      })
    return () => {
      cancelled = true
    }
  }, [card.workId])

  const loading = bundleState.workId !== card.workId
  const bundle = loading ? null : bundleState.bundle
  const error = loading ? null : bundleState.error

  const effectiveVersionId = useMemo(() => {
    if (!bundle || bundle.versions.length === 0) return null
    if (card.versionId && bundle.versions.some((v) => v.versionId === card.versionId)) {
      return card.versionId
    }
    return bundle.versions[bundle.versions.length - 1].versionId
  }, [bundle, card.versionId])

  const activeIdx = useMemo(() => {
    if (!bundle || !effectiveVersionId) return -1
    return bundle.versions.findIndex((v) => v.versionId === effectiveVersionId)
  }, [bundle, effectiveVersionId])

  const activeCompareVersionId = useMemo(() => {
    if (!bundle || !card.compareVersionId || card.compareVersionId === effectiveVersionId) {
      return null
    }
    return bundle.versions.some((v) => v.versionId === card.compareVersionId)
      ? card.compareVersionId
      : null
  }, [bundle, card.compareVersionId, effectiveVersionId])

  const { rows, compareSummary } = useMemo(() => {
    if (!bundle || !effectiveVersionId) {
      return { rows: [], compareSummary: null }
    }
    if (activeCompareVersionId) {
      const cmp = flattenCompareVersions(
        bundle,
        activeCompareVersionId,
        effectiveVersionId,
        Boolean(card.compareChangedOnly),
      )
      return { rows: cmp.rows, compareSummary: cmp.summary }
    }
    const single = flattenSingleVersion(bundle, effectiveVersionId, {
      showInlineDiffInVersion: true,
      showExtraTrees: {
        entryIntoForce: false,
        attachments: false,
        conclusions: false,
      },
    })
    return { rows: single.rows, compareSummary: null }
  }, [bundle, effectiveVersionId, activeCompareVersionId, card.compareChangedOnly])

  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: (index) => {
      const r = rows[index]
      if (!r) return 44
      if (r.nodeType === 'chapter' || r.nodeType === 'part') return 52
      if (r.nodeType === 'section') return 40
      const len = r.revision?.text.length ?? 0
      return Math.max(38, Math.min(260, 24 + Math.ceil(len / 56) * 20))
    },
    overscan: 8,
  })

  // Scroll to focused section when spawned from a cross-reference
  useEffect(() => {
    if (!card.focusCanonicalId || rows.length === 0) return
    const idx = rows.findIndex(
      (r) =>
        r.canonicalId === card.focusCanonicalId ||
        r.canonicalId.endsWith(`__${card.focusCanonicalId}`),
    )
    if (idx >= 0) {
      virtualizer.scrollToIndex(idx, { align: 'start' })
    }
  }, [card.focusCanonicalId, rows, virtualizer])

  const handleCanvasRefClick = (
    ref: ProvisionRef,
    sourceCanonicalId: string,
    e: React.MouseEvent<HTMLButtonElement>,
  ) => {
    e.stopPropagation()
    const parsed = parseAknHref(ref.href)

    // 1. EntryIntoForce anchor -> spawn linked AnchorCanvasCard
    if (bundle && parsed.kind === 'entryIntoForce' && parsed.fragment) {
      const tl = bundle.nodes[parsed.fragment]
      if (tl) {
        const vMap = buildVersionIndexMap(bundle)
        const vIdx = activeIdx >= 0 ? activeIdx : bundle.versions.length - 1
        const rev =
          getRevisionAtVersionIndex(tl, vIdx, vMap).revision ??
          tl.revisions[tl.revisions.length - 1]
        if (rev) {
          spawnAnchorCard({
            sourceCardId: card.id,
            workId: bundle.workId,
            actTitle: bundle.title,
            actDocNumber: bundle.docNumber,
            fragment: parsed.fragment,
            heading: [rev.num, rev.heading].filter(Boolean).join(' ') || ref.text,
            text: rev.text,
            refs: rev.refs,
            edgeLabel: `Voimaantulo ${ref.text}`,
          })
          return
        }
      }
    }

    // 2. Cross-statute reference present in static catalog -> spawn bezier-linked StatuteCanvasCard
    if (parsed.kind === 'statute' && parsed.workId) {
      const match = catalog.find((c) => c.workId === parsed.workId)
      if (match) {
        spawnStatuteRefCard({
          sourceCardId: card.id,
          workId: match.workId,
          title: match.title,
          docNumber: match.docNumber,
          focusCanonicalId: parsed.fragment,
          edgeLabel: `Viittaus ${ref.text}`,
          sourceCanonicalId,
        })
        return
      }
    }

    // Fallback: open standard floating ReferencePeekCard
    const rect = e.currentTarget.getBoundingClientRect()
    setRefPeek({
      href: ref.href,
      label: ref.text,
      anchorRect: {
        top: rect.top,
        left: rect.left,
        bottom: rect.bottom,
        right: rect.right,
      },
    })
  }

  const renderInlineCanvasText = (
    text: string,
    refs: ProvisionRef[],
    canonicalId: string,
  ): React.ReactNode => {
    if (!refs || refs.length === 0 || !text) return text
    const segments: React.ReactNode[] = []
    let cursor = 0
    let k = 0
    for (const ref of refs) {
      if (!ref.text) continue
      const idx = text.indexOf(ref.text, cursor)
      if (idx === -1) continue
      if (idx > cursor) segments.push(text.slice(cursor, idx))
      const parsed = parseAknHref(ref.href)
      const inLocalCatalog =
        parsed.kind === 'entryIntoForce' ||
        (parsed.kind === 'statute' && Boolean(catalog.find((c) => c.workId === parsed.workId)))

      segments.push(
        <button
          key={`cr-${k++}`}
          type="button"
          onClick={(e) => handleCanvasRefClick(ref, canonicalId, e)}
          className={`${
            parsed.kind === 'entryIntoForce' ? 'ref-link-eif' : 'ref-link'
          } inline p-0 bg-transparent border-0 font-inherit text-inherit align-baseline`}
          title={
            inLocalCatalog
              ? `Klikkaa avataksesi linkitetty kortti kankaalle (${ref.href})`
              : `Esikatsele viittaus (${ref.href})`
          }
        >
          {ref.text}
        </button>,
      )
      cursor = idx + ref.text.length
    }
    if (cursor < text.length) segments.push(text.slice(cursor))
    return segments.length > 0 ? segments : text
  }

  if (loading) {
    return (
      <div className="flex-1 flex items-center justify-center gap-2 text-xs text-[var(--ink-muted)]">
        <Loader2 className="w-4 h-4 animate-spin text-[var(--accent)]" />
        <span>Ladataan säädöstä…</span>
      </div>
    )
  }

  if (error || !bundle || !effectiveVersionId) {
    return (
      <div className="p-4 text-xs text-[var(--diff-del-ink)] font-mono-code">
        {error ?? 'Säädöstä ei voitu ladata.'}
      </div>
    )
  }

  const stepCardVersion = (delta: -1 | 1) => {
    const next = Math.max(0, Math.min(bundle.versions.length - 1, activeIdx + delta))
    if (next !== activeIdx) {
      updateStatuteCardVersion(card.id, bundle.versions[next].versionId)
    }
  }

  const toggleCardCompare = () => {
    if (activeCompareVersionId) {
      updateStatuteCardVersion(card.id, effectiveVersionId, null)
    } else if (bundle.versions.length > 1) {
      const defaultPrevIdx = activeIdx > 0 ? activeIdx - 1 : 1
      updateStatuteCardVersion(
        card.id,
        effectiveVersionId,
        bundle.versions[defaultPrevIdx].versionId,
      )
    }
  }

  return (
    <div className="flex-1 min-h-0 flex flex-col">
      {/* Compact Card Subheader: Version Switcher, Compare Toggle & Open in Reader */}
      <div className="flex items-center justify-between gap-2 px-3 py-1.5 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[11px] shrink-0">
        <div className="flex items-center gap-1 min-w-0">
          <button
            type="button"
            onClick={() => stepCardVersion(-1)}
            disabled={activeIdx <= 0}
            className="p-0.5 rounded border border-[var(--border-subtle)] text-[var(--ink-secondary)] hover:bg-[var(--bg-hover)] disabled:opacity-30 cursor-pointer"
            title="Edellinen versio"
          >
            <ChevronLeft className="w-3 h-3" />
          </button>
          <select
            value={effectiveVersionId}
            onChange={(e) => updateStatuteCardVersion(card.id, e.target.value)}
            className="font-mono-code text-[11px] bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] rounded px-1.5 py-0.5 text-[var(--ink-primary)] max-w-[175px] outline-none cursor-pointer"
          >
            {bundle.versions.map((v, i) => (
              <option key={v.versionId} value={v.versionId}>
                {i + 1}/{bundle.versions.length} · {v.amendingActLabel ?? v.versionId} (
                {v.dateEntryIntoForce ?? v.dateConsolidated})
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => stepCardVersion(1)}
            disabled={activeIdx >= bundle.versions.length - 1}
            className="p-0.5 rounded border border-[var(--border-subtle)] text-[var(--ink-secondary)] hover:bg-[var(--bg-hover)] disabled:opacity-30 cursor-pointer"
            title="Seuraava versio"
          >
            <ChevronRight className="w-3 h-3" />
          </button>

          {bundle.versions.length > 1 && (
            <button
              type="button"
              data-card-compare-toggle={card.id}
              onClick={toggleCardCompare}
              className={`ml-1 inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10.5px] font-medium transition-colors cursor-pointer ${
                activeCompareVersionId
                  ? 'bg-[var(--diff-mod-bg)] text-[var(--diff-mod-ink)] border-[var(--diff-mod-bar)]/50'
                  : 'bg-[var(--bg-surface-subtle)] text-[var(--ink-muted)] border-[var(--border-subtle)] hover:text-[var(--ink-primary)]'
              }`}
              title="Vertaa kahta versiota kortin sisällä"
            >
              <GitCompare className="w-3 h-3" />
              <span>Vertaa</span>
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={() => {
            void selectAct(bundle.workId, card.focusCanonicalId)
            setViewMode('reader')
          }}
          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] font-medium text-[var(--accent-ink)] hover:bg-[var(--accent-soft)] cursor-pointer shrink-0"
          title="Avaa kokoruudun lukijassa"
        >
          <span>Lukija</span>
          <ArrowUpRight className="w-3 h-3" />
        </button>
      </div>

      {/* Per-Card Compare Controls Row */}
      {activeCompareVersionId && compareSummary && (
        <div
          data-card-compare-bar={card.id}
          className="flex flex-wrap items-center justify-between gap-1.5 px-3 py-1 border-b border-[var(--diff-mod-bar)]/40 bg-[var(--diff-mod-bg)]/45 text-[11px] shrink-0"
        >
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="text-[10px] font-mono-code uppercase text-[var(--ink-muted)]">
              Vertaa:
            </span>
            <select
              value={activeCompareVersionId}
              onChange={(e) =>
                updateStatuteCardVersion(card.id, effectiveVersionId, e.target.value)
              }
              className="font-mono-code text-[10.5px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded px-1 py-0.5 text-[var(--ink-primary)] max-w-[140px] outline-none cursor-pointer"
            >
              {bundle.versions.map((v, i) => (
                <option key={v.versionId} value={v.versionId}>
                  {i + 1}/{bundle.versions.length} · {v.amendingActLabel ?? v.versionId}
                </option>
              ))}
            </select>
            <span className="font-mono-code text-[10px] inline-flex items-center gap-1">
              <span style={{ color: 'var(--diff-ins-ink)' }}>+{compareSummary.added}</span>
              <span style={{ color: 'var(--diff-mod-ink)' }}>~{compareSummary.modified}</span>
              <span style={{ color: 'var(--diff-del-ink)' }}>−{compareSummary.repealed}</span>
            </span>
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => toggleStatuteCardCompareChangedOnly(card.id)}
              className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium border transition-colors cursor-pointer ${
                card.compareChangedOnly
                  ? 'bg-[var(--ink-primary)] text-[var(--bg-surface)] border-transparent'
                  : 'bg-[var(--bg-surface)] text-[var(--ink-secondary)] border-[var(--border-subtle)] hover:text-[var(--ink-primary)]'
              }`}
              title="Näytä vain muuttuneet pykälät"
            >
              <Filter className="w-2.5 h-2.5" />
              <span>Vain muutokset</span>
            </button>
            <button
              type="button"
              onClick={() => updateStatuteCardVersion(card.id, effectiveVersionId, null)}
              className="p-0.5 rounded text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-surface)] cursor-pointer"
              title="Sulje kortin vertailu"
            >
              <X className="w-3 h-3" />
            </button>
          </div>
        </div>
      )}

      {/* Virtualized Statute Provisions inside Card */}
      <div
        ref={scrollRef}
        className={`flex-1 overflow-y-auto px-3 py-2 ${
          fontStyle === 'serif' ? 'font-statute-serif' : 'font-statute-sans'
        }`}
      >
        {rows.length === 0 ? (
          <div className="py-10 text-center text-xs text-[var(--ink-muted)]">
            Ei muutoksia valittujen versioiden välillä.
          </div>
        ) : (
          <div
            style={{
              height: `${virtualizer.getTotalSize()}px`,
              width: '100%',
              position: 'relative',
            }}
          >
            {virtualizer.getVirtualItems().map((vItem) => {
              const row = rows[vItem.index]
              const rev = row.revision
              if (!rev) return null

              const heatColor = HEAT_COLORS[getChurnLevel(row.editCount)]
              const isFocused =
                Boolean(card.focusCanonicalId) &&
                (row.canonicalId === card.focusCanonicalId ||
                  row.canonicalId.endsWith(`__${card.focusCanonicalId}`))
              const isRepealed = row.diffStatus === 'REPEALED'
              const isAdded = row.diffStatus === 'ADDED'
              const isModified = row.diffStatus === 'MODIFIED'

              const rowBg = isFocused
                ? 'bg-[var(--bg-scoped-strong)]'
                : isAdded
                  ? 'bg-[var(--diff-ins-bg-soft)]'
                  : isRepealed
                    ? 'bg-[var(--diff-del-bg-soft)]'
                    : isModified
                      ? 'bg-[var(--diff-mod-bg)]/35'
                      : 'hover:bg-[var(--bg-hover)]/75'

              return (
                <div
                  key={row.key}
                  data-index={vItem.index}
                  ref={virtualizer.measureElement}
                  style={{
                    position: 'absolute',
                    top: 0,
                    left: 0,
                    width: '100%',
                    transform: `translateY(${vItem.start}px)`,
                  }}
                >
                  <div
                    data-card-diff-status={
                      row.diffStatus && row.diffStatus !== 'UNCHANGED' ? row.diffStatus : undefined
                    }
                    className={`group flex items-start gap-2 py-1.5 px-1.5 rounded transition-colors ${rowBg}`}
                  >
                    {/* 3px Heatbar */}
                    <div
                      className="w-[3px] self-stretch rounded-full shrink-0 mt-0.5"
                      style={{ backgroundColor: heatColor }}
                    />

                    <div className="flex-1 min-w-0">
                      {(row.nodeType === 'chapter' || row.nodeType === 'part') && (
                        <div className="text-[13.5px] font-bold text-[var(--ink-primary)] pt-1.5 pb-0.5 border-b border-[var(--border-subtle)]">
                          {rev.num && (
                            <span className="font-mono-code text-[11px] text-[var(--accent-ink)] mr-1.5">
                              {rev.num}
                            </span>
                          )}
                          {rev.heading}
                        </div>
                      )}

                      {row.nodeType === 'section' && (
                        <div
                          className={`text-[13px] font-semibold text-[var(--ink-primary)] pt-1 ${
                            isRepealed ? 'line-through opacity-75' : ''
                          }`}
                        >
                          {rev.num && (
                            <span className="font-mono-code text-[12px] mr-1.5">{rev.num}</span>
                          )}
                          {rev.heading}
                        </div>
                      )}

                      {row.nodeType !== 'chapter' &&
                        row.nodeType !== 'part' &&
                        row.nodeType !== 'section' &&
                        (rev.text || (row.inlineDiffOps && row.inlineDiffOps.length > 0)) && (
                          <p
                            className={`m-0 text-[13px] leading-[1.55] text-[var(--ink-primary)] break-words ${
                              isRepealed ? 'line-through opacity-75' : ''
                            }`}
                          >
                            {(row.nodeType === 'paragraph' || row.nodeType === 'subparagraph') &&
                              rev.num && (
                                <span className="font-mono-code text-[11.5px] text-[var(--ink-secondary)] mr-1.5">
                                  {rev.num}
                                </span>
                              )}
                            {row.inlineDiffOps && row.inlineDiffOps.length > 0 ? (
                              <InlineDiffOps ops={row.inlineDiffOps} />
                            ) : (
                              renderInlineCanvasText(rev.text, rev.refs, row.canonicalId)
                            )}
                          </p>
                        )}
                    </div>

                    {/* Tear-off Diff Card Trigger */}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation()
                        spawnDiffCard({
                          sourceCardId: card.id,
                          workId: bundle.workId,
                          actTitle: bundle.title,
                          actDocNumber: bundle.docNumber,
                          canonicalId: row.canonicalId,
                          provisionLabel:
                            [rev.num, rev.heading].filter(Boolean).join(' ') || row.shortLabel,
                          sourceVersionId: effectiveVersionId,
                          mode: 'unified',
                        })
                      }}
                      className={`shrink-0 inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded font-mono-code text-[10px] border transition-opacity cursor-pointer ${
                        row.editCount > 0
                          ? 'opacity-80 group-hover:opacity-100 border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] text-[var(--ink-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent-ink)]'
                          : 'opacity-0 group-hover:opacity-100 border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] text-[var(--ink-muted)] hover:text-[var(--ink-primary)]'
                      }`}
                      title={`Irrota muutoshistoriakortti (${row.canonicalId})`}
                    >
                      <SplitSquareHorizontal className="w-2.5 h-2.5" />
                      {row.editCount > 0 && (
                        <>
                          <GitCommitHorizontal className="w-2.5 h-2.5" />
                          <span>{row.editCount}</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
