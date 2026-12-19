import React from 'react'
import type { CanvasCard, CanvasEdge, CanvasEdgeKind } from '../../store/useCanvasStore'

interface BezierEdgeLayerProps {
  cards: CanvasCard[]
  edges: CanvasEdge[]
}

const EDGE_COLORS: Record<CanvasEdgeKind, string> = {
  diff: 'var(--diff-mod-bar)',
  reference: 'var(--accent)',
  entryIntoForce: 'var(--diff-ren-bar)',
}

function computePortEndpoints(from: CanvasCard, to: CanvasCard) {
  const fromCx = from.x + from.width / 2
  const fromCy = from.y + from.height / 2
  const toCx = to.x + to.width / 2
  const toCy = to.y + to.height / 2

  const dx = toCx - fromCx
  const dy = toCy - fromCy

  // Prefer horizontal ports unless cards are predominantly stacked vertically
  if (Math.abs(dx) >= Math.abs(dy) * 0.45) {
    if (dx >= 0) {
      const x1 = from.x + from.width
      const y1 = from.y + Math.min(from.height * 0.36, 180)
      const x2 = to.x
      const y2 = to.y + Math.min(to.height * 0.32, 120)
      const bend = Math.max(60, Math.min(220, Math.abs(x2 - x1) * 0.48))
      return {
        x1,
        y1,
        cx1: x1 + bend,
        cy1: y1,
        cx2: x2 - bend,
        cy2: y2,
        x2,
        y2,
      }
    } else {
      const x1 = from.x
      const y1 = from.y + Math.min(from.height * 0.36, 180)
      const x2 = to.x + to.width
      const y2 = to.y + Math.min(to.height * 0.32, 120)
      const bend = Math.max(60, Math.min(220, Math.abs(x2 - x1) * 0.48))
      return {
        x1,
        y1,
        cx1: x1 - bend,
        cy1: y1,
        cx2: x2 + bend,
        cy2: y2,
        x2,
        y2,
      }
    }
  } else {
    if (dy >= 0) {
      const x1 = fromCx
      const y1 = from.y + from.height
      const x2 = toCx
      const y2 = to.y
      const bend = Math.max(50, Math.min(180, Math.abs(y2 - y1) * 0.48))
      return {
        x1,
        y1,
        cx1: x1,
        cy1: y1 + bend,
        cx2: x2,
        cy2: y2 - bend,
        x2,
        y2,
      }
    } else {
      const x1 = fromCx
      const y1 = from.y
      const x2 = toCx
      const y2 = to.y + to.height
      const bend = Math.max(50, Math.min(180, Math.abs(y2 - y1) * 0.48))
      return {
        x1,
        y1,
        cx1: x1,
        cy1: y1 - bend,
        cx2: x2,
        cy2: y2 + bend,
        x2,
        y2,
      }
    }
  }
}

function cubicMidpoint(
  x1: number,
  y1: number,
  cx1: number,
  cy1: number,
  cx2: number,
  cy2: number,
  x2: number,
  y2: number,
) {
  // B(0.5) = 0.125*P0 + 0.375*P1 + 0.375*P2 + 0.125*P3
  return {
    mx: 0.125 * x1 + 0.375 * cx1 + 0.375 * cx2 + 0.125 * x2,
    my: 0.125 * y1 + 0.375 * cy1 + 0.375 * cy2 + 0.125 * y2,
  }
}

export const BezierEdgeLayer: React.FC<BezierEdgeLayerProps> = ({ cards, edges }) => {
  if (edges.length === 0) return null
  const cardMap = new Map(cards.map((c) => [c.id, c]))

  return (
    <svg
      aria-hidden="true"
      style={{
        position: 'absolute',
        left: 0,
        top: 0,
        width: 1,
        height: 1,
        overflow: 'visible',
        pointerEvents: 'none',
        zIndex: 5,
      }}
    >
      <defs>
        <marker
          id="arrow-reference"
          viewBox="0 0 10 10"
          refX="8"
          refY="5"
          markerWidth="7"
          markerHeight="7"
          orient="auto-start-reverse"
        >
          <path d="M 0 1.5 L 9 5 L 0 8.5 z" fill="var(--accent)" />
        </marker>
        <marker
          id="arrow-diff"
          viewBox="0 0 10 10"
          refX="8"
          refY="5"
          markerWidth="7"
          markerHeight="7"
          orient="auto-start-reverse"
        >
          <path d="M 0 1.5 L 9 5 L 0 8.5 z" fill="var(--diff-mod-bar)" />
        </marker>
        <marker
          id="arrow-entryIntoForce"
          viewBox="0 0 10 10"
          refX="8"
          refY="5"
          markerWidth="7"
          markerHeight="7"
          orient="auto-start-reverse"
        >
          <path d="M 0 1.5 L 9 5 L 0 8.5 z" fill="var(--diff-ren-bar)" />
        </marker>
      </defs>

      {edges.map((edge) => {
        const from = cardMap.get(edge.fromCardId)
        const to = cardMap.get(edge.toCardId)
        if (!from || !to) return null

        const { x1, y1, cx1, cy1, cx2, cy2, x2, y2 } = computePortEndpoints(from, to)
        const d = `M ${x1} ${y1} C ${cx1} ${cy1}, ${cx2} ${cy2}, ${x2} ${y2}`
        const { mx, my } = cubicMidpoint(x1, y1, cx1, cy1, cx2, cy2, x2, y2)
        const stroke = EDGE_COLORS[edge.kind]
        const labelText = edge.label.length > 34 ? `${edge.label.slice(0, 33)}…` : edge.label
        const pillWidth = Math.max(76, labelText.length * 6.4 + 18)

        return (
          <g key={edge.id}>
            {/* Subtle halo for readability when crossing over canvas */}
            <path
              d={d}
              fill="none"
              stroke="var(--bg-canvas)"
              strokeWidth={5.5}
              strokeOpacity={0.85}
            />
            <path
              d={d}
              fill="none"
              stroke={stroke}
              strokeWidth={2}
              strokeDasharray={edge.kind === 'entryIntoForce' ? '6 4' : undefined}
              markerEnd={`url(#arrow-${edge.kind})`}
            />
            <circle cx={x1} cy={y1} r={4} fill={stroke} />

            {/* Midpoint label pill */}
            <g transform={`translate(${mx}, ${my})`}>
              <rect
                x={-pillWidth / 2}
                y={-11}
                width={pillWidth}
                height={22}
                rx={11}
                fill="var(--bg-surface-elevated)"
                stroke={stroke}
                strokeWidth={1}
              />
              <text
                x={0}
                y={3.5}
                textAnchor="middle"
                fill="var(--ink-primary)"
                style={{
                  fontFamily: 'var(--font-mono)',
                  fontSize: '10px',
                  fontWeight: 500,
                }}
              >
                {labelText}
              </text>
            </g>
          </g>
        )
      })}
    </svg>
  )
}
