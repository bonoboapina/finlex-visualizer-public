import { create } from 'zustand'
import type { HistoryViewMode, SelectionFilter } from './useAppStore'

export type CanvasCardKind = 'statute' | 'diff' | 'anchor'

export interface CanvasCardBase {
  id: string
  kind: CanvasCardKind
  x: number
  y: number
  width: number
  height: number
  zIndex: number
  workId: string
  title: string
  subtitle?: string
}

export interface StatuteCanvasCard extends CanvasCardBase {
  kind: 'statute'
  versionId?: string
  compareVersionId?: string | null
  compareChangedOnly?: boolean
  focusCanonicalId?: string
}

export interface DiffCanvasCard extends CanvasCardBase {
  kind: 'diff'
  canonicalId: string
  mode: HistoryViewMode
  selectionFilter?: SelectionFilter
  sourceVersionId?: string
}

export interface AnchorCanvasCard extends CanvasCardBase {
  kind: 'anchor'
  fragment: string
  heading?: string
  text: string
  refs: { text: string; href: string }[]
}

export type CanvasCard = StatuteCanvasCard | DiffCanvasCard | AnchorCanvasCard

export type CanvasEdgeKind = 'diff' | 'reference' | 'entryIntoForce'

export interface CanvasEdge {
  id: string
  fromCardId: string
  toCardId: string
  kind: CanvasEdgeKind
  label: string
  sourceCanonicalId?: string
}

export interface CameraState {
  x: number
  y: number
  zoom: number
}

export const CANVAS_STORAGE_KEY = 'finlex_canvas_state_v1'
const CANVAS_HASH_PREFIX = '#canvas='

export interface PersistedCanvasPayload {
  v: 1
  cards: CanvasCard[]
  edges: CanvasEdge[]
  camera: CameraState
}

interface CanvasStoreState {
  cards: CanvasCard[]
  edges: CanvasEdge[]
  selectedCardId: string | null
  nextZIndex: number

  /** Request animated camera target (consumed by SpatialCanvas RAF loop) */
  cameraTarget: (CameraState & { seq: number }) | null
  /** Live mirrored camera snapshot for minimap/HUD zoom readout */
  cameraSnapshot: CameraState

  // Actions
  ensurePrimaryStatuteCard: (workId: string, title: string, docNumber: string, versionId?: string) => string
  spawnDiffCard: (params: {
    sourceCardId?: string
    workId: string
    actTitle: string
    actDocNumber: string
    canonicalId: string
    provisionLabel: string
    sourceVersionId?: string
    mode?: HistoryViewMode
    selectionFilter?: SelectionFilter
  }) => string
  spawnStatuteRefCard: (params: {
    sourceCardId?: string
    workId: string
    title: string
    docNumber: string
    focusCanonicalId?: string
    edgeLabel: string
    sourceCanonicalId?: string
  }) => string
  spawnAnchorCard: (params: {
    sourceCardId?: string
    workId: string
    actTitle: string
    actDocNumber: string
    fragment: string
    heading?: string
    text: string
    refs: { text: string; href: string }[]
    edgeLabel: string
  }) => string
  moveCard: (id: string, x: number, y: number) => void
  resizeCard: (id: string, width: number, height: number) => void
  bringToFront: (id: string) => void
  removeCard: (id: string) => void
  updateDiffCardMode: (id: string, mode: HistoryViewMode) => void
  clearDiffCardFilter: (id: string) => void
  updateStatuteCardVersion: (id: string, versionId: string, compareVersionId?: string | null) => void
  toggleStatuteCardCompareChangedOnly: (id: string) => void
  autoLayoutCards: () => void
  clearSecondaryCards: () => void
  setSelectedCard: (id: string | null) => void
  setCameraSnapshot: (cam: CameraState) => void
  animateCameraTo: (cam: CameraState) => void
  fitAllCards: (viewportWidth: number, viewportHeight: number) => void
}

function findNonOverlappingPosition(
  cards: CanvasCard[],
  preferredX: number,
  preferredY: number,
  width: number,
  height: number,
): { x: number; y: number } {
  let x = preferredX
  let y = preferredY
  const pad = 28

  for (let attempt = 0; attempt < 24; attempt++) {
    const collides = cards.some(
      (c) =>
        x < c.x + c.width + pad &&
        x + width + pad > c.x &&
        y < c.y + c.height + pad &&
        y + height + pad > c.y,
    )
    if (!collides) return { x, y }
    y += 140
    if (attempt % 4 === 3) {
      x += width + 70
      y = preferredY
    }
  }
  return { x, y }
}

export const useCanvasStore = create<CanvasStoreState>((set, get) => ({
  cards: [],
  edges: [],
  selectedCardId: null,
  nextZIndex: 10,
  cameraTarget: null,
  cameraSnapshot: { x: 40, y: 32, zoom: 0.92 },

  ensurePrimaryStatuteCard: (workId, title, docNumber, versionId) => {
    const { cards, nextZIndex } = get()
    const existing = cards.find(
      (c): c is StatuteCanvasCard => c.kind === 'statute' && c.workId === workId,
    )
    if (existing) {
      if (versionId && existing.versionId !== versionId) {
        set({
          cards: cards.map((c) =>
            c.id === existing.id && c.kind === 'statute' ? { ...c, versionId } : c,
          ),
        })
      }
      return existing.id
    }

    const id = `statute_${workId.replace(/[^a-zA-Z0-9_-]/g, '_')}`
    const pos =
      cards.length === 0
        ? { x: 60, y: 40 }
        : findNonOverlappingPosition(cards, 60, 40, 560, 680)

    const newCard: StatuteCanvasCard = {
      id,
      kind: 'statute',
      x: pos.x,
      y: pos.y,
      width: 560,
      height: 680,
      zIndex: nextZIndex,
      workId,
      title,
      subtitle: docNumber || workId,
      versionId,
      compareVersionId: null,
    }

    set({
      cards: [...cards, newCard],
      nextZIndex: nextZIndex + 1,
      selectedCardId: id,
    })
    return id
  },

  spawnDiffCard: ({
    sourceCardId,
    workId,
    actTitle,
    actDocNumber,
    canonicalId,
    provisionLabel,
    sourceVersionId,
    mode = 'unified',
    selectionFilter,
  }) => {
    const parentId =
      sourceCardId ??
      get().ensurePrimaryStatuteCard(workId, actTitle, actDocNumber, sourceVersionId)
    const state = get()

    const cardId = `diff_${workId.replace(/[^a-zA-Z0-9_-]/g, '_')}_${canonicalId}`
    const existing = state.cards.find((c) => c.id === cardId)
    if (existing && existing.kind === 'diff') {
      const z = state.nextZIndex
      set({
        cards: state.cards.map((c) =>
          c.id === cardId && c.kind === 'diff'
            ? { ...c, mode, selectionFilter: selectionFilter ?? c.selectionFilter, zIndex: z }
            : c,
        ),
        nextZIndex: z + 1,
        selectedCardId: cardId,
      })
      // Pan camera gently toward existing card
      const targetX = Math.round(window.innerWidth * 0.5 - (existing.x + existing.width / 2) * state.cameraSnapshot.zoom)
      const targetY = Math.round(window.innerHeight * 0.45 - (existing.y + existing.height / 2) * state.cameraSnapshot.zoom)
      get().animateCameraTo({ x: targetX, y: targetY, zoom: state.cameraSnapshot.zoom })
      return cardId
    }

    const parent = state.cards.find((c) => c.id === parentId)
    const prefX = parent ? parent.x + parent.width + 220 : 780
    const prefY = parent ? parent.y : 48
    const width = 500
    const height = 460
    const pos = findNonOverlappingPosition(state.cards, prefX, prefY, width, height)

    const newCard: DiffCanvasCard = {
      id: cardId,
      kind: 'diff',
      x: pos.x,
      y: pos.y,
      width,
      height,
      zIndex: state.nextZIndex,
      workId,
      canonicalId,
      title: `${provisionLabel} — Muutoshistoria`,
      subtitle: `${actDocNumber || workId} · ${canonicalId}`,
      mode,
      selectionFilter,
      sourceVersionId,
    }

    const edgeId = `edge_${parentId}__${cardId}`
    const newEdge: CanvasEdge = {
      id: edgeId,
      fromCardId: parentId,
      toCardId: cardId,
      kind: 'diff',
      label: `Historia · ${provisionLabel}`,
      sourceCanonicalId: canonicalId,
    }

    set({
      cards: [...state.cards, newCard],
      edges: state.edges.some((e) => e.id === edgeId) ? state.edges : [...state.edges, newEdge],
      nextZIndex: state.nextZIndex + 1,
      selectedCardId: cardId,
    })

    return cardId
  },

  spawnStatuteRefCard: ({
    sourceCardId,
    workId,
    title,
    docNumber,
    focusCanonicalId,
    edgeLabel,
    sourceCanonicalId,
  }) => {
    const state = get()
    const cardId = `statute_${workId.replace(/[^a-zA-Z0-9_-]/g, '_')}`
    const existing = state.cards.find((c) => c.id === cardId)

    let resolvedCardId = cardId
    const nextCards = [...state.cards]
    let nextZ = state.nextZIndex

    if (existing && existing.kind === 'statute') {
      resolvedCardId = existing.id
      const idx = nextCards.findIndex((c) => c.id === existing.id)
      nextCards[idx] = {
        ...existing,
        focusCanonicalId: focusCanonicalId ?? existing.focusCanonicalId,
        zIndex: nextZ++,
      }
    } else {
      const parent = sourceCardId ? state.cards.find((c) => c.id === sourceCardId) : undefined
      const prefX = parent ? parent.x + parent.width + 220 : 780
      const prefY = parent ? parent.y + 40 : 60
      const width = 540
      const height = 640
      const pos = findNonOverlappingPosition(state.cards, prefX, prefY, width, height)

      const newCard: StatuteCanvasCard = {
        id: cardId,
        kind: 'statute',
        x: pos.x,
        y: pos.y,
        width,
        height,
        zIndex: nextZ++,
        workId,
        title,
        subtitle: docNumber || workId,
        focusCanonicalId,
        compareVersionId: null,
      }
      nextCards.push(newCard)
    }

    const nextEdges = [...state.edges]
    if (sourceCardId && sourceCardId !== resolvedCardId) {
      const edgeId = `edge_ref_${sourceCardId}__${resolvedCardId}`
      if (!nextEdges.some((e) => e.id === edgeId)) {
        nextEdges.push({
          id: edgeId,
          fromCardId: sourceCardId,
          toCardId: resolvedCardId,
          kind: 'reference',
          label: edgeLabel,
          sourceCanonicalId,
        })
      }
    }

    set({
      cards: nextCards,
      edges: nextEdges,
      nextZIndex: nextZ,
      selectedCardId: resolvedCardId,
    })

    return resolvedCardId
  },

  spawnAnchorCard: ({
    sourceCardId,
    workId,
    actTitle,
    actDocNumber,
    fragment,
    heading,
    text,
    refs,
    edgeLabel,
  }) => {
    const parentId =
      sourceCardId ?? get().ensurePrimaryStatuteCard(workId, actTitle, actDocNumber)
    const state = get()
    const cardId = `anchor_${workId.replace(/[^a-zA-Z0-9_-]/g, '_')}_${fragment}`
    const existing = state.cards.find((c) => c.id === cardId)
    if (existing) {
      get().bringToFront(cardId)
      return cardId
    }

    const parent = state.cards.find((c) => c.id === parentId)
    const prefX = parent ? parent.x + parent.width + 100 : 680
    const prefY = parent ? parent.y + 160 : 200
    const width = 420
    const height = 280
    const pos = findNonOverlappingPosition(state.cards, prefX, prefY, width, height)

    const newCard: AnchorCanvasCard = {
      id: cardId,
      kind: 'anchor',
      x: pos.x,
      y: pos.y,
      width,
      height,
      zIndex: state.nextZIndex,
      workId,
      fragment,
      title: heading ?? `Voimaantulo · ${fragment}`,
      subtitle: `${actDocNumber || workId} · #${fragment}`,
      heading,
      text,
      refs,
    }

    const edgeId = `edge_eif_${parentId}__${cardId}`
    const newEdge: CanvasEdge = {
      id: edgeId,
      fromCardId: parentId,
      toCardId: cardId,
      kind: 'entryIntoForce',
      label: edgeLabel,
    }

    set({
      cards: [...state.cards, newCard],
      edges: state.edges.some((e) => e.id === edgeId) ? state.edges : [...state.edges, newEdge],
      nextZIndex: state.nextZIndex + 1,
      selectedCardId: cardId,
    })

    return cardId
  },

  moveCard: (id, x, y) =>
    set((s) => ({
      cards: s.cards.map((c) => (c.id === id ? { ...c, x, y } : c)),
    })),

  resizeCard: (id, width, height) =>
    set((s) => ({
      cards: s.cards.map((c) =>
        c.id === id
          ? {
              ...c,
              width: Math.max(320, Math.min(960, width)),
              height: Math.max(220, Math.min(960, height)),
            }
          : c,
      ),
    })),

  bringToFront: (id) =>
    set((s) => {
      const target = s.cards.find((c) => c.id === id)
      if (!target) return s
      return {
        cards: s.cards.map((c) => (c.id === id ? { ...c, zIndex: s.nextZIndex } : c)),
        nextZIndex: s.nextZIndex + 1,
        selectedCardId: id,
      }
    }),

  removeCard: (id) =>
    set((s) => ({
      cards: s.cards.filter((c) => c.id !== id),
      edges: s.edges.filter((e) => e.fromCardId !== id && e.toCardId !== id),
      selectedCardId: s.selectedCardId === id ? null : s.selectedCardId,
    })),

  updateDiffCardMode: (id, mode) =>
    set((s) => ({
      cards: s.cards.map((c) => (c.id === id && c.kind === 'diff' ? { ...c, mode } : c)),
    })),

  clearDiffCardFilter: (id) =>
    set((s) => ({
      cards: s.cards.map((c) =>
        c.id === id && c.kind === 'diff' ? { ...c, selectionFilter: undefined } : c,
      ),
    })),

  updateStatuteCardVersion: (id, versionId, compareVersionId) =>
    set((s) => ({
      cards: s.cards.map((c) =>
        c.id === id && c.kind === 'statute'
          ? {
              ...c,
              versionId,
              compareVersionId: compareVersionId === undefined ? c.compareVersionId : compareVersionId,
            }
          : c,
      ),
    })),

  toggleStatuteCardCompareChangedOnly: (id) =>
    set((s) => ({
      cards: s.cards.map((c) =>
        c.id === id && c.kind === 'statute'
          ? { ...c, compareChangedOnly: !c.compareChangedOnly }
          : c,
      ),
    })),

  autoLayoutCards: () => {
    const { cards, edges } = get()
    if (cards.length === 0) return

    // Layered left-to-right topological layout: roots on col 0, children on col 1+
    const incomingCount = new Map<string, number>()
    const childrenMap = new Map<string, string[]>()
    cards.forEach((c) => {
      incomingCount.set(c.id, 0)
      childrenMap.set(c.id, [])
    })
    edges.forEach((e) => {
      if (incomingCount.has(e.toCardId) && childrenMap.has(e.fromCardId)) {
        incomingCount.set(e.toCardId, (incomingCount.get(e.toCardId) ?? 0) + 1)
        childrenMap.get(e.fromCardId)!.push(e.toCardId)
      }
    })

    const layerOf = new Map<string, number>()
    const queue: string[] = []
    cards.forEach((c) => {
      if ((incomingCount.get(c.id) ?? 0) === 0) {
        layerOf.set(c.id, 0)
        queue.push(c.id)
      }
    })
    if (queue.length === 0) {
      layerOf.set(cards[0].id, 0)
      queue.push(cards[0].id)
    }

    while (queue.length > 0) {
      const curr = queue.shift()!
      const currLayer = layerOf.get(curr) ?? 0
      for (const next of childrenMap.get(curr) ?? []) {
        if (!layerOf.has(next)) {
          layerOf.set(next, currLayer + 1)
          queue.push(next)
        }
      }
    }
    cards.forEach((c) => {
      if (!layerOf.has(c.id)) layerOf.set(c.id, 0)
    })

    const byLayer = new Map<number, CanvasCard[]>()
    cards.forEach((c) => {
      const l = layerOf.get(c.id) ?? 0
      const list = byLayer.get(l) ?? []
      list.push(c)
      byLayer.set(l, list)
    })

    const sortedLayers = [...byLayer.keys()].sort((a, b) => a - b)
    const posMap = new Map<string, { x: number; y: number }>()
    let curX = 60
    const gapX = 230
    const gapY = 48

    for (const layer of sortedLayers) {
      const list = byLayer.get(layer)!
      let curY = 48
      let maxW = 0
      for (const card of list) {
        posMap.set(card.id, { x: curX, y: curY })
        curY += card.height + gapY
        if (card.width > maxW) maxW = card.width
      }
      curX += maxW + gapX
    }

    set({
      cards: cards.map((c) => {
        const p = posMap.get(c.id)
        return p ? { ...c, x: p.x, y: p.y } : c
      }),
    })
  },

  clearSecondaryCards: () => {
    clearCanvasUrlHash()
    set((s) => {
      const primary = s.cards.find((c) => c.kind === 'statute')
      return {
        cards: primary ? [{ ...primary, x: 60, y: 40 }] : [],
        edges: [],
        selectedCardId: primary?.id ?? null,
      }
    })
  },

  setSelectedCard: (id) => set({ selectedCardId: id }),

  setCameraSnapshot: (cam) => set({ cameraSnapshot: cam }),

  animateCameraTo: (cam) =>
    set((s) => ({
      cameraTarget: {
        ...cam,
        seq: (s.cameraTarget?.seq ?? 0) + 1,
      },
    })),

  fitAllCards: (viewportWidth, viewportHeight) => {
    const { cards } = get()
    if (cards.length === 0) {
      get().animateCameraTo({ x: 40, y: 32, zoom: 1 })
      return
    }
    let minX = Number.POSITIVE_INFINITY
    let minY = Number.POSITIVE_INFINITY
    let maxX = Number.NEGATIVE_INFINITY
    let maxY = Number.NEGATIVE_INFINITY

    for (const c of cards) {
      minX = Math.min(minX, c.x)
      minY = Math.min(minY, c.y)
      maxX = Math.max(maxX, c.x + c.width)
      maxY = Math.max(maxY, c.y + c.height)
    }

    const pad = 72
    const contentW = Math.max(1, maxX - minX)
    const contentH = Math.max(1, maxY - minY)
    const scaleX = (viewportWidth - pad * 2) / contentW
    const scaleY = (viewportHeight - pad * 2) / contentH
    const zoom = Math.max(0.28, Math.min(1.05, Math.min(scaleX, scaleY)))
    const x = Math.round((viewportWidth - contentW * zoom) / 2 - minX * zoom)
    const y = Math.round((viewportHeight - contentH * zoom) / 2 - minY * zoom)

    get().animateCameraTo({ x, y, zoom })
  },
}))

function isFiniteNum(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v)
}

function isValidCard(raw: unknown): raw is CanvasCard {
  if (!raw || typeof raw !== 'object') return false
  const c = raw as Record<string, unknown>
  if (
    typeof c.id !== 'string' ||
    typeof c.workId !== 'string' ||
    typeof c.title !== 'string' ||
    !isFiniteNum(c.x) ||
    !isFiniteNum(c.y) ||
    !isFiniteNum(c.width) ||
    !isFiniteNum(c.height) ||
    !isFiniteNum(c.zIndex)
  ) {
    return false
  }
  if (c.kind === 'statute') return true
  if (c.kind === 'diff') return typeof c.canonicalId === 'string' && typeof c.mode === 'string'
  if (c.kind === 'anchor') {
    return typeof c.fragment === 'string' && typeof c.text === 'string' && Array.isArray(c.refs)
  }
  return false
}

function isValidEdge(raw: unknown): raw is CanvasEdge {
  if (!raw || typeof raw !== 'object') return false
  const e = raw as Record<string, unknown>
  return (
    typeof e.id === 'string' &&
    typeof e.fromCardId === 'string' &&
    typeof e.toCardId === 'string' &&
    typeof e.label === 'string' &&
    (e.kind === 'diff' || e.kind === 'reference' || e.kind === 'entryIntoForce')
  )
}

export function parsePersistedCanvasPayload(raw: unknown): PersistedCanvasPayload | null {
  if (!raw || typeof raw !== 'object') return null
  const obj = raw as Record<string, unknown>
  if (obj.v !== 1 || !Array.isArray(obj.cards) || !Array.isArray(obj.edges)) return null
  const cam = obj.camera as Record<string, unknown> | undefined
  if (!cam || !isFiniteNum(cam.x) || !isFiniteNum(cam.y) || !isFiniteNum(cam.zoom)) return null

  const cards = obj.cards.filter(isValidCard)
  const cardIds = new Set(cards.map((c) => c.id))
  const edges = obj.edges.filter(
    (e): e is CanvasEdge => isValidEdge(e) && cardIds.has(e.fromCardId) && cardIds.has(e.toCardId),
  )

  return {
    v: 1,
    cards,
    edges,
    camera: {
      x: cam.x,
      y: cam.y,
      zoom: Math.max(0.25, Math.min(1.75, cam.zoom)),
    },
  }
}

function toBase64Url(str: string): string {
  const bytes = new TextEncoder().encode(str)
  let binary = ''
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i])
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function fromBase64Url(encoded: string): string {
  const padded = encoded.replace(/-/g, '+').replace(/_/g, '/')
  const padLen = (4 - (padded.length % 4)) % 4
  const binary = atob(padded + '='.repeat(padLen))
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i)
  }
  return new TextDecoder('utf-8').decode(bytes)
}

export function encodeCanvasHash(state?: {
  cards: CanvasCard[]
  edges: CanvasEdge[]
  camera: CameraState
}): string {
  const src = state ?? {
    cards: useCanvasStore.getState().cards,
    edges: useCanvasStore.getState().edges,
    camera: useCanvasStore.getState().cameraSnapshot,
  }
  const compactCards = src.cards.map((c) =>
    c.kind === 'anchor' && c.text.length > 800
      ? { ...c, text: c.text.slice(0, 800) }
      : c,
  )
  const payload: PersistedCanvasPayload = {
    v: 1,
    cards: compactCards,
    edges: src.edges,
    camera: {
      x: Math.round(src.camera.x),
      y: Math.round(src.camera.y),
      zoom: Number(src.camera.zoom.toFixed(3)),
    },
  }
  return `${CANVAS_HASH_PREFIX}${toBase64Url(JSON.stringify(payload))}`
}

export function decodeCanvasHash(hash: string): PersistedCanvasPayload | null {
  if (!hash || !hash.startsWith(CANVAS_HASH_PREFIX)) return null
  try {
    const json = fromBase64Url(hash.slice(CANVAS_HASH_PREFIX.length))
    return parsePersistedCanvasPayload(JSON.parse(json))
  } catch {
    return null
  }
}

export function hasCanvasUrlHash(): boolean {
  return typeof window !== 'undefined' && window.location.hash.startsWith(CANVAS_HASH_PREFIX)
}

function clearCanvasUrlHash(): void {
  if (typeof window !== 'undefined' && window.location.hash.startsWith(CANVAS_HASH_PREFIX)) {
    window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`)
  }
}

export function resetCanvasPersistence(): void {
  clearCanvasUrlHash()
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.removeItem(CANVAS_STORAGE_KEY)
    } catch {
      // Ignore storage errors
    }
  }
}

export function hydrateCanvasPersistence(): boolean {
  if (typeof window === 'undefined') return false

  let payload: PersistedCanvasPayload | null = decodeCanvasHash(window.location.hash)
  if (!payload) {
    try {
      const raw = window.localStorage.getItem(CANVAS_STORAGE_KEY)
      if (raw) {
        payload = parsePersistedCanvasPayload(JSON.parse(raw))
      }
    } catch {
      payload = null
    }
  }

  if (!payload || payload.cards.length === 0) return false

  const maxZ = payload.cards.reduce((acc, c) => Math.max(acc, c.zIndex), 10)
  useCanvasStore.setState({
    cards: payload.cards,
    edges: payload.edges,
    cameraSnapshot: payload.camera,
    nextZIndex: maxZ + 1,
    selectedCardId: payload.cards[0]?.id ?? null,
    cameraTarget: null,
  })
  return true
}

// Debounced auto-save to localStorage (only runs in browser environments)
if (typeof window !== 'undefined') {
  let saveTimer: number | null = null
  useCanvasStore.subscribe((state) => {
    if (saveTimer !== null) window.clearTimeout(saveTimer)
    saveTimer = window.setTimeout(() => {
      saveTimer = null
      try {
        const payload: PersistedCanvasPayload = {
          v: 1,
          cards: state.cards,
          edges: state.edges,
          camera: {
            x: Math.round(state.cameraSnapshot.x),
            y: Math.round(state.cameraSnapshot.y),
            zoom: Number(state.cameraSnapshot.zoom.toFixed(4)),
          },
        }
        window.localStorage.setItem(CANVAS_STORAGE_KEY, JSON.stringify(payload))
      } catch {
        // Ignore quota or private-mode errors
      }
    }, 300)
  })
}

