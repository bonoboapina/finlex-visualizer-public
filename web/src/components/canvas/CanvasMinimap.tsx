import React, { useRef } from 'react'
import { type CameraState, type CanvasCard, useCanvasStore } from '../../store/useCanvasStore'

interface CanvasMinimapProps {
  cards: CanvasCard[]
  camera: CameraState
  viewportWidth: number
  viewportHeight: number
}

const MINI_W = 176
const MINI_H = 112

export const CanvasMinimap: React.FC<CanvasMinimapProps> = ({
  cards,
  camera,
  viewportWidth,
  viewportHeight,
}) => {
  const animateCameraTo = useCanvasStore((s) => s.animateCameraTo)
  const containerRef = useRef<HTMLDivElement>(null)

  if (cards.length === 0 || viewportWidth <= 0 || viewportHeight <= 0) return null

  const vpLeft = -camera.x / camera.zoom
  const vpTop = -camera.y / camera.zoom
  const vpW = viewportWidth / camera.zoom
  const vpH = viewportHeight / camera.zoom

  let minX = vpLeft
  let minY = vpTop
  let maxX = vpLeft + vpW
  let maxY = vpTop + vpH

  for (const c of cards) {
    minX = Math.min(minX, c.x)
    minY = Math.min(minY, c.y)
    maxX = Math.max(maxX, c.x + c.width)
    maxY = Math.max(maxY, c.y + c.height)
  }

  const pad = 120
  minX -= pad
  minY -= pad
  maxX += pad
  maxY += pad

  const worldW = Math.max(1, maxX - minX)
  const worldH = Math.max(1, maxY - minY)
  const scale = Math.min((MINI_W - 12) / worldW, (MINI_H - 12) / worldH)
  const offsetX = (MINI_W - worldW * scale) / 2
  const offsetY = (MINI_H - worldH * scale) / 2

  const toMiniX = (wx: number) => offsetX + (wx - minX) * scale
  const toMiniY = (wy: number) => offsetY + (wy - minY) * scale

  const panToPointer = (clientX: number, clientY: number) => {
    const rect = containerRef.current?.getBoundingClientRect()
    if (!rect) return
    const mx = clientX - rect.left
    const my = clientY - rect.top
    const wx = (mx - offsetX) / scale + minX
    const wy = (my - offsetY) / scale + minY
    animateCameraTo({
      x: Math.round(viewportWidth / 2 - wx * camera.zoom),
      y: Math.round(viewportHeight / 2 - wy * camera.zoom),
      zoom: camera.zoom,
    })
  }

  return (
    <div
      ref={containerRef}
      id="canvas-minimap"
      onPointerDown={(e) => {
        e.stopPropagation()
        panToPointer(e.clientX, e.clientY)
      }}
      style={{ width: MINI_W, height: MINI_H, boxShadow: 'var(--shadow-md)' }}
      className="fixed right-4 bottom-4 z-30 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)]/95 backdrop-blur-xs overflow-hidden cursor-crosshair select-none"
      title="Klikkaa karttaa siirtyäksesi"
    >
      <svg width={MINI_W} height={MINI_H}>
        {cards.map((c) => (
          <rect
            key={c.id}
            x={toMiniX(c.x)}
            y={toMiniY(c.y)}
            width={Math.max(4, c.width * scale)}
            height={Math.max(4, c.height * scale)}
            rx={2}
            fill={
              c.kind === 'statute'
                ? 'var(--accent)'
                : c.kind === 'diff'
                  ? 'var(--diff-mod-bar)'
                  : 'var(--diff-ren-bar)'
            }
            fillOpacity={0.65}
          />
        ))}
        {/* Live Viewport Frame */}
        <rect
          x={toMiniX(vpLeft)}
          y={toMiniY(vpTop)}
          width={Math.max(8, vpW * scale)}
          height={Math.max(8, vpH * scale)}
          rx={2}
          fill="var(--accent-soft)"
          fillOpacity={0.22}
          stroke="var(--ink-primary)"
          strokeWidth={1.2}
        />
      </svg>
    </div>
  )
}
