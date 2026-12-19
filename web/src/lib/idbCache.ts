import type { ActBundle, CatalogEntry } from '../types/schema'

const DB_NAME = 'finlex-static-cache-v1'
const DB_VERSION = 1
const BUNDLES_STORE = 'bundles'
const META_STORE = 'meta'
const CATALOG_KEY = 'catalog'

export interface CachedBundleRecord {
  workId: string
  latestVersionId: string
  bundle: ActBundle
  cachedAt: number
  approxBytes: number
}

interface CachedCatalogRecord {
  key: string
  entries: CatalogEntry[]
  cachedAt: number
}

export interface BrowserCacheStats {
  cachedActs: number
  totalCacheBytes: number
  catalogEntries: number
  storageBackend: 'indexeddb' | 'memory'
}

// Graceful fallback when IndexedDB is unavailable (e.g. Node/Vitest or restricted private browsing)
const memoryBundles = new Map<string, CachedBundleRecord>()
let memoryCatalog: CatalogEntry[] | null = null
let dbPromise: Promise<IDBDatabase | null> | null = null
let idbUnavailable = false

function canUseIndexedDb(): boolean {
  return !idbUnavailable && typeof indexedDB !== 'undefined'
}

function estimateBytes(value: unknown): number {
  try {
    return new TextEncoder().encode(JSON.stringify(value)).byteLength
  } catch {
    return 0
  }
}

function openDb(): Promise<IDBDatabase | null> {
  if (!canUseIndexedDb()) return Promise.resolve(null)
  if (dbPromise) return dbPromise

  dbPromise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION)
      req.onupgradeneeded = () => {
        const db = req.result
        if (!db.objectStoreNames.contains(BUNDLES_STORE)) {
          db.createObjectStore(BUNDLES_STORE, { keyPath: 'workId' })
        }
        if (!db.objectStoreNames.contains(META_STORE)) {
          db.createObjectStore(META_STORE, { keyPath: 'key' })
        }
      }
      req.onsuccess = () => {
        const db = req.result
        db.onversionchange = () => {
          db.close()
          dbPromise = null
        }
        resolve(db)
      }
      req.onerror = () => {
        idbUnavailable = true
        dbPromise = null
        resolve(null)
      }
      req.onblocked = () => {
        resolve(null)
      }
    } catch {
      idbUnavailable = true
      dbPromise = null
      resolve(null)
    }
  })

  return dbPromise
}

export async function getCachedActFromIdb(
  workId: string,
  expectedLatestVersionId?: string,
): Promise<ActBundle | null> {
  const db = await openDb()
  let record: CachedBundleRecord | undefined

  if (db) {
    record = await new Promise<CachedBundleRecord | undefined>((resolve) => {
      try {
        const tx = db.transaction(BUNDLES_STORE, 'readonly')
        const req = tx.objectStore(BUNDLES_STORE).get(workId)
        req.onsuccess = () => resolve(req.result as CachedBundleRecord | undefined)
        req.onerror = () => resolve(undefined)
      } catch {
        resolve(undefined)
      }
    })
  } else {
    record = memoryBundles.get(workId)
  }

  if (!record) return null

  if (expectedLatestVersionId && record.latestVersionId !== expectedLatestVersionId) {
    // Cached version is stale compared to the current static catalog; evict it
    await deleteCachedAct(workId)
    return null
  }

  return record.bundle
}

async function deleteCachedAct(workId: string): Promise<void> {
  memoryBundles.delete(workId)
  const db = await openDb()
  if (!db) return
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(BUNDLES_STORE, 'readwrite')
      tx.objectStore(BUNDLES_STORE).delete(workId)
      tx.oncomplete = () => resolve()
      tx.onerror = () => resolve()
    } catch {
      resolve()
    }
  })
}

export async function putCachedActInIdb(
  workId: string,
  latestVersionId: string,
  bundle: ActBundle,
): Promise<void> {
  const record: CachedBundleRecord = {
    workId,
    latestVersionId,
    bundle,
    cachedAt: Date.now(),
    approxBytes: estimateBytes(bundle),
  }
  const db = await openDb()
  if (!db) {
    memoryBundles.set(workId, record)
    return
  }

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(BUNDLES_STORE, 'readwrite')
      tx.objectStore(BUNDLES_STORE).put(record)
      tx.oncomplete = () => resolve()
      tx.onerror = () => {
        memoryBundles.set(workId, record)
        resolve()
      }
    } catch {
      memoryBundles.set(workId, record)
      resolve()
    }
  })
}

export async function getCachedCatalogFromIdb(): Promise<CatalogEntry[] | null> {
  const db = await openDb()
  if (!db) {
    return memoryCatalog
  }

  return new Promise<CatalogEntry[] | null>((resolve) => {
    try {
      const tx = db.transaction(META_STORE, 'readonly')
      const req = tx.objectStore(META_STORE).get(CATALOG_KEY)
      req.onsuccess = () => {
        const rec = req.result as CachedCatalogRecord | undefined
        resolve(rec?.entries ?? null)
      }
      req.onerror = () => resolve(memoryCatalog)
    } catch {
      resolve(memoryCatalog)
    }
  })
}

export async function putCachedCatalogInIdb(entries: CatalogEntry[]): Promise<void> {
  const rec: CachedCatalogRecord = {
    key: CATALOG_KEY,
    entries,
    cachedAt: Date.now(),
  }
  const db = await openDb()
  if (!db) {
    memoryCatalog = entries
    return
  }

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(META_STORE, 'readwrite')
      tx.objectStore(META_STORE).put(rec)
      tx.oncomplete = () => resolve()
      tx.onerror = () => {
        memoryCatalog = entries
        resolve()
      }
    } catch {
      memoryCatalog = entries
      resolve()
    }
  })
}

export async function getBrowserCacheStats(): Promise<BrowserCacheStats> {
  const db = await openDb()
  if (!db) {
    let totalBytes = 0
    for (const rec of memoryBundles.values()) {
      totalBytes += rec.approxBytes
    }
    if (memoryCatalog) {
      totalBytes += estimateBytes(memoryCatalog)
    }
    return {
      cachedActs: memoryBundles.size,
      totalCacheBytes: totalBytes,
      catalogEntries: memoryCatalog?.length ?? 0,
      storageBackend: 'memory',
    }
  }

  return new Promise<BrowserCacheStats>((resolve) => {
    try {
      const tx = db.transaction([BUNDLES_STORE, META_STORE], 'readonly')
      let cachedActs = 0
      let totalCacheBytes = 0
      let catalogEntries = 0

      const bundlesReq = tx.objectStore(BUNDLES_STORE).getAll()
      bundlesReq.onsuccess = () => {
        const records = (bundlesReq.result as CachedBundleRecord[]) ?? []
        cachedActs = records.length
        for (const r of records) {
          totalCacheBytes += r.approxBytes || 0
        }
      }

      const catReq = tx.objectStore(META_STORE).get(CATALOG_KEY)
      catReq.onsuccess = () => {
        const rec = catReq.result as CachedCatalogRecord | undefined
        catalogEntries = rec?.entries.length ?? 0
      }

      tx.oncomplete = () => {
        resolve({
          cachedActs,
          totalCacheBytes,
          catalogEntries,
          storageBackend: 'indexeddb',
        })
      }
      tx.onerror = () => {
        resolve({
          cachedActs: 0,
          totalCacheBytes: 0,
          catalogEntries: 0,
          storageBackend: 'memory',
        })
      }
    } catch {
      resolve({
        cachedActs: 0,
        totalCacheBytes: 0,
        catalogEntries: 0,
        storageBackend: 'memory',
      })
    }
  })
}

export async function clearBrowserCache(): Promise<void> {
  memoryBundles.clear()
  memoryCatalog = null
  const db = await openDb()
  if (!db) return

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction([BUNDLES_STORE, META_STORE], 'readwrite')
      tx.objectStore(BUNDLES_STORE).clear()
      tx.objectStore(META_STORE).clear()
      tx.oncomplete = () => resolve()
      tx.onerror = () => resolve()
    } catch {
      resolve()
    }
  })
}
