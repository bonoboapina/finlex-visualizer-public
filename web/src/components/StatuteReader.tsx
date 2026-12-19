import { useVirtualizer } from '@tanstack/react-virtual'
import { History, Sparkles } from 'lucide-react'
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { RenderRow } from '../lib/astHelpers'
import { useAppStore, useScrubStore } from '../store/useAppStore'
import type { ActBundle } from '../types/schema'
import { ProvisionRow } from './ProvisionRow'

interface StatuteReaderProps {
  bundle: ActBundle
  activeVersionId: string
  rows: RenderRow[]
  rowMap: Map<string, RenderRow>
}

interface FloatingSelectionAction {
  canonicalId: string
  text: string
  start: number
  end: number
  top: number
  left: number
}

export const StatuteReader: React.FC<StatuteReaderProps> = ({
  bundle,
  activeVersionId,
  rows,
  rowMap,
}) => {
  const scrollContainerRef = useRef<HTMLDivElement>(null)

  const showBlameGutter = useAppStore((s) => s.showBlameGutter)
  const fontStyle = useAppStore((s) => s.fontStyle)
  const pinnedNodeId = useAppStore((s) => s.pinnedNodeId)
  const toggleHistoryDrawer = useAppStore((s) => s.toggleHistoryDrawer)
  const scrollTargetCanonicalId = useAppStore((s) => s.scrollTargetCanonicalId)
  const scrollRequestSeq = useAppStore((s) => s.scrollRequestSeq)

  const [selectionAction, setSelectionAction] = useState<FloatingSelectionAction | null>(null)

  const rowIndexByCanonicalId = useMemo(() => {
    const map = new Map<string, number>()
    rows.forEach((r, idx) => map.set(r.canonicalId, idx))
    return map
  }, [rows])

  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollContainerRef.current,
    estimateSize: (index) => {
      const r = rows[index]
      if (!r) return 44
      if (r.kind === 'divider') return 64
      if (r.nodeType === 'part' || r.nodeType === 'chapter') return 68
      if (r.nodeType === 'section') return 48
      const len = r.revision?.text.length ?? 0
      return Math.max(42, Math.min(340, 28 + Math.ceil(len / 85) * 24))
    },
    overscan: 14,
  })

  // Handle programmatic scroll requests (from outline, Cmd+K section jump, or breadcrumb)
  useEffect(() => {
    if (!scrollTargetCanonicalId || scrollRequestSeq === 0) return
    const idx = rowIndexByCanonicalId.get(scrollTargetCanonicalId)
    if (idx !== undefined) {
      virtualizer.scrollToIndex(idx, { align: 'start', behavior: 'smooth' })
    }
  }, [scrollTargetCanonicalId, scrollRequestSeq, rowIndexByCanonicalId, virtualizer])

  // Detect text selection inside a provision for Text-Selection History filtering
  const handleMouseUp = useCallback(() => {
    const sel = window.getSelection()
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
      setSelectionAction(null)
      return
    }
    const selectedText = sel.toString().trim()
    if (selectedText.length < 3) {
      setSelectionAction(null)
      return
    }

    const range = sel.getRangeAt(0)
    const startEl =
      range.startContainer.nodeType === Node.ELEMENT_NODE
        ? (range.startContainer as Element)
        : range.startContainer.parentElement
    const provisionEl = startEl?.closest('[data-selectable-text]')
    if (!provisionEl) {
      setSelectionAction(null)
      return
    }

    const canonicalId = provisionEl.getAttribute('data-selectable-text')
    if (!canonicalId) {
      setSelectionAction(null)
      return
    }

    const row = rowMap.get(canonicalId)
    const fullText = row?.revision?.text ?? ''
    if (!fullText) {
      setSelectionAction(null)
      return
    }

    // Compute exact character offset inside provisionEl text
    const preRange = range.cloneRange()
    preRange.selectNodeContents(provisionEl)
    preRange.setEnd(range.startContainer, range.startOffset)
    const rawPrefixLen = preRange.toString().length

    // Match accurately inside revision.text (fallback to indexOf if prefix shifted by num label)
    let startOffset = fullText.indexOf(selectedText, Math.max(0, rawPrefixLen - 24))
    if (startOffset === -1) {
      startOffset = fullText.indexOf(selectedText)
    }
    if (startOffset === -1) {
      setSelectionAction(null)
      return
    }

    const rect = range.getBoundingClientRect()
    setSelectionAction({
      canonicalId,
      text: selectedText,
      start: startOffset,
      end: startOffset + selectedText.length,
      top: Math.max(56, rect.top - 40),
      left: Math.min(window.innerWidth - 280, Math.max(16, rect.left)),
    })
  }, [rowMap])

  // Clear floating selection action on scroll
  const handleScroll = useCallback(() => {
    if (selectionAction) setSelectionAction(null)
  }, [selectionAction])

  const activeVersionMeta = useMemo(
    () => bundle.versions.find((v) => v.versionId === activeVersionId),
    [bundle.versions, activeVersionId],
  )

  return (
    <div className="relative flex-1 min-w-0 h-full flex flex-col bg-[var(--bg-surface)]">
      <div
        ref={scrollContainerRef}
        id="statute-scroll-container"
        onMouseUp={handleMouseUp}
        onScroll={handleScroll}
        onMouseLeave={() => useScrubStore.getState().setHoveredNode(null, [])}
        className="flex-1 overflow-y-auto overflow-x-hidden"
      >
        {/* Statute Title Masthead */}
        <header className="max-w-[980px] mx-auto px-5 md:px-10 pt-8 pb-6 border-b border-[var(--border-subtle)]">
          <div className="flex flex-wrap items-center gap-2 mb-2 text-xs font-mono-code text-[var(--ink-muted)]">
            <span className="px-2 py-0.5 rounded bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] text-[var(--ink-primary)] font-semibold">
              {bundle.docNumber || bundle.workId}
            </span>
            {bundle.metadata.typeStatute && (
              <span className="uppercase tracking-wider">{bundle.metadata.typeStatute}</span>
            )}
            {bundle.metadata.administrativeBranch && (
              <>
                <span>·</span>
                <span>{bundle.metadata.administrativeBranch}</span>
              </>
            )}
            {bundle.metadata.dateIssued && (
              <>
                <span>·</span>
                <span>Annettu {bundle.metadata.dateIssued}</span>
              </>
            )}
          </div>

          <h1
            className={`text-[26px] md:text-[30px] font-bold tracking-[-0.02em] leading-[1.2] text-[var(--ink-primary)] m-0 ${
              fontStyle === 'serif' ? 'font-statute-serif' : 'font-statute-sans'
            }`}
          >
            {bundle.title}
          </h1>

          {activeVersionMeta && (
            <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[var(--ink-secondary)]">
              <span>
                Näytettävä versio:{' '}
                <strong className="font-mono-code text-[var(--ink-primary)]">
                  {activeVersionMeta.amendingActLabel ?? activeVersionMeta.versionId}
                </strong>{' '}
                ({activeVersionMeta.dateEntryIntoForce
                  ? `voimaan ${activeVersionMeta.dateEntryIntoForce}`
                  : activeVersionMeta.dateConsolidated})
              </span>
              {activeVersionMeta.editorialNote && (
                <span className="text-[var(--ink-muted)]">
                  {activeVersionMeta.editorialNote}
                </span>
              )}
            </div>
          )}
        </header>

        {/* Empty State (e.g. contentAbsent or 0 changes in Changed-Only compare mode) */}
        {rows.length === 0 ? (
          <div className="max-w-[680px] mx-auto px-6 py-16 text-center">
            <p className="text-sm text-[var(--ink-secondary)] m-0">
              Tässä näkymässä ei ole näytettäviä pykäliä.
            </p>
            <p className="text-xs text-[var(--ink-muted)] mt-1.5 m-0">
              Jos käytät vertailutilan &ldquo;Vain muutokset&rdquo; -suodatinta, valittujen versioiden
              välillä ei havaittu tekstimuutoksia.
            </p>
          </div>
        ) : (
          <div className="max-w-[980px] mx-auto pb-28">
            <div
              style={{
                height: `${virtualizer.getTotalSize()}px`,
                width: '100%',
                position: 'relative',
              }}
            >
              {virtualizer.getVirtualItems().map((virtualRow) => {
                const row = rows[virtualRow.index]
                const isPinnedExact = pinnedNodeId !== null && pinnedNodeId === row.canonicalId
                const isInPinnedScope =
                  pinnedNodeId !== null && row.ancestorChain.includes(pinnedNodeId)

                return (
                  <div
                    key={row.key}
                    data-index={virtualRow.index}
                    ref={virtualizer.measureElement}
                    style={{
                      position: 'absolute',
                      top: 0,
                      left: 0,
                      width: '100%',
                      transform: `translateY(${virtualRow.start}px)`,
                    }}
                  >
                    <ProvisionRow
                      row={row}
                      bundle={bundle}
                      activeVersionId={activeVersionId}
                      showBlameGutter={showBlameGutter}
                      fontStyle={fontStyle}
                      isPinnedExact={isPinnedExact}
                      isInPinnedScope={isInPinnedScope}
                    />
                  </div>
                )
              })}
            </div>
          </div>
        )}
      </div>

      {/* Floating Text-Selection History Action Chip */}
      {selectionAction && (
        <div
          className="fixed z-50"
          style={{ top: `${selectionAction.top}px`, left: `${selectionAction.left}px` }}
        >
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              toggleHistoryDrawer(selectionAction.canonicalId, {
                text: selectionAction.text,
                start: selectionAction.start,
                end: selectionAction.end,
              })
              setSelectionAction(null)
              window.getSelection()?.removeAllRanges()
            }}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium bg-[var(--ink-primary)] text-[var(--bg-surface)] cursor-pointer transition-transform hover:scale-[1.02]"
            style={{ boxShadow: 'var(--shadow-md)' }}
          >
            <History className="w-3.5 h-3.5" />
            <Sparkles className="w-3 h-3" />
            <span>
              Suodata historia: &ldquo;{selectionAction.text.slice(0, 26)}
              {selectionAction.text.length > 26 ? '…' : ''}&rdquo;
            </span>
          </button>
        </div>
      )}
    </div>
  )
}
