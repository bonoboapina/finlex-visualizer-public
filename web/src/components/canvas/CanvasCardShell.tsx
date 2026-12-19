import { BookOpen, CalendarClock, GitCompare, GripHorizontal, X } from 'lucide-react'
import React, { useRef } from 'react'
import { type CanvasCard, useCanvasStore } from '../../store/useCanvasStore'

interface CanvasCardShellProps {
  card: CanvasCard
  isSelected: boolean
  getZoom: () => number
  headerActions?: React.ReactNode
  children: React.ReactNode
}

const KIND_ACCENT: Record<CanvasCard['kind'], { bar: string; icon: React.ReactNode }> = {
  statute: {
    bar: 'var(--accent)',
    icon: <BookOpen className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" />,
  },
  diff: {
    bar: 'var(--diff-mod-bar)',
    icon: <GitCompare className="w-3.5 h-3.5 text-[var(--diff-mod-ink)] shrink-0" />,
  },
  anchor: {
    bar: 'var(--diff-ren-bar)',
    icon: <CalendarClock className="w-3.5 h-3.5 text-[var(--diff-ren-ink)] shrink-0" />,
  },
}

export const CanvasCardShell: React.FC<CanvasCardShellProps> = ({
  card,
  isSelected,
  getZoom,
  headerActions,
  children,
}) => {
  const moveCard = useCanvasStore((s) => s.moveCard)
  const resizeCard = useCanvasStore((s) => s.resizeCard)
  const bringToFront = useCanvasStore((s) => s.bringToFront)
  const removeCard = useCanvasStore((s) => s.removeCard)

  const dragOriginRef = useRef<{
    pointerX: number
    pointerY: number
    cardX: number
    cardY: number
  } | null>(null)

  const resizeOriginRef = useRef<{
    pointerX: number
    pointerY: number
    width: number
    height: number
  } | null>(null)

  const handleHeaderPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button, select, input, a')) return
    e.stopPropagation()
    e.currentTarget.setPointerCapture(e.pointerId)
    bringToFront(card.id)
    dragOriginRef.current = {
      pointerX: e.clientX,
      pointerY: e.clientY,
      cardX: card.x,
      cardY: card.y,
    }
  }

  const handleHeaderPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const origin = dragOriginRef.current
    if (!origin) return
    e.stopPropagation()
    const zoom = Math.max(0.15, getZoom())
    const dx = (e.clientX - origin.pointerX) / zoom
    const dy = (e.clientY - origin.pointerY) / zoom
    moveCard(card.id, Math.round(origin.cardX + dx), Math.round(origin.cardY + dy))
  }

  const handleHeaderPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragOriginRef.current) {
      e.stopPropagation()
      dragOriginRef.current = null
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId)
      }
    }
  }

  const handleResizePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation()
    e.currentTarget.setPointerCapture(e.pointerId)
    bringToFront(card.id)
    resizeOriginRef.current = {
      pointerX: e.clientX,
      pointerY: e.clientY,
      width: card.width,
      height: card.height,
    }
  }

  const handleResizePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const origin = resizeOriginRef.current
    if (!origin) return
    e.stopPropagation()
    const zoom = Math.max(0.15, getZoom())
    const dw = (e.clientX - origin.pointerX) / zoom
    const dh = (e.clientY - origin.pointerY) / zoom
    resizeCard(card.id, Math.round(origin.width + dw), Math.round(origin.height + dh))
  }

  const handleResizePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (resizeOriginRef.current) {
      e.stopPropagation()
      resizeOriginRef.current = null
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId)
      }
    }
  }

  const accent = KIND_ACCENT[card.kind]

  return (
    <section
      data-canvas-card-id={card.id}
      data-canvas-card-kind={card.kind}
      onPointerDown={(e) => {
        e.stopPropagation()
        bringToFront(card.id)
      }}
      style={{
        position: 'absolute',
        left: 0,
        top: 0,
        transform: `translate3d(${card.x}px, ${card.y}px, 0)`,
        width: `${card.width}px`,
        height: `${card.height}px`,
        zIndex: card.zIndex,
        boxShadow: isSelected ? 'var(--shadow-lg)' : 'var(--shadow-md)',
      }}
      className={`flex flex-col rounded-xl border bg-[var(--bg-surface)] overflow-hidden transition-shadow ${
        isSelected ? 'border-[var(--border-accent)]' : 'border-[var(--border-strong)]'
      }`}
    >
      {/* Top 3px Kind Accent Hairline */}
      <div className="h-[3px] w-full shrink-0" style={{ backgroundColor: accent.bar }} />

      {/* Draggable Card Header */}
      <div
        onPointerDown={handleHeaderPointerDown}
        onPointerMove={handleHeaderPointerMove}
        onPointerUp={handleHeaderPointerUp}
        onPointerCancel={handleHeaderPointerUp}
        className="flex items-center justify-between gap-2 px-3 py-2 border-b border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] cursor-grab active:cursor-grabbing select-none shrink-0"
      >
        <div className="flex items-center gap-2 min-w-0">
          <GripHorizontal className="w-3.5 h-3.5 text-[var(--ink-faint)] shrink-0" />
          {accent.icon}
          <div className="min-w-0">
            <div className="text-xs font-semibold text-[var(--ink-primary)] truncate">
              {card.title}
            </div>
            {card.subtitle && (
              <div className="font-mono-code text-[10px] text-[var(--ink-muted)] truncate">
                {card.subtitle}
              </div>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {headerActions}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation()
              removeCard(card.id)
            }}
            className="p-1 rounded text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
            title="Poista kortti kankaalta"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Card Scrollable Interactive Body (allows native text selection & inner scroll) */}
      <div
        data-canvas-scrollable="true"
        className="flex-1 min-h-0 flex flex-col overflow-hidden bg-[var(--bg-surface)]"
      >
        {children}
      </div>

      {/* Bottom-Right Resize Handle */}
      <div
        onPointerDown={handleResizePointerDown}
        onPointerMove={handleResizePointerMove}
        onPointerUp={handleResizePointerUp}
        onPointerCancel={handleResizePointerUp}
        title="Muuta kortin kokoa"
        className="absolute right-0 bottom-0 w-4 h-4 cursor-nwse-resize flex items-end justify-end p-1 select-none opacity-50 hover:opacity-100"
      >
        <svg width="8" height="8" viewBox="0 0 8 8" className="text-[var(--ink-muted)]">
          <path d="M7 1L1 7M7 4.5L4.5 7" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
        </svg>
      </div>
    </section>
  )
}
