import type { ActBundle, CatalogEntry } from '../types/schema'
import {
  type BrowserCacheStats,
  clearBrowserCache,
  getBrowserCacheStats,
  getCachedActFromIdb,
  getCachedCatalogFromIdb,
  putCachedActInIdb,
  putCachedCatalogInIdb,
} from './idbCache'

export type { BrowserCacheStats }
export type BundleLoadMode = 'full'

export interface ActBundleLoadResult {
  bundle: ActBundle
  mode: BundleLoadMode
  fromCache: boolean
}

const FINLEX_API_BASE = 'https://opendata.finlex.fi/finlex/avoindata/v1'

function getBaseUrl(): string {
  const raw = import.meta.env.BASE_URL ?? '/'
  return raw.endsWith('/') ? raw : `${raw}/`
}

let catalogCache: CatalogEntry[] | null = null
let catalogInflight: Promise<CatalogEntry[]> | null = null

const fullBundleCache = new Map<string, ActBundle>()
const bundleInflight = new Map<string, Promise<ActBundleLoadResult>>()

async function fetchJsonMaybeGzip<T>(
  url: string,
  signal?: AbortSignal,
): Promise<{ data: T; headers: Headers }> {
  const res = await fetch(url, { signal })
  if (!res.ok) {
    const body = await res.text().catch(() => '')
    const detail = body.replace(/\s+/g, ' ').trim().slice(0, 180)
    throw new Error(`HTTP ${res.status} loading ${url}${detail ? ` (${detail})` : ''}`)
  }

  const buffer = await res.arrayBuffer()
  const bytes = new Uint8Array(buffer)

  // Check gzip magic header 0x1f 0x8b (static hosts like GitHub Pages serve .gz bytes without Content-Encoding)
  const isGzip = bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b

  let jsonText: string
  if (isGzip) {
    if (typeof DecompressionStream === 'undefined') {
      throw new Error('Browser does not support DecompressionStream("gzip")')
    }
    const ds = new DecompressionStream('gzip')
    const stream = new Blob([bytes]).stream().pipeThrough(ds)
    jsonText = await new Response(stream).text()
  } else {
    jsonText = new TextDecoder('utf-8').decode(bytes)
  }

  return { data: JSON.parse(jsonText) as T, headers: res.headers }
}

export function workIdToSlug(workId: string): string {
  return workId.replace(/\//g, '_')
}

export async function loadCatalog(force = false): Promise<CatalogEntry[]> {
  if (!force && catalogCache) return catalogCache
  if (!force && catalogInflight) return catalogInflight

  const url = `${getBaseUrl()}data/catalog.json.gz`
  catalogInflight = fetchJsonMaybeGzip<CatalogEntry[]>(url)
    .then(async ({ data }) => {
      catalogCache = data
      catalogInflight = null
      await putCachedCatalogInIdb(data)
      return data
    })
    .catch(async (err) => {
      catalogInflight = null
      // Offline fallback: serve last catalog persisted in IndexedDB if present
      const offline = await getCachedCatalogFromIdb()
      if (offline && offline.length > 0) {
        catalogCache = offline
        return offline
      }
      throw err
    })

  return catalogInflight
}

export async function fetchCacheStats(): Promise<BrowserCacheStats> {
  return getBrowserCacheStats()
}

export async function clearAllLocalCaches(): Promise<void> {
  fullBundleCache.clear()
  catalogCache = null
  await clearBrowserCache()
}

export async function loadActBundleWithMeta(
  workId: string,
  options: { refresh?: boolean } = {},
): Promise<ActBundleLoadResult> {
  const refresh = Boolean(options.refresh)

  if (!refresh) {
    const inMem = fullBundleCache.get(workId)
    if (inMem) {
      return { bundle: inMem, mode: 'full', fromCache: true }
    }
  }

  const inflightKey = `${workId}:${refresh ? 'r' : 'c'}`
  const existing = bundleInflight.get(inflightKey)
  if (existing) return existing

  const promise = (async (): Promise<ActBundleLoadResult> => {
    const expectedLatest = catalogCache?.find((c) => c.workId === workId)?.latestVersionId

    if (!refresh) {
      const fromIdb = await getCachedActFromIdb(workId, expectedLatest)
      if (fromIdb) {
        fullBundleCache.set(workId, fromIdb)
        return { bundle: fromIdb, mode: 'full', fromCache: true }
      }
    }

    const slug = workIdToSlug(workId)
    const url = `${getBaseUrl()}data/acts/${encodeURIComponent(slug)}.json.gz`
    const { data } = await fetchJsonMaybeGzip<ActBundle>(url)
    const latestVersionId =
      expectedLatest ?? data.versions[data.versions.length - 1]?.versionId ?? 'latest'

    fullBundleCache.set(workId, data)
    await putCachedActInIdb(workId, latestVersionId, data)
    return { bundle: data, mode: 'full', fromCache: false }
  })().finally(() => {
    bundleInflight.delete(inflightKey)
  })

  bundleInflight.set(inflightKey, promise)
  return promise
}

export async function loadActBundle(
  workId: string,
  options?: { refresh?: boolean },
): Promise<ActBundle> {
  const res = await loadActBundleWithMeta(workId, options)
  return res.bundle
}

export function getCachedBundle(workId: string): ActBundle | undefined {
  return fullBundleCache.get(workId)
}

/**
 * Resolves images and corrigenda PDFs directly to Finlex Open Data HATEOAS URLs
 * (empirically verified: <img> and PDF downloads bypass browser CORS with 0 proxy bytes).
 */
export function getMediaUrl(workId: string, src: string, folderName?: string): string {
  if (/^https?:\/\//i.test(src) || src.startsWith('/')) {
    return src
  }
  const [year, ...numParts] = workId.split('/')
  const number = numParts.join('/')
  const cleaned = src.replace(/^\.?\//, '').replace(/^media\//, '')

  if (cleaned.startsWith('corrigenda/')) {
    const filename = cleaned.slice('corrigenda/'.length)
    // Finlex returns HTTP 404 for fin@latest/corrigenda/*; concrete version or fin@ returns HTTP 200
    const concreteFolder = folderName && folderName !== 'fin@latest' ? folderName : 'fin@'
    return `${FINLEX_API_BASE}/akn/fi/act/statute-consolidated/${year}/${encodeURIComponent(number)}/${encodeURIComponent(concreteFolder)}/corrigenda/${encodeURIComponent(filename)}`
  }

  const versionFolder = folderName || 'fin@latest'
  return `${FINLEX_API_BASE}/akn/fi/act/statute-consolidated/${year}/${encodeURIComponent(number)}/${encodeURIComponent(versionFolder)}/media/${encodeURIComponent(cleaned)}`
}

export function getMainPdfUrl(workId: string, folderName?: string): string {
  const [year, ...numParts] = workId.split('/')
  const number = numParts.join('/')
  const versionFolder = folderName || 'fin@latest'
  return `${FINLEX_API_BASE}/akn/fi/act/statute-consolidated/${year}/${encodeURIComponent(number)}/${encodeURIComponent(versionFolder)}/main.pdf`
}
