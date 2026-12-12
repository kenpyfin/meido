import { describe, expect, it, beforeEach } from 'vitest'
import type { CoordinatorTranscriptItem } from './types'
import {
  HISTORY_TURNS,
  TRANSCRIPT_STORAGE_KEEP,
  historyFromTranscripts,
  loadStoredTranscripts,
  saveStoredTranscripts,
  transcriptStorageKey,
} from './transcript-history'

function item(
  id: string,
  text: string,
  role: CoordinatorTranscriptItem['role'] = 'assistant',
  final = true,
): CoordinatorTranscriptItem {
  return { id, role, text, final, at: 1, source: 'text' }
}

describe('transcript history', () => {
  beforeEach(() => {
    window.sessionStorage.clear()
  })

  it('keys storage by chat id', () => {
    expect(transcriptStorageKey(7)).toBe('meido.coordinator.transcripts.7')
    expect(transcriptStorageKey(null)).toBeNull()
  })

  it('caps model context at HISTORY_TURNS without limiting the tray list', () => {
    const many: CoordinatorTranscriptItem[] = []
    for (let i = 0; i < 20; i += 1) {
      many.push(item(`u${i}`, `ask ${i}`, 'user'))
      many.push(item(`a${i}`, `ans ${i}`, 'assistant'))
    }
    many.push(item('sys', 'Sent to Nova', 'system'))
    many.push(item('partial', '…', 'assistant', false))
    const turns = historyFromTranscripts(many)
    expect(turns).toHaveLength(HISTORY_TURNS)
    expect(turns[0]).toEqual({ role: 'user', text: 'ask 15' })
    expect(turns[turns.length - 1]).toEqual({ role: 'assistant', text: 'ans 19' })
    expect(many).toHaveLength(42)
  })

  it('round-trips transcripts through sessionStorage', () => {
    const rows = [item('1', 'hi', 'user'), item('2', 'hello', 'assistant')]
    saveStoredTranscripts(3, rows)
    expect(loadStoredTranscripts(3)).toEqual(rows)
    expect(loadStoredTranscripts(9)).toEqual([])
  })

  it('keeps a long tray transcript in storage, not just the model context window', () => {
    const many: CoordinatorTranscriptItem[] = []
    for (let i = 0; i < TRANSCRIPT_STORAGE_KEEP + 40; i += 1) {
      many.push(item(`m${i}`, `line ${i}`, i % 2 === 0 ? 'user' : 'assistant'))
    }
    saveStoredTranscripts(4, many)
    const restored = loadStoredTranscripts(4)
    expect(restored).toHaveLength(TRANSCRIPT_STORAGE_KEEP)
    expect(restored[0]?.text).toBe(`line ${40}`)
    expect(restored[restored.length - 1]?.text).toBe(`line ${TRANSCRIPT_STORAGE_KEEP + 39}`)
    expect(historyFromTranscripts(restored)).toHaveLength(HISTORY_TURNS)
  })
})
