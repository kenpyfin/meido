/**
 * Gemini Live through the Meido bridge. The browser opens a WebSocket to Meido with a
 * 30 second single-use ticket; the server holds the Gemini key, builds the `setup` frame, and
 * relays audio and tool frames. The bridge drops any browser `setup` frame.
 */

import { api } from '../../api/client'
import {
  base64ToBytes,
  bytesToBase64,
  openMicrophone,
  stopStream,
  unlockAudio,
} from './audio-unlock'
import { PcmStreamPlayer } from './pcm-player'
import { executeCoordinatorTool, parseToolArgs } from './tool-executor'
import { startRecorder, type RecorderHandle } from './worklets'
import type {
  CoordinatorTransport,
  CoordinatorTransportEvents,
  CoordinatorVoiceState,
  ToolExecutorDeps,
  TransportOptions,
} from './types'

type GeminiMessage = {
  setupComplete?: unknown
  serverContent?: {
    modelTurn?: { parts?: Array<{ inlineData?: { data?: string; mimeType?: string }; text?: string }> }
    interrupted?: boolean
    turnComplete?: boolean
    generationComplete?: boolean
    inputTranscription?: { text?: string }
    outputTranscription?: { text?: string }
  }
  toolCall?: { functionCalls?: Array<{ id?: string; name?: string; args?: unknown }> }
  goAway?: unknown
  sessionResumptionUpdate?: { newHandle?: string; resumable?: boolean }
  meido_error?: string
}

export type GeminiHandlerDeps = {
  send: (frame: Record<string, unknown>) => void
  events: CoordinatorTransportEvents
  tools: ToolExecutorDeps
  /** Raw 24 kHz PCM from the model. */
  onAudio: (bytes: Uint8Array) => void
  onInterrupted: () => void
  onTurnComplete: () => void
  onGoAway: () => void
  onSetupComplete: () => void
  now?: () => number
}

/** Pure reducer for parsed Gemini Live frames. */
export class GeminiMessageHandler {
  private userBuf = ''
  private assistantBuf = ''
  private seq = 0
  private state: CoordinatorVoiceState = 'connecting'
  resumeHandle: string | null = null

  constructor(private readonly deps: GeminiHandlerDeps) {}

  get currentState(): CoordinatorVoiceState {
    return this.state
  }

  setState(next: CoordinatorVoiceState): void {
    if (this.state === next) return
    this.state = next
    this.deps.events.onState(next)
  }

  private at(): number {
    return (this.deps.now ?? Date.now)()
  }

  private flushUser(): void {
    const text = this.userBuf.trim()
    this.userBuf = ''
    if (!text) return
    this.deps.events.onTranscript({
      id: `u:${(this.seq += 1)}`,
      role: 'user',
      text,
      final: true,
      at: this.at(),
      source: 'voice',
    })
  }

  private flushAssistant(): void {
    const text = this.assistantBuf.trim()
    this.assistantBuf = ''
    if (!text) return
    this.deps.events.onTranscript({
      id: `a:${(this.seq += 1)}`,
      role: 'assistant',
      text,
      final: true,
      at: this.at(),
      source: 'voice',
    })
  }

  async handle(message: GeminiMessage): Promise<void> {
    if (message.meido_error) {
      this.deps.events.onError(message.meido_error)
      return
    }
    if (message.setupComplete !== undefined) {
      this.deps.onSetupComplete()
      this.setState('listening')
    }
    const update = message.sessionResumptionUpdate
    if (update?.newHandle && update.resumable !== false) this.resumeHandle = update.newHandle
    if (message.goAway !== undefined) this.deps.onGoAway()

    const content = message.serverContent
    if (content) {
      if (content.interrupted) {
        this.deps.onInterrupted()
        this.flushAssistant()
        this.setState('listening')
      }
      if (content.inputTranscription?.text) {
        this.userBuf += content.inputTranscription.text
        this.setState('thinking')
      }
      if (content.outputTranscription?.text) {
        this.flushUser()
        this.assistantBuf += content.outputTranscription.text
      }
      for (const part of content.modelTurn?.parts ?? []) {
        const data = part.inlineData?.data
        if (data) {
          this.flushUser()
          this.setState('speaking')
          this.deps.onAudio(base64ToBytes(data))
        }
      }
      if (content.turnComplete) {
        this.flushUser()
        this.flushAssistant()
        this.deps.onTurnComplete()
      }
    }

    const calls = message.toolCall?.functionCalls ?? []
    if (calls.length > 0) {
      this.setState('thinking')
      const responses: Array<Record<string, unknown>> = []
      for (const call of calls) {
        const name = call.name ?? ''
        const outcome = await executeCoordinatorTool(name, parseToolArgs(call.args), this.deps.tools)
        responses.push({ id: call.id, name, response: { output: outcome.output } })
      }
      this.deps.send({ toolResponse: { functionResponses: responses } })
    }
  }

  userText(text: string): void {
    this.deps.send({
      clientContent: { turns: [{ role: 'user', parts: [{ text }] }], turnComplete: true },
    })
  }

  briefingNotice(text: string): void {
    this.deps.send({
      clientContent: {
        turns: [
          {
            role: 'user',
            parts: [
              {
                text: `[System notice, not from the operator] A persona just finished. Tell the operator this briefing in two or three plain sentences: ${text}`,
              },
            ],
          },
        ],
        turnComplete: true,
      },
    })
  }
}

const SETUP_TIMEOUT_MS = 15_000
const MAX_RECONNECTS = 3

type Session = { ws: WebSocket; setup: Promise<void> }

export class GeminiWsTransport implements CoordinatorTransport {
  private stream: MediaStream | null = null
  private recorder: RecorderHandle | null = null
  private player: PcmStreamPlayer | null = null
  private session: Session | null = null
  private handler: GeminiMessageHandler | null = null
  private muted = false
  private closed = false
  private reconnecting = false
  private reconnects = 0
  private pendingNotices: string[] = []
  private ready = false

  constructor(private readonly options: TransportOptions) {}

  private sendFrame = (frame: Record<string, unknown>): void => {
    if (this.session?.ws.readyState === WebSocket.OPEN) {
      this.session.ws.send(JSON.stringify(frame))
    }
  }

  private buildHandler(): GeminiMessageHandler {
    const { events, tools } = this.options
    return new GeminiMessageHandler({
      send: this.sendFrame,
      events,
      tools,
      onAudio: (bytes) => this.player?.pushPcm(bytes),
      onInterrupted: () => this.player?.clear(),
      onTurnComplete: () => {
        this.player?.end()
        void this.player?.waitForDrain().then(() => {
          if (!this.closed && this.handler?.currentState === 'speaking') {
            this.handler.setState('listening')
          }
          this.flushNotices()
        })
        this.flushNotices()
      },
      onGoAway: () => void this.reconnect(),
      onSetupComplete: () => {
        this.ready = true
      },
    })
  }

  private async openSession(resumeHandle: string | null): Promise<Session> {
    const info = await api<{ ok: boolean; session_id: string; ws_ticket: string }>(
      '/api/coordinator/voice/gemini-session',
      {
        method: 'POST',
        body: JSON.stringify({
          chat_id: this.options.getChatId() ?? undefined,
          history: this.options.getHistory(),
          resume_handle: resumeHandle ?? undefined,
        }),
      },
    )
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:'
    const url =
      `${proto}//${location.host}/api/coordinator/voice/gemini-ws` +
      `?session_id=${encodeURIComponent(info.session_id)}&ticket=${encodeURIComponent(info.ws_ticket)}`
    const ws = new WebSocket(url)
    let settleSetup: { resolve: () => void; reject: (e: Error) => void }
    const setup = new Promise<void>((resolve, reject) => {
      settleSetup = { resolve, reject }
    })
    const timer = window.setTimeout(
      () => settleSetup.reject(new Error('Gemini Live did not answer in time.')),
      SETUP_TIMEOUT_MS,
    )
    ws.onmessage = (event: MessageEvent) => {
      if (typeof event.data !== 'string') return
      let parsed: GeminiMessage
      try {
        parsed = JSON.parse(event.data) as GeminiMessage
      } catch {
        return
      }
      if (parsed.setupComplete !== undefined) {
        window.clearTimeout(timer)
        settleSetup.resolve()
      }
      if (parsed.meido_error && !this.ready) {
        window.clearTimeout(timer)
        settleSetup.reject(new Error(parsed.meido_error))
      }
      if (this.session?.ws === ws || !this.session) {
        void this.handler?.handle(parsed)
      }
    }
    ws.onerror = () => {
      window.clearTimeout(timer)
      settleSetup.reject(new Error('The live connection failed.'))
    }
    ws.onclose = () => {
      window.clearTimeout(timer)
      settleSetup.reject(new Error('The live connection closed.'))
      // Only a call that finished setup may reconnect; a failed first connect reports its own error.
      if (!this.ready || this.closed || this.reconnecting || this.session?.ws !== ws) return
      void this.reconnect()
    }
    return { ws, setup }
  }

  async connect(): Promise<void> {
    this.closed = false
    this.ready = false
    const { events } = this.options
    events.onState('connecting')
    try {
      await unlockAudio()
      this.player = new PcmStreamPlayer()
      await this.player.init()
      this.stream = await openMicrophone()
      this.handler = this.buildHandler()
      const session = await this.openSession(null)
      this.session = session
      await session.setup
      this.recorder = await startRecorder(this.stream, (frame) => {
        if (this.muted || !this.ready) return
        this.sendFrame({
          realtimeInput: {
            audio: { data: bytesToBase64(frame), mimeType: 'audio/pcm;rate=16000' },
          },
        })
      })
      this.recorder.setMuted(this.muted)
    } catch (err) {
      this.disconnect()
      const message = err instanceof Error ? err.message : 'The live call could not start.'
      events.onError(message)
      throw err instanceof Error ? err : new Error(message)
    }
  }

  /** Move to a fresh socket, resuming the Gemini session from its cached handle. */
  private async reconnect(): Promise<void> {
    if (this.closed || this.reconnecting) return
    if (this.reconnects >= MAX_RECONNECTS) {
      this.options.events.onError('The live call ended. Press Voice to start again.')
      this.disconnect()
      return
    }
    this.reconnecting = true
    this.reconnects += 1
    const old = this.session
    try {
      const next = await this.openSession(this.handler?.resumeHandle ?? null)
      if (this.closed) {
        next.ws.onclose = null
        next.ws.close()
        return
      }
      await next.setup
      if (this.closed) {
        next.ws.onclose = null
        next.ws.close()
        return
      }
      this.session = next
      old?.ws.close()
      this.reconnecting = false
      this.reconnects = 0
    } catch {
      this.reconnecting = false
      this.options.events.onError('The live call ended. Press Voice to start again.')
      this.disconnect()
    }
  }

  private flushNotices(): void {
    if (!this.handler || this.pendingNotices.length === 0) return
    const state = this.handler.currentState
    if (state === 'speaking' || state === 'thinking') return
    const next = this.pendingNotices.shift()
    if (next) this.handler.briefingNotice(next)
  }

  setMuted(muted: boolean): void {
    this.muted = muted
    this.recorder?.setMuted(muted)
    for (const track of this.stream?.getAudioTracks() ?? []) track.enabled = !muted
  }

  sendUserText(text: string): void {
    const trimmed = text.trim()
    if (!trimmed || !this.handler) return
    this.player?.clear()
    this.handler.userText(trimmed)
  }

  injectBriefingNotice(text: string): void {
    if (!this.handler) return
    this.pendingNotices.push(text)
    this.flushNotices()
  }

  interrupt(): void {
    this.player?.clear()
    this.handler?.setState('listening')
  }

  disconnect(): void {
    this.closed = true
    this.pendingNotices = []
    this.recorder?.stop()
    this.recorder = null
    stopStream(this.stream)
    this.stream = null
    if (this.session) {
      this.session.ws.onclose = null
      this.session.ws.onerror = null
      try {
        this.session.ws.close()
      } catch {
        // ignore
      }
    }
    this.session = null
    this.player?.dispose()
    this.player = null
    this.handler = null
    this.ready = false
    this.options.events.onState('idle')
  }
}
