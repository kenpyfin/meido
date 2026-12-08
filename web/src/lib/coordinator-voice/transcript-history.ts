/**
 * Headmaid thread continuity. Keeps the last few finished turns in sessionStorage so a
 * remount or reload still has follow-up context without looking everything up again.
 */

import type { CoordinatorTranscriptItem, CoordinatorTurn } from './types'

/** Finished user/assistant turns replayed into the next chat or live call (~five exchanges). */
export const HISTORY_TURNS = 10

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
    // Keep enough finished turns for HISTORY_TURNS plus a little streaming headroom.
    const keep = items.slice(-(HISTORY_TURNS * 2 + 8))
    window.sessionStorage.setItem(key, JSON.stringify(keep))
  } catch {
    // Quota or private mode — continuity is best-effort.
  }
}
