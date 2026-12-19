import { ExternalLink } from 'lucide-react'
import React from 'react'
import { parseAknHref } from '../../lib/diffHelpers'
import { useAppStore } from '../../store/useAppStore'
import type { AnchorCanvasCard } from '../../store/useCanvasStore'

export const AnchorCardBody: React.FC<{ card: AnchorCanvasCard }> = ({ card }) => {
  const fontStyle = useAppStore((s) => s.fontStyle)

  return (
    <div
      className={`flex-1 overflow-y-auto p-3.5 space-y-3 ${
        fontStyle === 'serif' ? 'font-statute-serif' : 'font-statute-sans'
      }`}
    >
      {card.heading && (
        <div className="text-sm font-semibold text-[var(--ink-primary)]">{card.heading}</div>
      )}
      <p className="m-0 text-[13.5px] leading-[1.6] whitespace-pre-wrap text-[var(--ink-primary)]">
        {card.text}
      </p>
      {card.refs.length > 0 && (
        <div className="pt-2 border-t border-[var(--border-subtle)] flex flex-wrap gap-1.5 font-sans">
          {card.refs.map((r, i) => {
            const parsed = parseAknHref(r.href)
            return parsed.finlexUrl ? (
              <a
                key={i}
                href={parsed.finlexUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] text-[var(--accent-ink)] hover:bg-[var(--accent-soft)] no-underline"
              >
                <span>{r.text || r.href}</span>
                <ExternalLink className="w-2.5 h-2.5" />
              </a>
            ) : (
              <span
                key={i}
                className="px-2 py-0.5 rounded text-[11px] font-mono-code bg-[var(--bg-surface-subtle)] text-[var(--ink-muted)]"
              >
                {r.text}
              </span>
            )
          })}
        </div>
      )}
    </div>
  )
}
