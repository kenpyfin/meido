/**
 * Voice for any Meido model: browser speech recognition (or a recorded utterance sent to
 * `/api/coordinator/stt`) -> `/api/coordinator/chat` on the chosen provider -> spoken reply
 * through `/api/coordinator/tts`. No realtime API is needed, so Claude, DeepSeek, GPT-5,
 * OpenRouter, and local models all work.
 */

import { applyChatActions } from './tool-executor'
import {
  createLevelMeter,
  openMicrophone,
  stopStream,
  unlockAudio,
  type LevelMeter,
} from './audio-unlock'
import { postCoordinatorChat, postCoordinatorStt } from './coordinator-api'
import { PcmStreamPlayer, speakCoordinatorText, type SpeechHandle } from './pcm-player'
import type { CoordinatorTransport, CoordinatorTurn, TransportOptions } from './types'

type RecognitionResultLike = { isFinal: boolean; 0: { transcript: string } }
type RecognitionEventLike = {
  resultIndex: number
  results: ArrayLike<RecognitionResultLike>
}
type RecognitionLike = {
  continuous: boolean
  interimResults: boolean
  lang: string
  onresult: ((event: RecognitionEventLike) => void) | null
  onerror: ((event: { error?: string }) => void) | null
  onend: (() => void) | null
  start: () => void
  abort: () => void
}
type RecognitionCtor = new () => RecognitionLike

export function recognitionCtor(): RecognitionCtor | null {
  if (typeof window === 'undefined') return null
  const w = window as unknown as {
    SpeechRecognition?: RecognitionCtor
    webkitSpeechRecognition?: RecognitionCtor
  }
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null
}

/** Voice activity thresholds for the recorded-utterance fallback. */
export const VAD_LEVEL = 0.08
export const VAD_SILENCE_MS = 900
export const VAD_MIN_SPEECH_MS = 400
export const VAD_MAX_UTTERANCE_MS = 30_000
const VAD_TICK_MS = 80
const QUEUE_MAX = 4

export type VadState = { recording: boolean; startedAt: number; lastVoiceAt: number }
export type VadAction = 'none' | 'start' | 'stop' | 'discard'

/** One VAD tick. Pure so the segmentation rules are testable. */
export function vadStep(state: VadState, level: number, now: number): VadAction {
  if (!state.recording) {
    return level >= VAD_LEVEL ? 'start' : 'none'
  }
  const spoke = now - state.startedAt
  if (spoke >= VAD_MAX_UTTERANCE_MS) return 'stop'
  if (now - state.lastVoiceAt >= VAD_SILENCE_MS) {
    return state.lastVoiceAt - state.startedAt >= VAD_MIN_SPEECH_MS ? 'stop' : 'discard'
  }
  return 'none'
}

function pickRecorderMime(): { mime: string; fileName: string } {
  if (typeof MediaRecorder !== 'undefined') {
    for (const [mime, fileName] of [
      ['audio/webm;codecs=opus', 'utterance.webm'],
      ['audio/webm', 'utterance.webm'],
      ['audio/mp4', 'utterance.m4a'],
    ] as const) {
      if (MediaRecorder.isTypeSupported(mime)) return { mime, fileName }
    }
  }
  return { mime: '', fileName: 'utterance.webm' }
}

export class StitchedVoiceTransport implements CoordinatorTransport {
  private stream: MediaStream | null = null
  private meter: LevelMeter | null = null
  private player: PcmStreamPlayer | null = null
  private recognition: RecognitionLike | null = null
  private recorder: MediaRecorder | null = null
  private recorderChunks: Blob[] = []
  private vad: VadState = { recording: false, startedAt: 0, lastVoiceAt: 0 }
  private timer: number | null = null
  private speech: SpeechHandle | null = null
  private queue: Array<() => Promise<void>> = []
  private pumping = false
  private closed = true
  private muted = false
  private busy = false

  constructor(private readonly options: TransportOptions) {}

  async connect(): Promise<void> {
    this.closed = false
    const { events } = this.options
    events.onState('connecting')
    try {
      await unlockAudio()
      this.player = new PcmStreamPlayer()
      await this.player.init()
      this.stream = await openMicrophone()
      this.meter = createLevelMeter(this.stream)
      const Ctor = recognitionCtor()
      if (Ctor) this.startRecognition(Ctor)
      this.timer = window.setInterval(() => this.tick(), VAD_TICK_MS)
      events.onState('listening')
    } catch (err) {
      this.disconnect()
      const message = err instanceof Error ? err.message : 'Voice could not start.'
      events.onError(message)
      throw err instanceof Error ? err : new Error(message)
    }
  }

  // --- input: browser speech recognition -----------------------------------

  private startRecognition(Ctor: RecognitionCtor): void {
    const rec = new Ctor()
    rec.continuous = true
    rec.interimResults = true
    rec.lang = typeof navigator !== 'undefined' && navigator.language ? navigator.language : 'en-US'
    rec.onresult = (event) => {
      if (this.busy || this.muted) return
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const result = event.results[i]
        const text = result[0].transcript.trim()
        if (!text) continue
        if (result.isFinal) {
          this.enqueueUtterance(text)
        } else {
          this.options.events.onTranscript({
            id: 'u:interim',
            role: 'user',
            text,
            final: false,
            at: Date.now(),
            source: 'voice',
          })
        }
      }
    }
    rec.onerror = (event) => {
      if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
        // Recognition is blocked. The recorded-utterance path takes over.
        this.recognition = null
      }
    }
    rec.onend = () => {
      if (this.closed || !this.recognition) return
      // The browser ends recognition after silence. Restart unless we are busy or muted.
      window.setTimeout(() => this.resumeRecognition(), 250)
    }
    this.recognition = rec
    this.resumeRecognition()
  }

  private resumeRecognition(): void {
    if (this.closed || !this.recognition || this.busy || this.muted) return
    try {
      this.recognition.start()
    } catch {
      // Already started.
    }
  }

  private pauseRecognition(): void {
    try {
      this.recognition?.abort()
    } catch {
      // ignore
    }
  }

  // --- input: recorded utterances (no SpeechRecognition, or it was blocked) --

  private tick(): void {
    if (this.closed || !this.meter) return
    const level = this.meter.read()
    this.options.events.onLevel?.(this.muted ? 0 : level)
    if (this.recognition || this.busy || this.muted) return
    const now = Date.now()
    if (this.vad.recording && level >= VAD_LEVEL) this.vad.lastVoiceAt = now
    const action = vadStep(this.vad, level, now)
    if (action === 'start') this.startUtterance(now)
    else if (action === 'stop') this.finishUtterance(true)
    else if (action === 'discard') this.finishUtterance(false)
  }

  private startUtterance(now: number): void {
    if (!this.stream || typeof MediaRecorder === 'undefined') return
    const { mime } = pickRecorderMime()
    try {
      this.recorder = new MediaRecorder(this.stream, mime ? { mimeType: mime } : undefined)
    } catch {
      this.options.events.onError('This browser cannot record audio for Voice.')
      return
    }
    this.recorderChunks = []
    this.recorder.ondataavailable = (e: BlobEvent) => {
      if (e.data.size > 0) this.recorderChunks.push(e.data)
    }
    this.recorder.start()
    this.vad = { recording: true, startedAt: now, lastVoiceAt: now }
  }

  private finishUtterance(keep: boolean): void {
    const recorder = this.recorder
    this.vad = { recording: false, startedAt: 0, lastVoiceAt: 0 }
    this.recorder = null
    if (!recorder) return
    const { fileName } = pickRecorderMime()
    recorder.onstop = () => {
      const chunks = this.recorderChunks
      this.recorderChunks = []
      if (!keep || this.closed || chunks.length === 0) return
      const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' })
      this.enqueue(async () => {
        this.options.events.onState('thinking')
        try {
          const text = await postCoordinatorStt(blob, fileName)
          if (text) await this.runUtterance(text, 'voice')
        } catch (err) {
          this.options.events.onError(err instanceof Error ? err.message : 'That recording could not be read.')
        }
        if (!this.closed) this.options.events.onState('listening')
      })
    }
    try {
      recorder.stop()
    } catch {
      // ignore
    }
  }

  // --- serial work queue: one utterance or briefing at a time ---------------

  private enqueue(job: () => Promise<void>): void {
    if (this.closed) return
    if (this.queue.length >= QUEUE_MAX) this.queue.shift()
    this.queue.push(job)
    void this.pump()
  }

  private async pump(): Promise<void> {
    if (this.pumping) return
    this.pumping = true
    try {
      while (this.queue.length > 0 && !this.closed) {
        const job = this.queue.shift()
        if (!job) break
        this.busy = true
        this.pauseRecognition()
        try {
          await job()
        } finally {
          this.busy = false
        }
      }
    } finally {
      this.pumping = false
      if (!this.closed) {
        this.options.events.onState('listening')
        this.resumeRecognition()
      }
    }
  }

  private enqueueUtterance(text: string): void {
    this.enqueue(() => this.runUtterance(text, 'voice'))
  }

  private async speak(text: string): Promise<void> {
    if (!this.player || this.closed) return
    this.speech = speakCoordinatorText({
      chatId: this.options.getChatId(),
      text,
      player: this.player,
      onStart: () => this.options.events.onState('speaking'),
    })
    try {
      await this.speech.done
    } catch (err) {
      this.options.events.onError(err instanceof Error ? err.message : 'The reply could not be spoken.')
    } finally {
      this.speech = null
    }
  }

  private async runUtterance(text: string, source: 'voice' | 'text'): Promise<void> {
    const { events } = this.options
    // Read history first: the host adds this turn when the transcript event fires.
    const history: CoordinatorTurn[] = this.options.getHistory()
    events.onTranscript({
      id: `u:${Date.now()}`,
      role: 'user',
      text,
      final: true,
      at: Date.now(),
      source,
    })
    events.onState('thinking')
    try {
      const res = await postCoordinatorChat(this.options.getChatId(), text, history)
      await applyChatActions(res.actions, this.options.tools)
      if (res.reply) {
        events.onTranscript({
          id: `a:${Date.now()}`,
          role: 'assistant',
          text: res.reply,
          final: true,
          at: Date.now(),
          source,
        })
        await this.speak(res.reply)
      }
    } catch (err) {
      events.onError(err instanceof Error ? err.message : 'The Coordinator could not answer.')
    }
  }

  // --- CoordinatorTransport --------------------------------------------------

  setMuted(muted: boolean): void {
    this.muted = muted
    for (const track of this.stream?.getAudioTracks() ?? []) track.enabled = !muted
    if (muted) this.pauseRecognition()
    else this.resumeRecognition()
  }

  sendUserText(text: string): void {
    const trimmed = text.trim()
    if (!trimmed) return
    this.enqueue(() => this.runUtterance(trimmed, 'text'))
  }

  injectBriefingNotice(text: string): void {
    this.enqueue(async () => {
      this.options.events.onTranscript({
        id: `b:${Date.now()}`,
        role: 'assistant',
        text,
        final: true,
        at: Date.now(),
        source: 'voice',
      })
      await this.speak(text)
    })
  }

  interrupt(): void {
    this.speech?.cancel()
  }

  disconnect(): void {
    this.closed = true
    this.queue = []
    if (this.timer != null) {
      window.clearInterval(this.timer)
      this.timer = null
    }
    this.speech?.cancel()
    this.speech = null
    if (this.recognition) {
      const rec = this.recognition
      this.recognition = null
      rec.onend = null
      try {
        rec.abort()
      } catch {
        // ignore
      }
    }
    if (this.recorder) {
      this.recorder.onstop = null
      try {
        this.recorder.stop()
      } catch {
        // ignore
      }
      this.recorder = null
    }
    this.recorderChunks = []
    this.meter?.stop()
    this.meter = null
    stopStream(this.stream)
    this.stream = null
    this.player?.dispose()
    this.player = null
    this.busy = false
    this.pumping = false
    this.options.events.onState('idle')
  }
}
