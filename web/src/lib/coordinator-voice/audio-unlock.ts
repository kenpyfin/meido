/**
 * Browser audio plumbing for the Coordinator.
 * Nothing here runs on page load: the shared AudioContext and the microphone only start
 * inside a user click, as browser autoplay and privacy rules require.
 */

export const PLAYBACK_SAMPLE_RATE = 24000

let sharedContext: AudioContext | null = null

type AudioContextCtor = typeof AudioContext

function audioContextCtor(): AudioContextCtor | null {
  if (typeof window === 'undefined') return null
  const w = window as unknown as { AudioContext?: AudioContextCtor; webkitAudioContext?: AudioContextCtor }
  return w.AudioContext ?? w.webkitAudioContext ?? null
}

/** Lazy 24 kHz playback context. Call first from a click so it can resume. */
export function getAudioContext(): AudioContext {
  if (sharedContext && sharedContext.state !== 'closed') return sharedContext
  const Ctor = audioContextCtor()
  if (!Ctor) throw new Error('This browser has no Web Audio support.')
  sharedContext = new Ctor({ sampleRate: PLAYBACK_SAMPLE_RATE })
  return sharedContext
}

export async function unlockAudio(): Promise<AudioContext> {
  const ctx = getAudioContext()
  if (ctx.state === 'suspended') {
    await ctx.resume()
  }
  return ctx
}

export function hasSharedAudioContext(): boolean {
  return sharedContext != null && sharedContext.state !== 'closed'
}

/** Two-harmonic parlor chime (C5 and E5). No audio files. */
export function playChime(): void {
  let ctx: AudioContext
  try {
    ctx = getAudioContext()
  } catch {
    return
  }
  if (ctx.state === 'suspended') {
    // A chime outside a click may stay silent. That is fine: the badge still shows.
    void ctx.resume().catch(() => undefined)
  }
  const now = ctx.currentTime
  const master = ctx.createGain()
  master.gain.setValueAtTime(0.0001, now)
  master.gain.exponentialRampToValueAtTime(0.18, now + 0.02)
  master.gain.exponentialRampToValueAtTime(0.0001, now + 1.2)
  master.connect(ctx.destination)
  for (const [freq, level] of [
    [523.25, 1],
    [659.25, 0.7],
  ] as const) {
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    osc.type = 'sine'
    osc.frequency.setValueAtTime(freq, now)
    gain.gain.setValueAtTime(level, now)
    osc.connect(gain)
    gain.connect(master)
    osc.start(now)
    osc.stop(now + 1.25)
  }
}

export type MediaSessionHandlers = {
  onPause?: () => void
  onPlay?: () => void
}

/** Lock-screen and headset controls while a briefing or call is active. */
export function setupMediaSession(title: string, handlers: MediaSessionHandlers = {}): () => void {
  if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return () => undefined
  const session = navigator.mediaSession
  try {
    session.metadata = new MediaMetadata({ title, artist: 'Meido Coordinator' })
    session.setActionHandler('pause', handlers.onPause ?? null)
    session.setActionHandler('play', handlers.onPlay ?? null)
  } catch {
    // Some browsers reject unknown actions.
  }
  return () => {
    try {
      session.metadata = null
      session.setActionHandler('pause', null)
      session.setActionHandler('play', null)
    } catch {
      // ignore
    }
  }
}

export type LevelMeter = { read: () => number; stop: () => void }

/** RMS level of a microphone stream, 0 to 1. Uses its own context so the stream rate never conflicts. */
export function createLevelMeter(stream: MediaStream): LevelMeter {
  const Ctor = audioContextCtor()
  if (!Ctor) return { read: () => 0, stop: () => undefined }
  const ctx = new Ctor()
  const source = ctx.createMediaStreamSource(stream)
  const analyser = ctx.createAnalyser()
  analyser.fftSize = 512
  source.connect(analyser)
  const data = new Uint8Array(analyser.fftSize)
  return {
    read: () => {
      analyser.getByteTimeDomainData(data)
      let sum = 0
      for (let i = 0; i < data.length; i += 1) {
        const v = (data[i] - 128) / 128
        sum += v * v
      }
      return Math.min(1, Math.sqrt(sum / data.length) * 3)
    },
    stop: () => {
      try {
        source.disconnect()
      } catch {
        // ignore
      }
      void ctx.close().catch(() => undefined)
    },
  }
}

/**
 * Chromium and Firefox hide `navigator.mediaDevices` on plain http unless the host is localhost.
 * Meido cannot lift that from the page, so name the one-time browser setting with this address.
 */
export function microphoneUnavailableMessage(): string {
  const origin = typeof window !== 'undefined' ? window.location.origin : ''
  if (typeof window !== 'undefined' && window.isSecureContext === false && origin.startsWith('http://')) {
    return (
      `The browser keeps the microphone off for ${origin}. In Chrome or Edge, add that address at ` +
      'chrome://flags/#unsafely-treat-insecure-origin-as-secure, relaunch, and press Voice again. ' +
      'Typed messages and spoken briefings work now.'
    )
  }
  return 'This browser cannot open a microphone. Type instead.'
}

/** Open the microphone. Only call from a user click. */
export async function openMicrophone(): Promise<MediaStream> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    throw new Error(microphoneUnavailableMessage())
  }
  try {
    return await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    })
  } catch (err) {
    const name = err instanceof DOMException ? err.name : ''
    if (name === 'NotAllowedError' || name === 'SecurityError') {
      throw new Error('Microphone access is blocked. Allow it in the browser, then press Voice again.')
    }
    if (name === 'NotFoundError') {
      throw new Error('No microphone found. Connect one, then press Voice again.')
    }
    throw new Error('The microphone could not be opened.')
  }
}

/** Stop every track. Safe to call twice. */
export function stopStream(stream: MediaStream | null | undefined): void {
  if (!stream) return
  for (const track of stream.getTracks()) {
    try {
      track.stop()
    } catch {
      // ignore
    }
  }
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  const step = 0x8000
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode(...bytes.subarray(i, i + step))
  }
  return btoa(binary)
}

export function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64)
  const out = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i)
  return out
}
