/**
 * Inline AudioWorklet processors, loaded from Blob URLs so the build needs no extra asset.
 *
 * Recorder: microphone -> 16 kHz mono Int16 frames (about 100 ms) for Gemini Live input.
 * Player:   24 kHz Int16 -> Float32 ring buffer with an 180 ms prebuffer and an instant clear.
 */

export const RECORDER_PROCESSOR_NAME = 'meido-recorder'
export const PLAYER_PROCESSOR_NAME = 'meido-pcm-player'
export const RECORDER_TARGET_RATE = 16000
export const RECORDER_FRAME_SAMPLES = 1600
/** 180 ms at 24 kHz. */
export const PLAYER_PREBUFFER_SAMPLES = 4320

export const RECORDER_SOURCE = `
class MeidoRecorder extends AudioWorkletProcessor {
  constructor() {
    super()
    this.ratio = sampleRate / ${RECORDER_TARGET_RATE}
    this.pos = 0
    this.prev = 0
    this.out = new Int16Array(${RECORDER_FRAME_SAMPLES})
    this.n = 0
    this.muted = false
    this.port.onmessage = (e) => {
      if (e.data && e.data.type === 'mute') this.muted = !!e.data.value
    }
  }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0]
    if (!ch || ch.length === 0) return true
    const L = ch.length
    let p = this.pos
    while (p < L - 1) {
      const i = Math.floor(p)
      const frac = p - i
      const a = i < 0 ? this.prev : ch[i]
      const b = ch[i + 1]
      const s = a + (b - a) * frac
      p += this.ratio
      if (this.muted) continue
      const c = s < -1 ? -1 : s > 1 ? 1 : s
      this.out[this.n++] = c < 0 ? c * 0x8000 : c * 0x7fff
      if (this.n === this.out.length) {
        const buf = this.out.buffer
        this.port.postMessage({ type: 'pcm', buffer: buf }, [buf])
        this.out = new Int16Array(${RECORDER_FRAME_SAMPLES})
        this.n = 0
      }
    }
    this.pos = p - L
    this.prev = ch[L - 1]
    return true
  }
}
registerProcessor('${RECORDER_PROCESSOR_NAME}', MeidoRecorder)
`

export const PLAYER_SOURCE = `
class MeidoPcmPlayer extends AudioWorkletProcessor {
  constructor() {
    super()
    this.cap = 24000 * 30
    this.buf = new Float32Array(this.cap)
    this.r = 0
    this.w = 0
    this.len = 0
    this.pre = ${PLAYER_PREBUFFER_SAMPLES}
    this.playing = false
    this.ended = false
    this.port.onmessage = (e) => {
      const d = e.data
      if (!d) return
      if (d.type === 'pcm') {
        const i16 = new Int16Array(d.buffer)
        for (let i = 0; i < i16.length; i++) {
          if (this.len >= this.cap) {
            this.r = (this.r + 1) % this.cap
            this.len--
          }
          this.buf[this.w] = i16[i] / 32768
          this.w = (this.w + 1) % this.cap
          this.len++
        }
        this.ended = false
      } else if (d.type === 'clear') {
        this.r = 0
        this.w = 0
        this.len = 0
        this.playing = false
        this.ended = false
        this.port.postMessage({ type: 'drained', ended: true })
      } else if (d.type === 'end') {
        this.ended = true
        if (this.len === 0) this.port.postMessage({ type: 'drained', ended: true })
      }
    }
  }
  process(_inputs, outputs) {
    const out = outputs[0]
    if (!out || !out[0]) return true
    const frame = out[0]
    if (!this.playing && (this.len >= this.pre || (this.ended && this.len > 0))) {
      this.playing = true
      this.port.postMessage({ type: 'started' })
    }
    for (let i = 0; i < frame.length; i++) {
      if (this.playing && this.len > 0) {
        frame[i] = this.buf[this.r]
        this.r = (this.r + 1) % this.cap
        this.len--
      } else {
        frame[i] = 0
      }
    }
    for (let c = 1; c < out.length; c++) out[c].set(frame)
    if (this.playing && this.len === 0) {
      this.playing = false
      this.port.postMessage({ type: 'drained', ended: this.ended })
      this.ended = false
    }
    return true
  }
}
registerProcessor('${PLAYER_PROCESSOR_NAME}', MeidoPcmPlayer)
`

const loaded = new WeakMap<BaseAudioContext, Map<string, Promise<void>>>()

/**
 * Browsers expose `audioWorklet` only on https or localhost. On a plain-http home-network
 * address the player and recorder fall back to main-thread Web Audio nodes instead.
 */
export function hasAudioWorklet(ctx: BaseAudioContext): boolean {
  return typeof ctx.audioWorklet?.addModule === 'function'
}

/** Register a worklet once per context. */
export function ensureWorklet(ctx: BaseAudioContext, name: string, source: string): Promise<void> {
  if (!hasAudioWorklet(ctx)) return Promise.reject(new Error('Audio worklets are not available here.'))
  let byName = loaded.get(ctx)
  if (!byName) {
    byName = new Map()
    loaded.set(ctx, byName)
  }
  const existing = byName.get(name)
  if (existing) return existing
  const url = URL.createObjectURL(new Blob([source], { type: 'application/javascript' }))
  const promise = ctx.audioWorklet
    .addModule(url)
    .finally(() => URL.revokeObjectURL(url))
    .catch((err) => {
      byName?.delete(name)
      throw err
    })
  byName.set(name, promise)
  return promise
}

export type RecorderHandle = {
  setMuted: (muted: boolean) => void
  stop: () => void
}

/**
 * Linear resampler to 16 kHz Int16 frames of `RECORDER_FRAME_SAMPLES`. Same math as the
 * recorder worklet, for the main-thread fallback.
 */
export class Pcm16kFramer {
  private readonly ratio: number
  private pos = 0
  private prev = 0
  private out = new Int16Array(RECORDER_FRAME_SAMPLES)
  private n = 0
  muted = false

  constructor(inputRate: number) {
    this.ratio = inputRate / RECORDER_TARGET_RATE
  }

  push(ch: Float32Array, onFrame: (frame: Int16Array) => void): void {
    const L = ch.length
    if (L === 0) return
    let p = this.pos
    while (p < L - 1) {
      const i = Math.floor(p)
      const frac = p - i
      const a = i < 0 ? this.prev : ch[i]
      const b = ch[i + 1]
      const s = a + (b - a) * frac
      p += this.ratio
      if (this.muted) continue
      const c = s < -1 ? -1 : s > 1 ? 1 : s
      this.out[this.n++] = c < 0 ? c * 0x8000 : c * 0x7fff
      if (this.n === this.out.length) {
        onFrame(this.out)
        this.out = new Int16Array(RECORDER_FRAME_SAMPLES)
        this.n = 0
      }
    }
    this.pos = p - L
    this.prev = ch[L - 1]
  }
}

function newAudioContext(): AudioContext {
  const w = window as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext }
  const Ctor = w.AudioContext ?? w.webkitAudioContext
  if (!Ctor) throw new Error('This browser has no Web Audio support.')
  return new Ctor()
}

/**
 * Stream the microphone as 16 kHz Int16 frames. Uses its own default-rate context so browsers
 * that refuse a rate mismatch between the stream and a 24 kHz context still work.
 */
export async function startRecorder(
  stream: MediaStream,
  onFrame: (frame: Uint8Array) => void,
): Promise<RecorderHandle> {
  const ctx = newAudioContext()
  if (ctx.state === 'suspended') await ctx.resume()
  const source = ctx.createMediaStreamSource(stream)

  if (!hasAudioWorklet(ctx)) {
    // Plain-http fallback: ScriptProcessorNode is deprecated but available everywhere.
    const framer = new Pcm16kFramer(ctx.sampleRate)
    const proc = ctx.createScriptProcessor(4096, 1, 1)
    const sink = ctx.createGain()
    sink.gain.value = 0
    proc.onaudioprocess = (event) => {
      framer.push(event.inputBuffer.getChannelData(0), (frame) => {
        onFrame(new Uint8Array(frame.buffer.slice(0)))
      })
    }
    source.connect(proc)
    // A script processor only runs while connected to the destination; the gain keeps it silent.
    proc.connect(sink)
    sink.connect(ctx.destination)
    return {
      setMuted: (muted) => {
        framer.muted = muted
      },
      stop: () => {
        try {
          proc.onaudioprocess = null
          source.disconnect()
          proc.disconnect()
          sink.disconnect()
        } catch {
          // ignore
        }
        void ctx.close().catch(() => undefined)
      },
    }
  }

  await ensureWorklet(ctx, RECORDER_PROCESSOR_NAME, RECORDER_SOURCE)
  const node = new AudioWorkletNode(ctx, RECORDER_PROCESSOR_NAME, {
    numberOfInputs: 1,
    numberOfOutputs: 0,
    channelCount: 1,
  })
  node.port.onmessage = (event: MessageEvent) => {
    const data = event.data as { type?: string; buffer?: ArrayBuffer }
    if (data?.type === 'pcm' && data.buffer) onFrame(new Uint8Array(data.buffer))
  }
  source.connect(node)
  return {
    setMuted: (muted) => node.port.postMessage({ type: 'mute', value: muted }),
    stop: () => {
      try {
        node.port.onmessage = null
        source.disconnect()
        node.disconnect()
      } catch {
        // ignore
      }
      void ctx.close().catch(() => undefined)
    },
  }
}
