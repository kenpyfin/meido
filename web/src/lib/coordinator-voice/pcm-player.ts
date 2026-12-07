/**
 * 24 kHz signed 16-bit little-endian mono PCM playback.
 * Used by the Gemini Live transport and by spoken briefings (`POST /api/coordinator/tts`).
 */

import { makeHeaders } from '../../api/client'
import { PLAYBACK_SAMPLE_RATE, unlockAudio } from './audio-unlock'
import {
  ensureWorklet,
  hasAudioWorklet,
  PLAYER_PREBUFFER_SAMPLES,
  PLAYER_PROCESSOR_NAME,
  PLAYER_SOURCE,
} from './worklets'

/**
 * A TCP chunk can end in the middle of a 2-byte sample. Hold the odd byte and prepend it to
 * the next chunk so no Int16 sample is ever split.
 */
export class PcmCarry {
  private leftover: number | null = null

  push(chunk: Uint8Array): Uint8Array | null {
    let bytes = chunk
    if (this.leftover != null) {
      const joined = new Uint8Array(chunk.length + 1)
      joined[0] = this.leftover
      joined.set(chunk, 1)
      bytes = joined
      this.leftover = null
    }
    if (bytes.length % 2 === 1) {
      this.leftover = bytes[bytes.length - 1]
      bytes = bytes.subarray(0, bytes.length - 1)
    }
    return bytes.length > 0 ? bytes : null
  }

  reset(): void {
    this.leftover = null
  }
}

type DrainWaiter = () => void

type BackendEvents = {
  onStarted: () => void
  /** `ended` is true when the reply is over, false on an underrun mid-reply. */
  onDrained: (ended: boolean) => void
}

interface PlayerBackend {
  push(samples: Int16Array): void
  end(): void
  clear(): void
  dispose(): void
}

class WorkletBackend implements PlayerBackend {
  constructor(private readonly node: AudioWorkletNode, events: BackendEvents) {
    node.port.onmessage = (event: MessageEvent) => {
      const data = event.data as { type?: string; ended?: boolean }
      if (data?.type === 'started') events.onStarted()
      if (data?.type === 'drained') events.onDrained(data.ended === true)
    }
  }

  push(samples: Int16Array): void {
    const copy = samples.slice()
    this.node.port.postMessage({ type: 'pcm', buffer: copy.buffer }, [copy.buffer])
  }

  end(): void {
    this.node.port.postMessage({ type: 'end' })
  }

  clear(): void {
    this.node.port.postMessage({ type: 'clear' })
  }

  dispose(): void {
    try {
      this.node.port.onmessage = null
      this.node.disconnect()
    } catch {
      // ignore
    }
  }
}

/** The slice of `BaseAudioContext` the scheduled backend needs. Narrow so tests can fake it. */
export type SchedulingContext = {
  readonly currentTime: number
  readonly destination: AudioNode
  createBuffer(channels: number, length: number, sampleRate: number): AudioBuffer
  createBufferSource(): AudioBufferSourceNode
}

/** Once playing, flush at 100 ms of audio, or sooner when the schedule is about to run dry. */
const SCHEDULE_CHUNK_SAMPLES = 2400
const SCHEDULE_LOW_WATER_SEC = 0.1
const SCHEDULE_LEAD_SEC = 0.02

/**
 * Main-thread player for pages without `audioWorklet` (plain http on a home-network address).
 * Back-to-back `AudioBufferSourceNode`s on the context clock, with the same 180 ms prebuffer,
 * underrun, end, and instant-clear behavior as the worklet.
 */
export class ScheduledPcmBackend implements PlayerBackend {
  private pending: Int16Array[] = []
  private pendingLen = 0
  private readonly sources = new Set<AudioBufferSourceNode>()
  private nextTime = 0
  private started = false
  private ended = false

  constructor(
    private readonly ctx: SchedulingContext,
    private readonly events: BackendEvents,
  ) {}

  push(samples: Int16Array): void {
    if (samples.length === 0) return
    this.pending.push(samples.slice())
    this.pendingLen += samples.length
    if (!this.started) {
      if (this.pendingLen >= PLAYER_PREBUFFER_SAMPLES) this.flush()
      return
    }
    const runway = this.nextTime - this.ctx.currentTime
    if (this.pendingLen >= SCHEDULE_CHUNK_SAMPLES || runway < SCHEDULE_LOW_WATER_SEC) this.flush()
  }

  end(): void {
    this.ended = true
    this.flush()
    if (this.sources.size === 0) this.drained()
  }

  clear(): void {
    for (const source of this.sources) {
      source.onended = null
      try {
        source.stop()
      } catch {
        // already stopped
      }
      source.disconnect()
    }
    this.sources.clear()
    this.pending = []
    this.pendingLen = 0
    this.started = false
    this.ended = false
    this.nextTime = 0
    this.events.onDrained(true)
  }

  dispose(): void {
    for (const source of this.sources) {
      source.onended = null
      try {
        source.stop()
      } catch {
        // already stopped
      }
      source.disconnect()
    }
    this.sources.clear()
    this.pending = []
    this.pendingLen = 0
  }

  private flush(): void {
    if (this.pendingLen === 0) return
    const merged = new Float32Array(this.pendingLen)
    let offset = 0
    for (const chunk of this.pending) {
      for (let i = 0; i < chunk.length; i += 1) merged[offset + i] = chunk[i] / 32768
      offset += chunk.length
    }
    this.pending = []
    this.pendingLen = 0

    const buffer = this.ctx.createBuffer(1, merged.length, PLAYBACK_SAMPLE_RATE)
    buffer.getChannelData(0).set(merged)
    const source = this.ctx.createBufferSource()
    source.buffer = buffer
    source.connect(this.ctx.destination)
    const at = Math.max(this.nextTime, this.ctx.currentTime + SCHEDULE_LEAD_SEC)
    source.start(at)
    this.nextTime = at + merged.length / PLAYBACK_SAMPLE_RATE
    this.sources.add(source)
    source.onended = () => {
      this.sources.delete(source)
      source.disconnect()
      if (this.sources.size === 0 && this.pendingLen === 0) this.drained()
    }
    if (!this.started) {
      this.started = true
      this.events.onStarted()
    }
  }

  private drained(): void {
    const ended = this.ended
    this.started = false
    this.ended = false
    this.nextTime = 0
    this.events.onDrained(ended)
  }
}

/** Ring-buffer player. One instance per call or per spoken briefing. */
export class PcmStreamPlayer {
  private backend: PlayerBackend | null = null
  private initPromise: Promise<void> | null = null
  private waiters: DrainWaiter[] = []
  private readonly carry = new PcmCarry()
  onStarted?: () => void
  onDrained?: () => void

  private readonly events: BackendEvents = {
    onStarted: () => this.onStarted?.(),
    onDrained: (ended) => {
      if (!ended) return
      this.onDrained?.()
      const waiting = this.waiters
      this.waiters = []
      for (const resolve of waiting) resolve()
    },
  }

  async init(): Promise<void> {
    if (this.backend) return
    if (!this.initPromise) {
      this.initPromise = (async () => {
        const ctx = await unlockAudio()
        if (!hasAudioWorklet(ctx)) {
          this.backend = new ScheduledPcmBackend(ctx, this.events)
          return
        }
        await ensureWorklet(ctx, PLAYER_PROCESSOR_NAME, PLAYER_SOURCE)
        const node = new AudioWorkletNode(ctx, PLAYER_PROCESSOR_NAME, {
          numberOfInputs: 0,
          numberOfOutputs: 1,
          outputChannelCount: [1],
        })
        node.connect(ctx.destination)
        this.backend = new WorkletBackend(node, this.events)
      })().catch((err) => {
        this.initPromise = null
        throw err
      })
    }
    await this.initPromise
  }

  /** Queue PCM bytes. Odd trailing bytes carry to the next call. */
  pushPcm(bytes: Uint8Array): void {
    const even = this.carry.push(bytes)
    if (!even || !this.backend) return
    const copy = new Uint8Array(even.length)
    copy.set(even)
    this.backend.push(new Int16Array(copy.buffer))
  }

  /** No more audio for this reply: play what is buffered, then report drained. */
  end(): void {
    this.backend?.end()
  }

  /** Drop everything now. Used for barge-in and Stop. */
  clear(): void {
    this.carry.reset()
    this.backend?.clear()
  }

  /** Resolves when the buffered audio has played out after `end()`, or after `clear()`. */
  waitForDrain(): Promise<void> {
    return new Promise((resolve) => {
      this.waiters.push(resolve)
    })
  }

  dispose(): void {
    const backend = this.backend
    this.backend = null
    this.initPromise = null
    backend?.dispose()
    const waiting = this.waiters
    this.waiters = []
    for (const resolve of waiting) resolve()
  }
}

export type SpeechHandle = {
  /** Resolves when speech ends or is cancelled. Rejects with a readable message on failure. */
  done: Promise<void>
  cancel: () => void
}

export type SpeakArgs = {
  chatId: number | null
  /** Text to speak. Also the browser fallback for a briefing. */
  text?: string
  briefingId?: number
  player: PcmStreamPlayer
  onStart?: () => void
}

function browserSpeak(text: string, onStart?: () => void): SpeechHandle {
  const synth = typeof window !== 'undefined' ? window.speechSynthesis : undefined
  if (!synth || typeof SpeechSynthesisUtterance === 'undefined') {
    return {
      done: Promise.reject(new Error('This browser cannot speak. Read the briefing instead.')),
      cancel: () => undefined,
    }
  }
  const utterance = new SpeechSynthesisUtterance(text)
  const done = new Promise<void>((resolve, reject) => {
    utterance.onstart = () => onStart?.()
    utterance.onend = () => resolve()
    utterance.onerror = (event) => {
      // `canceled` and `interrupted` come from our own cancel().
      if (event.error === 'canceled' || event.error === 'interrupted') resolve()
      else reject(new Error('The browser could not speak that.'))
    }
  })
  synth.cancel()
  synth.speak(utterance)
  return { done, cancel: () => synth.cancel() }
}

async function errorMessageFor(resp: Response): Promise<string> {
  const text = await resp.text().catch(() => '')
  try {
    const parsed = JSON.parse(text) as { error?: string; message?: string }
    return String(parsed.error || parsed.message || text || `HTTP ${resp.status}`)
  } catch {
    return text || `HTTP ${resp.status}`
  }
}

/**
 * Speak a reply or briefing. Streams server PCM into the ring player. When the server answers
 * 503 (`tts_source_browser`) or the stream cannot start, the browser voice speaks `text`.
 */
export function speakCoordinatorText(args: SpeakArgs): SpeechHandle {
  const controller = new AbortController()
  let browser: SpeechHandle | null = null
  let cancelled = false

  const run = async (): Promise<void> => {
    const fallbackText = (args.text ?? '').trim()
    const payload = JSON.stringify({
      chat_id: args.chatId ?? undefined,
      text: args.briefingId == null ? args.text : undefined,
      briefing_id: args.briefingId,
    })
    let resp: Response
    try {
      resp = await fetch('/api/coordinator/tts', {
        method: 'POST',
        headers: makeHeaders({ body: payload }),
        body: payload,
        signal: controller.signal,
      })
    } catch (err) {
      if (cancelled) return
      if (fallbackText) {
        browser = browserSpeak(fallbackText, args.onStart)
        return browser.done
      }
      throw err instanceof Error ? err : new Error('The speech service could not be reached.')
    }
    if (resp.status === 503 && fallbackText) {
      browser = browserSpeak(fallbackText, args.onStart)
      return browser.done
    }
    if (!resp.ok) throw new Error(await errorMessageFor(resp))
    const body = resp.body
    if (!body) throw new Error('The speech service returned no audio.')
    try {
      await args.player.init()
    } catch (err) {
      // No Web Audio at all. The browser voice still works.
      void resp.body?.cancel().catch(() => undefined)
      if (fallbackText) {
        browser = browserSpeak(fallbackText, args.onStart)
        return browser.done
      }
      throw err instanceof Error ? err : new Error('Audio playback is not available here.')
    }
    args.player.clear()
    let started = false
    const reader = body.getReader()
    try {
      while (true) {
        const { value, done } = await reader.read()
        if (done) break
        if (!value || value.length === 0) continue
        if (!started) {
          started = true
          args.onStart?.()
        }
        args.player.pushPcm(value)
      }
    } catch (err) {
      if (cancelled) return
      throw err instanceof Error ? err : new Error('The speech stream stopped early.')
    }
    if (cancelled) return
    const drained = args.player.waitForDrain()
    args.player.end()
    await drained
  }

  const done = run()
  return {
    done,
    cancel: () => {
      cancelled = true
      controller.abort()
      browser?.cancel()
      args.player.clear()
    },
  }
}
