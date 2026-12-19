import {
  BookPlus,
  Check,
  GitBranchPlus,
  LayoutGrid,
  Maximize2,
  Minus,
  Plus,
  RotateCcw,
  Share2,
} from 'lucide-react'
import React, { useCallback, useEffect, useRef, useState } from 'react'
import { formatCanonicalLabel } from '../../lib/astHelpers'
import { parseAknHref } from '../../lib/diffHelpers'
import { useAppStore } from '../../store/useAppStore'
import {
  type CameraState,
  encodeCanvasHash,
  hydrateCanvasPersistence,
  useCanvasStore,
} from '../../store/useCanvasStore'
import { AnchorCardBody } from './AnchorCardBody'
import { BezierEdgeLayer } from './BezierEdgeLayer'
import { CanvasCardShell } from './CanvasCardShell'
import { CanvasMinimap } from './CanvasMinimap'
import { DiffCardBody } from './DiffCardBody'
import { StatuteCardBody } from './StatuteCardBody'

const MIN_ZOOM = 0.25
const MAX_ZOOM = 1.75

export const SpatialCanvas: React.FC = () => {
  const bundle = useAppStore((s) => s.bundle)
  const catalog = useAppStore((s) => s.catalog)
  const activeVersionId = useAppStore((s) => s.activeVersionId)

  const cards = useCanvasStore((s) => s.cards)
  const edges = useCanvasStore((s) => s.edges)
  const selectedCardId = useCanvasStore((s) => s.selectedCardId)
  const cameraTarget = useCanvasStore((s) => s.cameraTarget)
  const cameraSnapshot = useCanvasStore((s) => s.cameraSnapshot)

  const ensurePrimaryStatuteCard = useCanvasStore((s) => s.ensurePrimaryStatuteCard)
  const spawnDiffCard = useCanvasStore((s) => s.spawnDiffCard)
  const spawnStatuteRefCard = useCanvasStore((s) => s.spawnStatuteRefCard)
  const autoLayoutCards = useCanvasStore((s) => s.autoLayoutCards)
  const clearSecondaryCards = useCanvasStore((s) => s.clearSecondaryCards)
  const setSelectedCard = useCanvasStore((s) => s.setSelectedCard)
  const setCameraSnapshot = useCanvasStore((s) => s.setCameraSnapshot)
  const animateCameraTo = useCanvasStore((s) => s.animateCameraTo)
  const fitAllCards = useCanvasStore((s) => s.fitAllCards)

  const viewportRef = useRef<HTMLDivElement>(null)
  const worldRef = useRef<HTMLDivElement>(null)

  const [viewportSize, setViewportSize] = useState({ w: 1200, h: 760 })
  const [spacePressed, setSpacePressed] = useState(false)
  const [isPanning, setIsPanning] = useState(false)
  const [copiedLink, setCopiedLink] = useState(false)
  const hydratedRef = useRef(false)

  // Live mutable camera & physics refs for 60fps damped inertia without React re-renders
  const camRef = useRef<CameraState>({ ...cameraSnapshot })
  const velRef = useRef({ vx: 0, vy: 0 })
  const targetRef = useRef<CameraState | null>(null)
  const dragPanRef = useRef<{
    pointerX: number
    pointerY: number
    startX: number
    startY: number
    lastX: number
    lastY: number
    lastTime: number
  } | null>(null)
  const rafRef = useRef<number | null>(null)
  const lastSyncRef = useRef(0)

  const applyTransform = useCallback(
    (forceSnapshot = false) => {
      const world = worldRef.current
      if (world) {
        const { x, y, zoom } = camRef.current
        world.style.transform = `translate3d(${x.toFixed(2)}px, ${y.toFixed(2)}px, 0) scale(${zoom.toFixed(4)})`
      }
      const now = performance.now()
      if (forceSnapshot || now - lastSyncRef.current > 64) {
        lastSyncRef.current = now
        setCameraSnapshot({ ...camRef.current })
      }
    },
    [setCameraSnapshot],
  )

  // Start / ensure RAF loop for damped inertia and animated camera targets
  const ensureLoop = useCallback(() => {
    if (rafRef.current !== null) return
    const tick = () => {
      let active = false
      const target = targetRef.current
      if (target) {
        const ease = 0.2
        const dx = target.x - camRef.current.x
        const dy = target.y - camRef.current.y
        const dz = target.zoom - camRef.current.zoom
        if (Math.abs(dx) < 0.4 && Math.abs(dy) < 0.4 && Math.abs(dz) < 0.001) {
          camRef.current = { ...target }
          targetRef.current = null
          applyTransform(true)
        } else {
          camRef.current.x += dx * ease
          camRef.current.y += dy * ease
          camRef.current.zoom += dz * ease
          applyTransform(false)
          active = true
        }
      } else if (!dragPanRef.current) {
        const { vx, vy } = velRef.current
        if (Math.abs(vx) > 0.15 || Math.abs(vy) > 0.15) {
          camRef.current.x += vx
          camRef.current.y += vy
          velRef.current.vx *= 0.89
          velRef.current.vy *= 0.89
          applyTransform(false)
          active = true
        } else if (vx !== 0 || vy !== 0) {
          velRef.current.vx = 0
          velRef.current.vy = 0
          applyTransform(true)
        }
      }

      if (active) {
        rafRef.current = requestAnimationFrame(tick)
      } else {
        rafRef.current = null
      }
    }
    rafRef.current = requestAnimationFrame(tick)
  }, [applyTransform])

  // Hydrate persisted canvas layout/camera once on mount and apply DOM transform
  useEffect(() => {
    if (!hydratedRef.current) {
      hydratedRef.current = true
      if (useCanvasStore.getState().cards.length === 0) {
        hydrateCanvasPersistence()
      }
      camRef.current = { ...useCanvasStore.getState().cameraSnapshot }
    }
    applyTransform(true)
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current)
    }
  }, [applyTransform])

  // Track viewport size
  useEffect(() => {
    const el = viewportRef.current
    if (!el) return
    const update = () => setViewportSize({ w: el.clientWidth, h: el.clientHeight })
    update()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // Ensure a primary statute card exists only if canvas is still empty after hydration
  useEffect(() => {
    if (bundle && useCanvasStore.getState().cards.length === 0) {
      ensurePrimaryStatuteCard(
        bundle.workId,
        bundle.title,
        bundle.docNumber,
        activeVersionId ?? undefined,
      )
    }
  }, [bundle, activeVersionId, ensurePrimaryStatuteCard])

  // Consume store camera target animations (e.g. fitAllCards / minimap click)
  useEffect(() => {
    if (!cameraTarget) return
    velRef.current = { vx: 0, vy: 0 }
    targetRef.current = {
      x: cameraTarget.x,
      y: cameraTarget.y,
      zoom: cameraTarget.zoom,
    }
    ensureLoop()
  }, [cameraTarget, ensureLoop])

  // Keyboard shortcuts: Space to pan anywhere, F to Fit All
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      const inInput =
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.isContentEditable
      if (inInput) return

      if (e.code === 'Space' && !e.repeat) {
        e.preventDefault()
        setSpacePressed(true)
      } else if (e.key.toLowerCase() === 'f' && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault()
        const el = viewportRef.current
        if (el) fitAllCards(el.clientWidth, el.clientHeight)
      }
    }
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') setSpacePressed(false)
    }
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
    }
  }, [fitAllCards])

  // Non-passive wheel listener for smooth trackpad pinch-zoom & background pan
  useEffect(() => {
    const el = viewportRef.current
    if (!el) return

    const onWheel = (e: WheelEvent) => {
      const targetEl = e.target as HTMLElement | null
      const insideCardScroll = Boolean(targetEl?.closest('[data-canvas-scrollable="true"]'))

      // Trackpad pinch (ctrlKey) or Meta+Wheel -> cursor-centered zoom
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault()
        targetRef.current = null
        velRef.current = { vx: 0, vy: 0 }

        const rect = el.getBoundingClientRect()
        const cx = e.clientX - rect.left
        const cy = e.clientY - rect.top
        const oldZoom = camRef.current.zoom
        const zoomFactor = Math.exp(-e.deltaY * 0.0045)
        const nextZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, oldZoom * zoomFactor))
        const ratio = nextZoom / oldZoom

        camRef.current = {
          x: cx - (cx - camRef.current.x) * ratio,
          y: cy - (cy - camRef.current.y) * ratio,
          zoom: nextZoom,
        }
        applyTransform(false)
        return
      }

      // If pointer is inside a scrollable card body, let native scroll happen!
      if (insideCardScroll) return

      // Otherwise two-finger scroll pans the spatial canvas smoothly
      e.preventDefault()
      targetRef.current = null
      velRef.current = { vx: 0, vy: 0 }
      camRef.current.x -= e.deltaX
      camRef.current.y -= e.deltaY
      applyTransform(false)
    }

    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [applyTransform])

  const handleBackgroundPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    // Allow left-click on canvas background, middle-click anywhere, or Space+click
    const isMiddle = e.button === 1
    if (!isMiddle && e.button !== 0) return
    if (!spacePressed && !isMiddle && (e.target as HTMLElement).closest('[data-canvas-card-id]')) {
      return
    }

    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    targetRef.current = null
    velRef.current = { vx: 0, vy: 0 }
    setSelectedCard(null)
    setIsPanning(true)

    dragPanRef.current = {
      pointerX: e.clientX,
      pointerY: e.clientY,
      startX: camRef.current.x,
      startY: camRef.current.y,
      lastX: e.clientX,
      lastY: e.clientY,
      lastTime: performance.now(),
    }
  }

  const handleBackgroundPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragPanRef.current
    if (!drag) return
    const now = performance.now()
    const dt = Math.max(8, now - drag.lastTime)
    const instVx = ((e.clientX - drag.lastX) / dt) * 16
    const instVy = ((e.clientY - drag.lastY) / dt) * 16
    velRef.current = {
      vx: velRef.current.vx * 0.4 + instVx * 0.6,
      vy: velRef.current.vy * 0.4 + instVy * 0.6,
    }
    drag.lastX = e.clientX
    drag.lastY = e.clientY
    drag.lastTime = now

    camRef.current.x = drag.startX + (e.clientX - drag.pointerX)
    camRef.current.y = drag.startY + (e.clientY - drag.pointerY)
    applyTransform(false)
  }

  const handleBackgroundPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragPanRef.current) return
    dragPanRef.current = null
    setIsPanning(false)
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId)
    }
    // Kick off damped inertia glide
    ensureLoop()
  }

  const zoomBy = (factor: number) => {
    const el = viewportRef.current
    if (!el) return
    const cx = el.clientWidth / 2
    const cy = el.clientHeight / 2
    const oldZoom = camRef.current.zoom
    const nextZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, oldZoom * factor))
    const ratio = nextZoom / oldZoom
    animateCameraTo({
      x: Math.round(cx - (cx - camRef.current.x) * ratio),
      y: Math.round(cy - (cy - camRef.current.y) * ratio),
      zoom: nextZoom,
    })
  }

  // Quick-spawn highest-churn provision of active act as a tear-off diff card
  const handleQuickTearMostAmended = () => {
    if (!bundle) return
    const primaryId = ensurePrimaryStatuteCard(
      bundle.workId,
      bundle.title,
      bundle.docNumber,
      activeVersionId ?? undefined,
    )
    const existingDiffIds = new Set(
      cards.filter((c) => c.kind === 'diff').map((c) => c.canonicalId),
    )

    const ranked = Object.values(bundle.nodes)
      .filter(
        (tl) =>
          !existingDiffIds.has(tl.canonicalId) &&
          (tl.nodeType === 'subsection' || tl.nodeType === 'paragraph' || tl.nodeType === 'section') &&
          tl.revisions.length > 1 &&
          tl.revisions.some((r) => r.text.length > 30),
      )
      .sort((a, b) => b.revisions.length - a.revisions.length)

    const best = ranked[0]
    if (!best) return
    const latest = best.revisions[best.revisions.length - 1]
    const readable = formatCanonicalLabel(best.canonicalId)
    spawnDiffCard({
      sourceCardId: primaryId,
      workId: bundle.workId,
      actTitle: bundle.title,
      actDocNumber: bundle.docNumber,
      canonicalId: best.canonicalId,
      provisionLabel: latest.heading ? `${readable} · ${latest.heading}` : readable,
      sourceVersionId: activeVersionId ?? undefined,
      mode: 'unified',
    })
    setTimeout(() => {
      const el = viewportRef.current
      if (el) fitAllCards(el.clientWidth, el.clientHeight)
    }, 30)
  }

  // Quick-spawn a cross-referenced statute present in the loaded catalog
  const handleQuickSpawnReferencedAct = () => {
    if (!bundle) return
    const primaryId = ensurePrimaryStatuteCard(
      bundle.workId,
      bundle.title,
      bundle.docNumber,
      activeVersionId ?? undefined,
    )
    const openWorkIds = new Set(cards.filter((c) => c.kind === 'statute').map((c) => c.workId))
    const catalogByWorkId = new Map(catalog.map((c) => [c.workId, c]))

    // Search active bundle refs for a statute in our local catalog that isn't open yet
    let foundEntry: (typeof catalog)[number] | null = null
    let foundLabel = ''
    let foundFragment: string | undefined

    outer: for (const tl of Object.values(bundle.nodes)) {
      const latest = tl.revisions[tl.revisions.length - 1]
      if (!latest) continue
      for (const ref of latest.refs) {
        const parsed = parseAknHref(ref.href)
        if (parsed.kind === 'statute' && parsed.workId && !openWorkIds.has(parsed.workId)) {
          const entry = catalogByWorkId.get(parsed.workId)
          if (entry) {
            foundEntry = entry
            foundLabel = `Viittaus ${ref.text || entry.docNumber}`
            foundFragment = parsed.fragment
            break outer
          }
        }
      }
    }

    // Fallback to another act in catalog if no direct ref found
    if (!foundEntry) {
      foundEntry = catalog.find((c) => !openWorkIds.has(c.workId)) ?? null
      foundLabel = foundEntry ? `Vertailulaki ${foundEntry.docNumber}` : ''
    }

    if (!foundEntry) return

    spawnStatuteRefCard({
      sourceCardId: primaryId,
      workId: foundEntry.workId,
      title: foundEntry.title,
      docNumber: foundEntry.docNumber,
      focusCanonicalId: foundFragment,
      edgeLabel: foundLabel,
    })

    setTimeout(() => {
      const el = viewportRef.current
      if (el) fitAllCards(el.clientWidth, el.clientHeight)
    }, 30)
  }

  const getZoom = useCallback(() => camRef.current.zoom, [])

  return (
    <div
      ref={viewportRef}
      id="spatial-canvas-viewport"
      onPointerDown={handleBackgroundPointerDown}
      onPointerMove={handleBackgroundPointerMove}
      onPointerUp={handleBackgroundPointerUp}
      onPointerCancel={handleBackgroundPointerUp}
      className={`relative flex-1 min-w-0 h-full overflow-hidden bg-[var(--bg-canvas)] ${
        isPanning
          ? 'cursor-grabbing'
          : spacePressed
            ? 'cursor-grab'
            : 'cursor-default'
      }`}
      style={{
        backgroundImage:
          'radial-gradient(ellipse at 50% 40%, transparent 0%, rgba(0,0,0,0.035) 100%)',
      }}
    >
      {/* Top Floating Canvas Toolbar */}
      <div
        id="canvas-action-bar"
        onPointerDown={(e) => e.stopPropagation()}
        style={{ boxShadow: 'var(--shadow-md)' }}
        className="fixed top-[60px] left-1/2 -translate-x-1/2 z-30 flex items-center gap-1.5 px-2 py-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)]/95 backdrop-blur-xs text-xs select-none"
      >
        <button
          type="button"
          id="canvas-spawn-diff-btn"
          onClick={handleQuickTearMostAmended}
          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg font-medium text-[var(--ink-primary)] hover:bg-[var(--bg-hover)] transition-colors cursor-pointer"
          title="Irrota aktiivisen lain muutetuin pykälä vertailukortiksi"
        >
          <GitBranchPlus className="w-3.5 h-3.5 text-[var(--diff-mod-ink)]" />
          <span>Irrota muutetuin pykälä</span>
        </button>

        <div className="w-px h-4 bg-[var(--border-subtle)]" />

        <button
          type="button"
          id="canvas-spawn-ref-btn"
          onClick={handleQuickSpawnReferencedAct}
          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg font-medium text-[var(--ink-primary)] hover:bg-[var(--bg-hover)] transition-colors cursor-pointer"
          title="Lisää viitattu säädös linkitetyksi kortiksi kankaalle"
        >
          <BookPlus className="w-3.5 h-3.5 text-[var(--accent)]" />
          <span>Lisää viitattu laki</span>
        </button>

        <div className="w-px h-4 bg-[var(--border-subtle)]" />

        <button
          type="button"
          id="canvas-auto-layout-btn"
          onClick={() => {
            autoLayoutCards()
            setTimeout(() => {
              const el = viewportRef.current
              if (el) fitAllCards(el.clientWidth, el.clientHeight)
            }, 20)
          }}
          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg font-medium text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-hover)] transition-colors cursor-pointer"
          title="Järjestä kortit automaattisesti ja sovita näkymään"
        >
          <LayoutGrid className="w-3.5 h-3.5" />
          <span>Järjestä</span>
        </button>

        <button
          type="button"
          id="canvas-copy-link-btn"
          onClick={() => {
            const hash = encodeCanvasHash()
            window.history.replaceState(
              null,
              '',
              `${window.location.pathname}${window.location.search}${hash}`,
            )
            const shareUrl = window.location.href
            const onCopied = () => {
              setCopiedLink(true)
              window.setTimeout(() => setCopiedLink(false), 1800)
            }
            if (navigator.clipboard?.writeText) {
              navigator.clipboard.writeText(shareUrl).then(onCopied).catch(onCopied)
            } else {
              onCopied()
            }
          }}
          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg font-medium text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-hover)] transition-colors cursor-pointer"
          title="Tallenna ja kopioi jaettava linkki nykyiseen kangasnäkymään"
        >
          {copiedLink ? (
            <>
              <Check className="w-3.5 h-3.5 text-[var(--diff-ins-ink)]" />
              <span className="text-[var(--diff-ins-ink)]">Kopioitu!</span>
            </>
          ) : (
            <>
              <Share2 className="w-3.5 h-3.5" />
              <span>Kopioi linkki</span>
            </>
          )}
        </button>

        {cards.length > 1 && (
          <button
            type="button"
            id="canvas-reset-cards-btn"
            onClick={() => {
              clearSecondaryCards()
              animateCameraTo({ x: 60, y: 40, zoom: 0.92 })
            }}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[var(--ink-muted)] hover:text-[var(--diff-del-ink)] hover:bg-[var(--diff-del-bg-soft)] transition-colors cursor-pointer"
            title="Poista lisäkortit"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {/* GPU-Accelerated World Layer: translate3d(x, y, 0) scale(z) */}
      <div
        ref={worldRef}
        id="spatial-canvas-world"
        style={{
          position: 'absolute',
          left: 0,
          top: 0,
          transformOrigin: '0 0',
          willChange: 'transform',
        }}
      >
        <BezierEdgeLayer cards={cards} edges={edges} />

        {cards.map((card) => (
          <CanvasCardShell
            key={card.id}
            card={card}
            isSelected={selectedCardId === card.id}
            getZoom={getZoom}
          >
            {card.kind === 'statute' && <StatuteCardBody card={card} />}
            {card.kind === 'diff' && <DiffCardBody card={card} />}
            {card.kind === 'anchor' && <AnchorCardBody card={card} />}
          </CanvasCardShell>
        ))}
      </div>

      {/* Bottom-Left Zoom & Fit Camera HUD */}
      <div
        id="canvas-zoom-hud"
        onPointerDown={(e) => e.stopPropagation()}
        style={{ boxShadow: 'var(--shadow-md)' }}
        className="fixed left-4 bottom-4 z-30 flex items-center gap-1 px-2 py-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)]/95 backdrop-blur-xs text-xs select-none"
      >
        <button
          type="button"
          id="canvas-zoom-out-btn"
          onClick={() => zoomBy(0.84)}
          className="p-1 rounded text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
          title="Loitonna"
        >
          <Minus className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          id="canvas-zoom-reset-btn"
          onClick={() => animateCameraTo({ x: 60, y: 40, zoom: 1 })}
          className="font-mono-code text-[11px] font-medium px-1.5 py-0.5 rounded text-[var(--ink-primary)] hover:bg-[var(--bg-hover)] min-w-[46px] text-center cursor-pointer"
          title="Palauta 100 % zoom"
        >
          {Math.round(cameraSnapshot.zoom * 100)}%
        </button>
        <button
          type="button"
          id="canvas-zoom-in-btn"
          onClick={() => zoomBy(1.18)}
          className="p-1 rounded text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
          title="Lähennä"
        >
          <Plus className="w-3.5 h-3.5" />
        </button>

        <div className="w-px h-4 bg-[var(--border-subtle)] mx-0.5" />

        <button
          type="button"
          id="canvas-fit-btn"
          onClick={() => fitAllCards(viewportSize.w, viewportSize.h)}
          className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
          title="Sovita kaikki kortit näkymään (F)"
        >
          <Maximize2 className="w-3 h-3" />
          <span>Sovita</span>
        </button>

        <span className="hidden md:inline text-[10px] font-mono-code text-[var(--ink-faint)] pl-1.5 border-l border-[var(--border-subtle)]">
          Vedä taustaa: panoroi · Ctrl+rulla: zoom
        </span>
      </div>

      {/* Bottom-Right Interactive Minimap */}
      <CanvasMinimap
        cards={cards}
        camera={cameraSnapshot}
        viewportWidth={viewportSize.w}
        viewportHeight={viewportSize.h}
      />
    </div>
  )
}
