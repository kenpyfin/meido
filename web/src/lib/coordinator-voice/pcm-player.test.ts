import { describe, expect, it } from 'vitest'
import { PcmCarry, ScheduledPcmBackend, type SchedulingContext } from './pcm-player'
import { Pcm16kFramer, PLAYER_PREBUFFER_SAMPLES, RECORDER_FRAME_SAMPLES } from './worklets'

describe('PcmCarry', () => {
  it('passes an even chunk through unchanged', () => {
    const carry = new PcmCarry()
    const out = carry.push(new Uint8Array([1, 2, 3, 4]))
    expect(Array.from(out ?? [])).toEqual([1, 2, 3, 4])
  })

  it('holds a trailing odd byte and prepends it to the next chunk', () => {
    const carry = new PcmCarry()
    const first = carry.push(new Uint8Array([1, 2, 3]))
    expect(Array.from(first ?? [])).toEqual([1, 2])
    const second = carry.push(new Uint8Array([4, 5, 6]))
    expect(Array.from(second ?? [])).toEqual([3, 4, 5, 6])
  })

  it('returns null when only the odd byte is available', () => {
    const carry = new PcmCarry()
    expect(carry.push(new Uint8Array([9]))).toBeNull()
    const next = carry.push(new Uint8Array([8]))
    expect(Array.from(next ?? [])).toEqual([9, 8])
  })

  it('drops the carried byte on reset', () => {
    const carry = new PcmCarry()
    carry.push(new Uint8Array([7]))
    carry.reset()
    const out = carry.push(new Uint8Array([1, 2]))
    expect(Array.from(out ?? [])).toEqual([1, 2])
  })

  it('never splits a sample across many odd-sized chunks', () => {
    const carry = new PcmCarry()
    const source = Uint8Array.from({ length: 20 }, (_, i) => i)
    const collected: number[] = []
    let cursor = 0
    for (const size of [3, 5, 1, 7, 4]) {
      const out = carry.push(source.subarray(cursor, cursor + size))
      cursor += size
      if (out) {
        expect(out.length % 2).toBe(0)
        collected.push(...out)
      }
    }
    expect(collected).toEqual(Array.from(source))
  })
})

type FakeSource = {
  buffer: { length: number } | null
  startedAt: number | null
  stopped: boolean
  onended: (() => void) | null
  connect: () => void
  disconnect: () => void
  start: (at: number) => void
  stop: () => void
}

function fakeContext() {
  const sources: FakeSource[] = []
  const ctx = {
    currentTime: 0,
    destination: {} as AudioNode,
    createBuffer: (_channels: number, length: number) => {
      const data = new Float32Array(length)
      return { length, getChannelData: () => data } as unknown as AudioBuffer
    },
    createBufferSource: () => {
      const source: FakeSource = {
        buffer: null,
        startedAt: null,
        stopped: false,
        onended: null,
        connect: () => undefined,
        disconnect: () => undefined,
        start(at: number) {
          this.startedAt = at
        },
        stop() {
          this.stopped = true
        },
      }
      sources.push(source)
      return source as unknown as AudioBufferSourceNode
    },
  }
  return { ctx: ctx as SchedulingContext & { currentTime: number }, sources }
}

function recorder() {
  const log: string[] = []
  return {
    log,
    events: {
      onStarted: () => log.push('started'),
      onDrained: (ended: boolean) => log.push(ended ? 'drained:end' : 'drained:underrun'),
    },
  }
}

describe('ScheduledPcmBackend', () => {
  it('waits for the prebuffer, then schedules back to back', () => {
    const { ctx, sources } = fakeContext()
    const { log, events } = recorder()
    const backend = new ScheduledPcmBackend(ctx, events)
    backend.push(new Int16Array(PLAYER_PREBUFFER_SAMPLES - 1))
    expect(sources).toHaveLength(0)
    backend.push(new Int16Array(1))
    expect(sources).toHaveLength(1)
    expect(log).toEqual(['started'])
    backend.push(new Int16Array(2400))
    expect(sources).toHaveLength(2)
    expect(sources[1].startedAt).toBeCloseTo((sources[0].startedAt ?? 0) + PLAYER_PREBUFFER_SAMPLES / 24000)
  })

  it('reports the end only after the last scheduled buffer finishes', () => {
    const { ctx, sources } = fakeContext()
    const { log, events } = recorder()
    const backend = new ScheduledPcmBackend(ctx, events)
    backend.push(new Int16Array(100))
    backend.end()
    expect(sources).toHaveLength(1)
    expect(log).toEqual(['started'])
    sources[0].onended?.()
    expect(log).toEqual(['started', 'drained:end'])
  })

  it('clears instantly and reports drained', () => {
    const { ctx, sources } = fakeContext()
    const { log, events } = recorder()
    const backend = new ScheduledPcmBackend(ctx, events)
    backend.push(new Int16Array(PLAYER_PREBUFFER_SAMPLES))
    backend.clear()
    expect(sources[0].stopped).toBe(true)
    expect(log).toEqual(['started', 'drained:end'])
  })

  it('reports an underrun when audio runs out mid-reply', () => {
    const { ctx, sources } = fakeContext()
    const { log, events } = recorder()
    const backend = new ScheduledPcmBackend(ctx, events)
    backend.push(new Int16Array(PLAYER_PREBUFFER_SAMPLES))
    sources[0].onended?.()
    expect(log).toEqual(['started', 'drained:underrun'])
  })
})

describe('Pcm16kFramer', () => {
  it('turns 48 kHz float input into 16 kHz Int16 frames', () => {
    const framer = new Pcm16kFramer(48000)
    const frames: Int16Array[] = []
    const input = new Float32Array(RECORDER_FRAME_SAMPLES * 3 + 30).fill(0.5)
    framer.push(input, (frame) => frames.push(frame.slice()))
    expect(frames).toHaveLength(1)
    expect(frames[0]).toHaveLength(RECORDER_FRAME_SAMPLES)
    expect(frames[0][10]).toBe(Math.floor(0.5 * 0x7fff))
  })

  it('emits nothing while muted', () => {
    const framer = new Pcm16kFramer(16000)
    framer.muted = true
    const frames: Int16Array[] = []
    framer.push(new Float32Array(RECORDER_FRAME_SAMPLES * 2), (frame) => frames.push(frame))
    expect(frames).toHaveLength(0)
  })
})
