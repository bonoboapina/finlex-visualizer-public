import 'katex/dist/katex.min.css'
import katex from 'katex'
import React, { useMemo } from 'react'

export const LatexBlock: React.FC<{ tex: string }> = ({ tex }) => {
  const html = useMemo(() => {
    try {
      return katex.renderToString(tex, {
        throwOnError: false,
        displayMode: false,
      })
    } catch {
      return null
    }
  }, [tex])

  if (!html) {
    return (
      <code className="font-mono-code text-xs px-1.5 py-0.5 rounded bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)]">
        {tex}
      </code>
    )
  }

  return (
    <div
      className="my-1.5 overflow-x-auto py-1"
      dangerouslySetInnerHTML={{ __html: html }}
    />
  )
}

export default LatexBlock
