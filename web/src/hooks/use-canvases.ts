import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../api/client'
import { canvasesKey, type CanvasesResponse, type PersonaCanvas } from '../lib/canvases'

const EMPTY: PersonaCanvas[] = []
const SELECTED_KEY = 'mc-canvas-selected'

function canvasesPath(personaId: number, sessionId: string | null, suffix = ''): string {
  const params = new URLSearchParams()
  if (sessionId) params.set('session_id', sessionId)
  const query = params.toString()
  return `/api/personas/${personaId}/canvases${suffix}${query ? `?${query}` : ''}`
}

function storageKey(personaId: number, sessionId: string | null): string {
  return `${SELECTED_KEY}:${personaId}:${sessionId ?? ''}`
}

function readSelected(personaId: number, sessionId: string | null): string | null {
  try {
    return window.localStorage.getItem(storageKey(personaId, sessionId))
  } catch {
    return null
  }
}

function writeSelected(personaId: number, sessionId: string | null, canvasId: string | null) {
  try {
    const key = storageKey(personaId, sessionId)
    if (!canvasId) window.localStorage.removeItem(key)
    else window.localStorage.setItem(key, canvasId)
  } catch {
    // Selection still applies in memory.
  }
}

export function useCanvases(
  personaId: number | null,
  sessionId: string | null,
  turnActive: boolean,
) {
  const queryClient = useQueryClient()
  const turnWasActive = useRef(turnActive)
  const [selectedId, setSelectedId] = useState<string | null>(null)

  const query = useQuery({
    queryKey: canvasesKey(personaId, sessionId),
    enabled: personaId != null,
    queryFn: () => api<CanvasesResponse>(canvasesPath(personaId as number, sessionId)),
  })

  const canvases = query.data?.canvases ?? EMPTY

  useEffect(() => {
    if (personaId == null) {
      setSelectedId(null)
      return
    }
    const saved = readSelected(personaId, sessionId)
    setSelectedId(saved)
  }, [personaId, sessionId])

  useEffect(() => {
    if (canvases.length === 0) {
      setSelectedId(null)
      return
    }
    setSelectedId((current) => {
      if (current && canvases.some((c) => c.id === current)) return current
      const pinned = canvases.find((c) => c.pinned)
      return pinned?.id ?? canvases[0]?.id ?? null
    })
  }, [canvases])

  useEffect(() => {
    if (personaId == null) return
    writeSelected(personaId, sessionId, selectedId)
  }, [personaId, selectedId, sessionId])

  useEffect(() => {
    if (turnWasActive.current && !turnActive && personaId != null) {
      void queryClient.invalidateQueries({ queryKey: canvasesKey(personaId, sessionId) })
    }
    turnWasActive.current = turnActive
  }, [personaId, queryClient, sessionId, turnActive])

  const invalidate = useCallback(async () => {
    if (personaId == null) return
    await queryClient.invalidateQueries({ queryKey: canvasesKey(personaId, sessionId) })
  }, [personaId, queryClient, sessionId])

  const select = useCallback((canvasId: string) => {
    setSelectedId(canvasId)
  }, [])

  const patchMeta = useCallback(
    async (
      canvasId: string,
      body: { title?: string; pinned?: boolean; state_json?: unknown },
    ) => {
      if (personaId == null) return
      await api(canvasesPath(personaId, sessionId, `/${encodeURIComponent(canvasId)}`), {
        method: 'PATCH',
        body: JSON.stringify(body),
      })
      await invalidate()
    },
    [invalidate, personaId, sessionId],
  )

  const rename = useCallback(
    async (canvasId: string, title: string) => {
      await patchMeta(canvasId, { title })
    },
    [patchMeta],
  )

  const pin = useCallback(
    async (canvasId: string, pinned: boolean) => {
      await patchMeta(canvasId, { pinned })
    },
    [patchMeta],
  )

  const patchState = useCallback(
    async (canvasId: string, state_json: unknown) => {
      await patchMeta(canvasId, { state_json })
    },
    [patchMeta],
  )

  const remove = useCallback(
    async (canvasId: string) => {
      if (personaId == null) return
      await api(canvasesPath(personaId, sessionId, `/${encodeURIComponent(canvasId)}`), {
        method: 'DELETE',
      })
      if (selectedId === canvasId) setSelectedId(null)
      await invalidate()
    },
    [invalidate, personaId, selectedId, sessionId],
  )

  const selected = canvases.find((c) => c.id === selectedId) ?? null

  return {
    canvases,
    selected,
    selectedId,
    select,
    loading: query.isLoading,
    error: query.error instanceof Error ? query.error.message : '',
    rename,
    pin,
    patchState,
    remove,
    invalidate,
  }
}
