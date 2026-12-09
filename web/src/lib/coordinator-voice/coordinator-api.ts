/** Typed wrappers for `/api/coordinator/*`. Provider keys never pass through the browser here. */

import { api, apiForm } from '../../api/client'
import type {
  BriefingStatus,
  CoordinatorBriefingItem,
  CoordinatorSettingsPatch,
  CoordinatorSettingsResponse,
  CoordinatorTurn,
  CoordinatorVoiceSettings,
} from './types'

function withChat(path: string, chatId: number | null, extra: Record<string, string | number | undefined> = {}): string {
  const q = new URLSearchParams()
  if (chatId != null) q.set('chat_id', String(chatId))
  for (const [key, value] of Object.entries(extra)) {
    if (value !== undefined && value !== '') q.set(key, String(value))
  }
  const qs = q.toString()
  return qs ? `${path}?${qs}` : path
}

/** Fired after settings change so the shell can refresh `/api/ops_poll` at once. */
export const COORDINATOR_SETTINGS_EVENT = 'meido:coordinator-settings-changed'

export function notifyCoordinatorSettingsChanged(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(COORDINATOR_SETTINGS_EVENT))
}

export function fetchCoordinatorSettings(): Promise<CoordinatorSettingsResponse> {
  return api<CoordinatorSettingsResponse>('/api/coordinator/voice/settings')
}

export async function saveCoordinatorSettings(
  patch: CoordinatorSettingsPatch,
): Promise<CoordinatorVoiceSettings> {
  const data = await api<{ ok: boolean; settings: CoordinatorVoiceSettings }>(
    '/api/coordinator/voice/settings',
    { method: 'PATCH', body: JSON.stringify(patch) },
  )
  notifyCoordinatorSettingsChanged()
  return data.settings
}

export async function fetchCoordinatorModels(
  provider: 'google' | 'openai',
  kind: 'realtime' | 'tts',
): Promise<string[]> {
  const q = new URLSearchParams({ provider, kind })
  const data = await api<{ models?: Array<{ id: string }> }>(
    `/api/coordinator/voice/models?${q.toString()}`,
  )
  return (data.models ?? []).map((m) => m.id)
}

export type CoordinatorChatAction =
  | {
      type: 'dispatch'
      persona_id: number
      persona_name: string
      task_prompt: string
      session_id?: string | null
    }
  | {
      type: 'open_persona'
      persona_id: number
      persona_name: string
      session_id?: string | null
    }

export type CoordinatorChatResponse = {
  ok: boolean
  reply: string
  actions: CoordinatorChatAction[]
}

export function postCoordinatorChat(
  chatId: number | null,
  message: string,
  history: CoordinatorTurn[],
): Promise<CoordinatorChatResponse> {
  return api<CoordinatorChatResponse>('/api/coordinator/chat', {
    method: 'POST',
    body: JSON.stringify({ chat_id: chatId ?? undefined, message, history }),
  })
}

export async function postCoordinatorStt(blob: Blob, fileName: string): Promise<string> {
  const form = new FormData()
  form.append('file', blob, fileName)
  const data = await apiForm<{ ok: boolean; text?: string }>('/api/coordinator/stt', {
    method: 'POST',
    body: form,
  })
  return (data.text ?? '').trim()
}

export async function fetchCoordinatorBriefings(
  chatId: number | null,
  status?: BriefingStatus,
): Promise<{ briefings: CoordinatorBriefingItem[]; unread: number }> {
  const data = await api<{ briefings?: CoordinatorBriefingItem[]; unread?: number }>(
    withChat('/api/coordinator/briefings', chatId, { status, limit: 20 }),
  )
  return { briefings: data.briefings ?? [], unread: data.unread ?? 0 }
}

export async function setCoordinatorBriefingStatus(
  chatId: number | null,
  id: number,
  status: BriefingStatus,
): Promise<void> {
  await api(`/api/coordinator/briefings/${id}/status`, {
    method: 'POST',
    body: JSON.stringify({ chat_id: chatId ?? undefined, status }),
  })
}

export async function markAllCoordinatorBriefingsRead(chatId: number | null): Promise<void> {
  await api(withChat('/api/coordinator/briefings/read-all', chatId), { method: 'POST' })
}

export async function dismissAllCoordinatorBriefings(chatId: number | null): Promise<void> {
  await api(withChat('/api/coordinator/briefings/dismiss-all', chatId), { method: 'POST' })
}

export { withChat as coordinatorUrl }
