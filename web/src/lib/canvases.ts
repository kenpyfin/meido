export type PersonaCanvas = {
  id: string
  chat_id?: number
  persona_id?: number
  session_id?: string | null
  title: string
  kind: string
  html: string
  state_json: unknown
  pinned: boolean
  version: number
  created_at: string
  updated_at: string
}

export type CanvasesResponse = {
  ok?: boolean
  persona_id?: number
  session_id?: string | null
  canvases?: PersonaCanvas[]
}

export function canvasesKey(personaId: number | null, sessionId: string | null) {
  return ['personaCanvases', personaId, sessionId ?? ''] as const
}

export function canvasSrcDocKey(canvas: Pick<PersonaCanvas, 'id' | 'version'> | null): string {
  if (!canvas) return ''
  return `${canvas.id}:${canvas.version}`
}
