/**
 * Headmaid thread continuity. The tray shows the full transcript. Only the model context
 * is capped. sessionStorage keeps a long tail so a remount still shows recent chat.
 */

import type { CoordinatorTranscriptItem, CoordinatorTurn } from './types'

/**
 * Finished user/assistant messages sent into the next chat or live call as model context.
 * This does not limit what the operator sees in the tray.
 */
export const HISTORY_TURNS = 10

/** Soft cap for sessionStorage only (quota). The live React state is not trimmed. */
export const TRANSCRIPT_STORAGE_KEEP = 200

const STORAGE_PREFIX = 'meido.coordinator.transcripts.'

export function transcriptStorageKey(chatId: number | null | undefined): string | null {
  if (chatId == null || !Number.isFinite(chatId)) return null
  return `${STORAGE_PREFIX}${chatId}`
}

export function historyFromTranscripts(items: CoordinatorTranscriptItem[]): CoordinatorTurn[] {
  const turns: CoordinatorTurn[] = []
  for (const item of items) {
    if (!item.final || !item.text.trim()) continue
    if (item.role === 'system') continue
    turns.push({ role: item.role, text: item.text })
  }
  return turns.slice(-HISTORY_TURNS)
}

export function loadStoredTranscripts(chatId: number | null | undefined): CoordinatorTranscriptItem[] {
  const key = transcriptStorageKey(chatId)
  if (!key || typeof window === 'undefined') return []
  try {
    const raw = window.sessionStorage.getItem(key)
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    const items: CoordinatorTranscriptItem[] = []
    for (const row of parsed) {
      if (!row || typeof row !== 'object') continue
      const item = row as Partial<CoordinatorTranscriptItem>
      if (typeof item.id !== 'string' || typeof item.text !== 'string') continue
      if (item.role !== 'user' && item.role !== 'assistant' && item.role !== 'system') continue
      items.push({
        id: item.id,
        role: item.role,
        text: item.text,
        final: item.final !== false,
        at: typeof item.at === 'number' ? item.at : Date.now(),
        source: item.source === 'voice' ? 'voice' : 'text',
      })
    }
    return items
  } catch {
    return []
  }
}

export function saveStoredTranscripts(
  chatId: number | null | undefined,
  items: CoordinatorTranscriptItem[],
): void {
  const key = transcriptStorageKey(chatId)
  if (!key || typeof window === 'undefined') return
  try {
    // Soft quota only. Model context still uses HISTORY_TURNS via historyFromTranscripts.
    const keep = items.slice(-TRANSCRIPT_STORAGE_KEEP)
    window.sessionStorage.setItem(key, JSON.stringify(keep))
  } catch {
    // Quota or private mode — continuity is best-effort.
  }
}
