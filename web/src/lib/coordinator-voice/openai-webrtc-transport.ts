/**
 * OpenAI Realtime over browser WebRTC. The server only brokers the SDP offer and builds the
 * session (instructions, tools, truncation); the key never reaches the browser.
 */

import { api } from '../../api/client'
import { openMicrophone, stopStream } from './audio-unlock'
import { HISTORY_TURNS } from './transcript-history'
import { executeCoordinatorTool } from './tool-executor'
import type {
  CoordinatorTransport,
  CoordinatorTransportEvents,
  CoordinatorTurn,
  CoordinatorVoiceState,
  ToolExecutorDeps,
  TransportOptions,
} from './types'

type RealtimeEvent = Record<string, unknown> & { type?: string }

export type OpenAiHandlerDeps = {
  send: (event: Record<string, unknown>) => void
  events: CoordinatorTransportEvents
  tools: ToolExecutorDeps
  now?: () => number
}

/**
 * Pure event reducer for the `oai-events` data channel. Handles the GA event names and the
 * older beta aliases, so a model or API revision does not silence the call.
 */
export class OpenAiEventHandler {
  private readonly handledCalls = new Set<string>()
  private readonly assistantText = new Map<string, string>()
  private state: CoordinatorVoiceState = 'connecting'
  private seq = 0

  constructor(private readonly deps: OpenAiHandlerDeps) {}

  get currentState(): CoordinatorVoiceState {
    return this.state
  }

  private setState(next: CoordinatorVoiceState): void {
    if (this.state === next) return
    this.state = next
    this.deps.events.onState(next)
  }

  markOpen(): void {
    this.setState('listening')
  }

  private id(prefix: string, raw: unknown): string {
    return typeof raw === 'string' && raw ? `${prefix}:${raw}` : `${prefix}:${(this.seq += 1)}`
  }

  private at(): number {
    return (this.deps.now ?? Date.now)()
  }

  async handle(raw: string): Promise<void> {
    let event: RealtimeEvent
    try {
      event = JSON.parse(raw) as RealtimeEvent
    } catch {
      return
    }
    switch (event.type) {
      case 'input_audio_buffer.speech_started':
        this.setState('listening')
        break
      case 'input_audio_buffer.speech_stopped':
        this.setState('thinking')
        break
      case 'conversation.item.input_audio_transcription.completed': {
        const text = typeof event.transcript === 'string' ? event.transcript.trim() : ''
        if (text) {
          this.deps.events.onTranscript({
            id: this.id('u', event.item_id),
            role: 'user',
            text,
            final: true,
            at: this.at(),
            source: 'voice',
          })
        }
        break
      }
      case 'response.created':
        this.setState('thinking')
        break
      case 'output_audio_buffer.started':
        this.setState('speaking')
        break
      case 'output_audio_buffer.stopped':
      case 'output_audio_buffer.cleared':
        this.setState('listening')
        break
      case 'response.output_audio_transcript.delta':
      case 'response.audio_transcript.delta': {
        const key = String(event.item_id ?? event.response_id ?? 'a')
        const delta = typeof event.delta === 'string' ? event.delta : ''
        const text = (this.assistantText.get(key) ?? '') + delta
        this.assistantText.set(key, text)
        this.setState('speaking')
        this.deps.events.onTranscript({
          id: `a:${key}`,
          role: 'assistant',
          text,
          final: false,
          at: this.at(),
          source: 'voice',
        })
        break
      }
      case 'response.output_audio_transcript.done':
      case 'response.audio_transcript.done': {
        const key = String(event.item_id ?? event.response_id ?? 'a')
        const text =
          (typeof event.transcript === 'string' ? event.transcript : this.assistantText.get(key)) ?? ''
        this.assistantText.delete(key)
        if (text.trim()) {
          this.deps.events.onTranscript({
            id: `a:${key}`,
            role: 'assistant',
            text: text.trim(),
            final: true,
            at: this.at(),
            source: 'voice',
          })
        }
        break
      }
      case 'response.function_call_arguments.done':
        await this.runCall(event)
        break
      case 'response.done':
        // A text-only or tool-only response never opens the audio buffer.
        if (this.state === 'thinking') this.setState('listening')
        break
      case 'error': {
        const err = event.error as { message?: string } | undefined
        this.deps.events.onError(String(err?.message ?? 'The live call reported an error.'))
        break
      }
      default:
        break
    }
  }

  private async runCall(event: RealtimeEvent): Promise<void> {
    const callId = typeof event.call_id === 'string' ? event.call_id : ''
    const name = typeof event.name === 'string' ? event.name : ''
    if (!callId || !name || this.handledCalls.has(callId)) return
    this.handledCalls.add(callId)
    this.setState('thinking')
    const outcome = await executeCoordinatorTool(name, event.arguments, this.deps.tools)
    this.deps.send({
      type: 'conversation.item.create',
      item: { type: 'function_call_output', call_id: callId, output: outcome.output },
    })
    this.deps.send({ type: 'response.create' })
  }

  /** Typed text mid-call: interrupt, add the user turn, ask for a reply. */
  userText(text: string): void {
    this.deps.send({ type: 'response.cancel' })
    this.deps.send({
      type: 'conversation.item.create',
      item: { type: 'message', role: 'user', content: [{ type: 'input_text', text }] },
    })
    this.deps.send({ type: 'response.create' })
  }

  /** Ask the model to say a briefing in its own words. */
  briefingNotice(text: string): void {
    this.deps.send({
      type: 'conversation.item.create',
      item: {
        type: 'message',
        role: 'user',
        content: [
          {
            type: 'input_text',
            text: `[System notice, not from the operator] A persona just finished. Tell the operator this briefing in two or three plain sentences: ${text}`,
          },
        ],
      },
    })
    this.deps.send({ type: 'response.create' })
  }
}

const CHANNEL_OPEN_TIMEOUT_MS = 12_000

export class OpenAiWebRtcTransport implements CoordinatorTransport {
  private pc: RTCPeerConnection | null = null
  private channel: RTCDataChannel | null = null
  private audio: HTMLAudioElement | null = null
  private stream: MediaStream | null = null
  private handler: OpenAiEventHandler | null = null
  private pendingNotices: string[] = []
  private closed = false

  constructor(private readonly options: TransportOptions) {}

  private sendEvent = (event: Record<string, unknown>): void => {
    if (this.channel?.readyState === 'open') this.channel.send(JSON.stringify(event))
  }

  async connect(): Promise<void> {
    this.closed = false
    const { events } = this.options
    events.onState('connecting')
    try {
      this.stream = await openMicrophone()
      const pc = new RTCPeerConnection()
      this.pc = pc
      const audio = document.createElement('audio')
      audio.autoplay = true
      this.audio = audio
      pc.ontrack = (e) => {
        audio.srcObject = e.streams[0]
      }
      pc.onconnectionstatechange = () => {
        if (this.closed) return
        if (pc.connectionState === 'failed' || pc.connectionState === 'disconnected') {
          events.onError('The live call dropped. Press Voice to start again.')
          this.disconnect()
        }
      }
      for (const track of this.stream.getAudioTracks()) pc.addTrack(track, this.stream)

      this.handler = new OpenAiEventHandler({
        send: this.sendEvent,
        events,
        tools: this.options.tools,
      })
      const channel = pc.createDataChannel('oai-events')
      this.channel = channel
      const opened = new Promise<void>((resolve, reject) => {
        const timer = window.setTimeout(
          () => reject(new Error('The live call did not open in time.')),
          CHANNEL_OPEN_TIMEOUT_MS,
        )
        channel.onopen = () => {
          window.clearTimeout(timer)
          resolve()
        }
      })
      channel.onmessage = (message: MessageEvent) => {
        if (typeof message.data === 'string') {
          void this.handler?.handle(message.data).then(() => this.flushNotices())
        }
      }

      const offer = await pc.createOffer()
      await pc.setLocalDescription(offer)
      const answer = await api<{ ok: boolean; sdp_answer: string }>(
        '/api/coordinator/voice/openai-sdp',
        {
          method: 'POST',
          body: JSON.stringify({
            chat_id: this.options.getChatId() ?? undefined,
            sdp: offer.sdp,
            history: this.options.getHistory(),
          }),
        },
      )
      await pc.setRemoteDescription({ type: 'answer', sdp: answer.sdp_answer })
      await opened
      this.seedHistory(this.options.getHistory())
      this.handler.markOpen()
    } catch (err) {
      this.disconnect()
      const message = err instanceof Error ? err.message : 'The live call could not start.'
      events.onError(message)
      throw err instanceof Error ? err : new Error(message)
    }
  }

  /** Replay recent Headmaid turns into the live session without triggering a reply. */
  private seedHistory(turns: CoordinatorTurn[]): void {
    const keep = turns.slice(-HISTORY_TURNS)
    for (const turn of keep) {
      const text = turn.text.trim()
      if (!text) continue
      if (turn.role === 'user') {
        this.sendEvent({
          type: 'conversation.item.create',
          item: {
            type: 'message',
            role: 'user',
            content: [{ type: 'input_text', text }],
          },
        })
      } else if (turn.role === 'assistant') {
        this.sendEvent({
          type: 'conversation.item.create',
          item: {
            type: 'message',
            role: 'assistant',
            content: [{ type: 'output_text', text }],
          },
        })
      }
    }
  }

  private flushNotices(): void {
    if (!this.handler || this.pendingNotices.length === 0) return
    if (this.handler.currentState === 'speaking' || this.handler.currentState === 'thinking') return
    const next = this.pendingNotices.shift()
    if (next) this.handler.briefingNotice(next)
  }

  setMuted(muted: boolean): void {
    for (const track of this.stream?.getAudioTracks() ?? []) track.enabled = !muted
  }

  sendUserText(text: string): void {
    const trimmed = text.trim()
    if (!trimmed || !this.handler) return
    this.handler.userText(trimmed)
  }

  injectBriefingNotice(text: string): void {
    if (!this.handler) return
    this.pendingNotices.push(text)
    this.flushNotices()
  }

  interrupt(): void {
    this.sendEvent({ type: 'response.cancel' })
    this.sendEvent({ type: 'output_audio_buffer.clear' })
  }

  disconnect(): void {
    this.closed = true
    this.pendingNotices = []
    try {
      this.channel?.close()
    } catch {
      // ignore
    }
    try {
      this.pc?.close()
    } catch {
      // ignore
    }
    if (this.audio) {
      this.audio.pause()
      this.audio.srcObject = null
    }
    stopStream(this.stream)
    this.channel = null
    this.pc = null
    this.audio = null
    this.stream = null
    this.handler = null
    this.options.events.onState('idle')
  }
}
