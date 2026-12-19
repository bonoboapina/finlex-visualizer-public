import React, { Suspense } from 'react'
import { getMediaUrl } from '../lib/dataLoader'
import { useAppStore } from '../store/useAppStore'
import type { ContentBlock, DiffOp, ProvisionRef } from '../types/schema'

const LazyLatexBlock = React.lazy(() => import('./LatexBlock'))

interface RefSpanProps {
  text: string
  href: string
}

const RefSpan: React.FC<RefSpanProps> = ({ text, href }) => {
  const setRefPeek = useAppStore((s) => s.setRefPeek)
  const isEif = href.startsWith('#entryIntoForce')

  const openPeek = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation()
    const rect = e.currentTarget.getBoundingClientRect()
    setRefPeek({
      href,
      label: text,
      anchorRect: {
        top: rect.top,
        left: rect.left,
        bottom: rect.bottom,
        right: rect.right,
      },
    })
  }

  return (
    <button
      type="button"
      onClick={openPeek}
      onMouseEnter={openPeek}
      className={`${isEif ? 'ref-link-eif' : 'ref-link'} inline p-0 bg-transparent border-0 font-inherit text-inherit align-baseline`}
      title={`Esikatsele viittaus: ${href}`}
    >
      {text}
    </button>
  )
}

function renderTextWithRefs(text: string, refs: ProvisionRef[]): React.ReactNode {
  if (!refs || refs.length === 0 || !text) return text

  const segments: React.ReactNode[] = []
  let cursor = 0
  let keyIdx = 0

  for (const ref of refs) {
    if (!ref.text) continue
    const foundAt = text.indexOf(ref.text, cursor)
    if (foundAt === -1) continue
    if (foundAt > cursor) {
      segments.push(text.slice(cursor, foundAt))
    }
    segments.push(<RefSpan key={`r-${keyIdx++}`} text={ref.text} href={ref.href} />)
    cursor = foundAt + ref.text.length
  }

  if (cursor < text.length) {
    segments.push(text.slice(cursor))
  }

  return segments.length > 0 ? segments : text
}

const MediaImageBlock: React.FC<{
  workId: string
  versionFolder?: string
  src: string
  alt?: string
  width?: string
  height?: string
}> = ({ workId, versionFolder, src, alt, width, height }) => {
  const [failedUrl, setFailedUrl] = React.useState<string | null>(null)
  const url = getMediaUrl(workId, src, versionFolder)
  const failed = failedUrl === url

  if (failed) {
    return (
      <div className="my-2 px-3 py-2 rounded border border-dashed border-[var(--border-strong)] bg-[var(--bg-surface-subtle)] text-xs text-[var(--ink-muted)] font-mono-code">
        [Kuva: {alt || src} — ei saatavilla Finlexin rajapinnasta]
      </div>
    )
  }

  return (
    <figure className="my-2.5">
      <img
        src={url}
        alt={alt ?? src}
        width={width}
        height={height}
        loading="lazy"
        onError={() => setFailedUrl(url)}
        className="max-w-full h-auto rounded border border-[var(--border-subtle)] bg-white"
      />
      {alt && (
        <figcaption className="mt-1 text-xs text-[var(--ink-muted)]">{alt}</figcaption>
      )}
    </figure>
  )
}

interface RichContentProps {
  workId: string
  versionFolder?: string
  text: string
  blocks?: ContentBlock[]
  refs: ProvisionRef[]
  inlineDiffOps?: DiffOp[]
  repealedStrike?: boolean
}

export const RichContent: React.FC<RichContentProps> = ({
  workId,
  versionFolder,
  text,
  blocks,
  refs,
  inlineDiffOps,
  repealedStrike,
}) => {
  // When inline word-level diff ops are active, render lossless semantic diff
  if (inlineDiffOps && inlineDiffOps.length > 0) {
    return (
      <div className="whitespace-pre-wrap leading-[1.68] break-words">
        {inlineDiffOps.map((op, idx) => {
          if (op.op === 'ins') {
            return (
              <ins key={idx} className="diff-ins">
                {op.text}
              </ins>
            )
          }
          if (op.op === 'del') {
            return (
              <del key={idx} className="diff-del">
                {op.text}
              </del>
            )
          }
          return <React.Fragment key={idx}>{op.text}</React.Fragment>
        })}
      </div>
    )
  }

  // Structured blocks (paragraphs with inline refs, tables, images, latex)
  if (blocks && blocks.length > 0) {
    return (
      <div className={`space-y-2 ${repealedStrike ? 'line-through opacity-75' : ''}`}>
        {blocks.map((blk, idx) => {
          if (blk.type === 'p') {
            return (
              <p key={idx} className="m-0 leading-[1.68] break-words">
                {renderTextWithRefs(blk.text, blk.refs)}
              </p>
            )
          }
          if (blk.type === 'table') {
            return (
              <div
                key={idx}
                className="my-2 overflow-x-auto rounded border border-[var(--border-subtle)]"
              >
                <table className="finlex-table">
                  <tbody>
                    {blk.rows.map((row, rIdx) => (
                      <tr key={rIdx}>
                        {row.map((cell, cIdx) => (
                          <td key={cIdx}>{cell}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          }
          if (blk.type === 'image') {
            return (
              <MediaImageBlock
                key={idx}
                workId={workId}
                versionFolder={versionFolder}
                src={blk.src}
                alt={blk.alt}
                width={blk.width}
                height={blk.height}
              />
            )
          }
          if (blk.type === 'latex') {
            return (
              <Suspense
                key={idx}
                fallback={
                  <code className="font-mono-code text-xs px-1.5 py-0.5 rounded bg-[var(--bg-surface-subtle)]">
                    {blk.tex}
                  </code>
                }
              >
                <LazyLatexBlock tex={blk.tex} />
              </Suspense>
            )
          }
          if (blk.type === 'link') {
            return (
              <p key={idx} className="m-0">
                <RefSpan text={blk.text} href={blk.href} />
              </p>
            )
          }
          return null
        })}
      </div>
    )
  }

  if (!text) return null

  return (
    <p
      className={`m-0 whitespace-pre-wrap leading-[1.68] break-words ${
        repealedStrike ? 'line-through opacity-75' : ''
      }`}
    >
      {renderTextWithRefs(text, refs)}
    </p>
  )
}
