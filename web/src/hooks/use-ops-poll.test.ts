import { describe, expect, it } from 'vitest'
import { pickQueueLaneForPersona } from '../api/ops-fetch'
import { personasSnapshotEqual } from './use-ops-poll'
import type { Persona, QueueLane } from '../types'

function persona(partial: Partial<Persona> & Pick<Persona, 'id' | 'name'>): Persona {
  return {
    is_active: false,
    last_bot_message_at: null,
    ...partial,
  }
}

describe('personasSnapshotEqual', () => {
  it('returns true for identical snapshots', () => {
    const a = [persona({ id: 1, name: 'A', is_active: true, last_bot_message_at: '2026-01-01' })]
    const b = [persona({ id: 1, name: 'A', is_active: true, last_bot_message_at: '2026-01-01' })]
    expect(personasSnapshotEqual(a, b)).toBe(true)
  })

  it('returns false when last_bot_message_at changes', () => {
    const a = [persona({ id: 1, name: 'A', last_bot_message_at: '2026-01-01' })]
    const b = [persona({ id: 1, name: 'A', last_bot_message_at: '2026-01-02' })]
    expect(personasSnapshotEqual(a, b)).toBe(false)
  })

  it('treats null and undefined last_bot_message_at as equal', () => {
    const a = [persona({ id: 1, name: 'A', last_bot_message_at: null })]
    const b = [persona({ id: 1, name: 'A', last_bot_message_at: undefined })]
    expect(personasSnapshotEqual(a, b)).toBe(true)
  })

  it('returns false when last_read_at changes', () => {
    const a = [persona({ id: 1, name: 'A', last_read_at: '2026-01-01T00:00:00.000Z' })]
    const b = [persona({ id: 1, name: 'A', last_read_at: '2026-01-02T00:00:00.000Z' })]
    expect(personasSnapshotEqual(a, b)).toBe(false)
  })

  it('refreshes when user or side-chat activity changes without a bot reply', () => {
    const a = [persona({ id: 1, name: 'A', last_message_at: '2026-01-01T00:00:00Z' })]
    const b = [persona({ id: 1, name: 'A', last_message_at: '2026-01-02T00:00:00Z' })]
    expect(personasSnapshotEqual(a, b)).toBe(false)
  })

  it('detects activity-driven reordering and treats absent activity as null', () => {
    const a = persona({ id: 1, name: 'A' })
    const b = persona({ id: 2, name: 'B' })
    expect(personasSnapshotEqual([a, b], [b, a])).toBe(false)
    expect(personasSnapshotEqual([a], [{ ...a, last_message_at: null }])).toBe(true)
  })

  it('returns false when the agent engine changes', () => {
    const a = [persona({ id: 1, name: 'A', agent_engine_effective: 'classic' })]
    const b = [persona({ id: 1, name: 'A', agent_engine_effective: 'cursor' })]
    expect(personasSnapshotEqual(a, b)).toBe(false)
  })

  it('treats null and undefined agent engine as equal', () => {
    const a = [persona({ id: 1, name: 'A', agent_engine_override: null })]
    const b = [persona({ id: 1, name: 'A' })]
    expect(personasSnapshotEqual(a, b)).toBe(true)
  })

  it('returns false when lengths differ', () => {
    expect(personasSnapshotEqual([persona({ id: 1, name: 'A' })], [])).toBe(false)
  })
})

describe('pickQueueLaneForPersona', () => {
  const lane = (personaId: number, pending = 1): QueueLane => ({
    chat_id: 1,
    persona_id: personaId,
    pending,
    active_for_ms: 0,
    oldest_wait_ms: 0,
    items: [
      {
        run_id: `run-${personaId}`,
        persona_id: personaId,
        persona_name: `P${personaId}`,
        source: 'web',
        label: 'hi',
        state: 'running',
        position: 1,
      },
    ],
  })

  it('returns the matching persona lane when present', () => {
    const lanes = [lane(10), lane(20)]
    expect(pickQueueLaneForPersona(lanes, 20)?.persona_id).toBe(20)
  })

  it('does not fall back to another persona when the active persona is idle', () => {
    const lanes = [lane(10)]
    expect(pickQueueLaneForPersona(lanes, 20)).toBeNull()
  })

  it('falls back to aggregated lanes only when no persona is selected', () => {
    const lanes = [lane(10), lane(20)]
    const picked = pickQueueLaneForPersona(lanes, null)
    expect(picked?.persona_id).toBe(10)
    expect(picked?.pending).toBe(2)
    expect(picked?.items?.length).toBe(2)
    expect(pickQueueLaneForPersona(lanes, 0)?.pending).toBe(2)
  })

  it('aggregates pending and items across scopes for the same persona', () => {
    const lanes: QueueLane[] = [
      {
        ...lane(7, 1),
        scope_kind: 'main',
        scope_label: 'main',
        active_for_ms: 100,
        oldest_wait_ms: 50,
        items: [
          {
            run_id: 'main-run',
            persona_id: 7,
            persona_name: 'P7',
            source: 'web',
            label: 'main',
            state: 'running',
            position: 1,
          },
        ],
      },
      {
        ...lane(7, 2),
        scope_kind: 'sidechat',
        scope_label: 'sidechat:sc1',
        active_for_ms: 40,
        oldest_wait_ms: 200,
        items: [
          {
            run_id: 'side-run',
            persona_id: 7,
            persona_name: 'P7',
            source: 'web',
            label: 'side',
            state: 'queued',
            position: 1,
          },
        ],
      },
      lane(9, 3),
    ]
    const picked = pickQueueLaneForPersona(lanes, 7)
    expect(picked?.persona_id).toBe(7)
    expect(picked?.pending).toBe(3)
    expect(picked?.active_for_ms).toBe(100)
    expect(picked?.oldest_wait_ms).toBe(200)
    expect(picked?.items?.map((i) => i.run_id)).toEqual(['main-run', 'side-run'])
  })
})
