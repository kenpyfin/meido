import { beforeEach, describe, expect, it, vi } from 'vitest'

const apiMock = vi.fn()
vi.mock('../../api/client', () => ({
  api: (...args: unknown[]) => apiMock(...args),
  makeHeaders: () => ({}),
}))

import { GeminiMessageHandler } from './gemini-ws-transport'
import { OpenAiEventHandler } from './openai-webrtc-transport'
import { VAD_LEVEL, VAD_MAX_UTTERANCE_MS, VAD_MIN_SPEECH_MS, VAD_SILENCE_MS, vadStep } from './stitched-voice-transport'
import { DISPATCH_DEDUPE_MS, executeCoordinatorTool, parseToolArgs, resetDispatchDedupe } from './tool-executor'
import type { CoordinatorTranscriptItem, CoordinatorVoiceState, ToolExecutorDeps } from './types'

function makeTools(overrides: Partial<ToolExecutorDeps> = {}): ToolExecutorDeps {
  return {
    getChatId: () => 42,
    onDispatchedRun: vi.fn(),
    onSwitchPersona: vi.fn(),
    personaName: (id) => (id === 7 ? 'Nova' : null),
    ...overrides,
  }
}

function makeEvents() {
  const states: CoordinatorVoiceState[] = []
  const transcripts: CoordinatorTranscriptItem[] = []
  const errors: string[] = []
  return {
    states,
    transcripts,
    errors,
    events: {
      onState: (s: CoordinatorVoiceState) => states.push(s),
      onTranscript: (t: CoordinatorTranscriptItem) => transcripts.push(t),
      onError: (m: string) => errors.push(m),
    },
  }
}

beforeEach(() => {
  apiMock.mockReset()
  resetDispatchDedupe()
})

describe('parseToolArgs', () => {
  it('parses a JSON string, passes objects, and rejects the rest', () => {
    expect(parseToolArgs('{"a":1}')).toEqual({ a: 1 })
    expect(parseToolArgs({ b: 2 })).toEqual({ b: 2 })
    expect(parseToolArgs('not json')).toEqual({})
    expect(parseToolArgs('[1,2]')).toEqual({})
    expect(parseToolArgs(null)).toEqual({})
    expect(parseToolArgs('')).toEqual({})
  })
})

describe('executeCoordinatorTool', () => {
  it('dispatches through /api/send_stream with coordinator_dispatched and dedupes repeats', async () => {
    apiMock.mockResolvedValue({ ok: true, run_id: 'run-1' })
    const tools = makeTools()
    const args = JSON.stringify({ persona_id: 7, task_prompt: 'Draft the weekly note' })

    const first = await executeCoordinatorTool('dispatch_to_persona', args, tools)
    expect(first.ok).toBe(true)
    expect(first.output).toContain('Nova')
    expect(apiMock).toHaveBeenCalledTimes(1)
    const [url, init] = apiMock.mock.calls[0] as [string, { body: string }]
    expect(url).toBe('/api/send_stream')
    const body = JSON.parse(init.body) as Record<string, unknown>
    expect(body.coordinator_dispatched).toBe(true)
    expect(body.persona_id).toBe(7)
    expect(body.message).toBe('Draft the weekly note')
    expect(tools.onDispatchedRun).toHaveBeenCalledWith(
      expect.objectContaining({ runId: 'run-1', personaId: 7 }),
    )

    const second = await executeCoordinatorTool('dispatch_to_persona', args, tools)
    expect(second.ok).toBe(true)
    expect(second.output).toContain('already running')
    expect(apiMock).toHaveBeenCalledTimes(1)
    expect(DISPATCH_DEDUPE_MS).toBe(60_000)
  })

  it('allows a retry after a failed dispatch', async () => {
    apiMock.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ run_id: 'r2' })
    const tools = makeTools()
    const args = { persona_id: 7, task_prompt: 'Retry me' }
    const failed = await executeCoordinatorTool('dispatch_to_persona', args, tools)
    expect(failed.ok).toBe(false)
    const retried = await executeCoordinatorTool('dispatch_to_persona', args, tools)
    expect(retried.ok).toBe(true)
    expect(apiMock).toHaveBeenCalledTimes(2)
  })

  it('validates required arguments and unknown tools', async () => {
    const tools = makeTools()
    expect((await executeCoordinatorTool('dispatch_to_persona', {}, tools)).ok).toBe(false)
    expect((await executeCoordinatorTool('read_persona_content', { persona_id: 7 }, tools)).ok).toBe(false)
    expect((await executeCoordinatorTool('search_persona_knowledge', {}, tools)).ok).toBe(false)
    expect((await executeCoordinatorTool('nope', {}, tools)).ok).toBe(false)
    expect(apiMock).not.toHaveBeenCalled()
  })

  it('open_persona_in_ui switches without a network call', async () => {
    const tools = makeTools()
    const out = await executeCoordinatorTool('open_persona_in_ui', { persona_id: '7', session_id: 's1' }, tools)
    expect(out.ok).toBe(true)
    expect(tools.onSwitchPersona).toHaveBeenCalledWith(7, 's1')
    expect(apiMock).not.toHaveBeenCalled()
  })

  it('returns the distilled read content', async () => {
    apiMock.mockResolvedValue({ ok: true, content: 'Nova: 3 open tasks' })
    const out = await executeCoordinatorTool('list_household_status', {}, makeTools())
    expect(out).toEqual({ ok: true, output: 'Nova: 3 open tasks' })
  })
})

describe('OpenAiEventHandler', () => {
  function build() {
    const sent: Array<Record<string, unknown>> = []
    const rec = makeEvents()
    const handler = new OpenAiEventHandler({
      send: (e) => sent.push(e),
      events: rec.events,
      tools: makeTools(),
      now: () => 1000,
    })
    return { handler, sent, ...rec }
  }

  it('answers a function call once with an output item and response.create', async () => {
    apiMock.mockResolvedValue({ ok: true, content: 'status text' })
    const { handler, sent } = build()
    const call = JSON.stringify({
      type: 'response.function_call_arguments.done',
      call_id: 'c1',
      name: 'list_household_status',
      arguments: '{}',
    })
    await handler.handle(call)
    await handler.handle(call)
    expect(sent).toHaveLength(2)
    expect(sent[0]).toEqual({
      type: 'conversation.item.create',
      item: { type: 'function_call_output', call_id: 'c1', output: 'status text' },
    })
    expect(sent[1]).toEqual({ type: 'response.create' })
  })

  it('tracks speaking and listening states and accepts alias event names', async () => {
    const { handler, states, transcripts } = build()
    handler.markOpen()
    await handler.handle(JSON.stringify({ type: 'response.audio_transcript.delta', item_id: 'i', delta: 'Hel' }))
    await handler.handle(JSON.stringify({ type: 'response.output_audio_transcript.delta', item_id: 'i', delta: 'lo' }))
    await handler.handle(JSON.stringify({ type: 'response.output_audio_transcript.done', item_id: 'i', transcript: 'Hello' }))
    await handler.handle(JSON.stringify({ type: 'output_audio_buffer.stopped' }))
    expect(states).toEqual(['listening', 'speaking', 'listening'])
    expect(transcripts[1].text).toBe('Hello')
    expect(transcripts[2]).toMatchObject({ role: 'assistant', text: 'Hello', final: true })
  })

  it('emits a final user transcript and surfaces errors', async () => {
    const { handler, transcripts, errors } = build()
    await handler.handle(
      JSON.stringify({ type: 'conversation.item.input_audio_transcription.completed', item_id: 'u1', transcript: ' hi ' }),
    )
    await handler.handle(JSON.stringify({ type: 'error', error: { message: 'boom' } }))
    await handler.handle('not json')
    expect(transcripts[0]).toMatchObject({ role: 'user', text: 'hi', final: true, source: 'voice' })
    expect(errors).toEqual(['boom'])
  })

  it('cancels, adds the turn, and asks for a reply on typed text', () => {
    const { handler, sent } = build()
    handler.userText('status?')
    expect(sent.map((e) => e.type)).toEqual(['response.cancel', 'conversation.item.create', 'response.create'])
  })
})

describe('GeminiMessageHandler', () => {
  function build() {
    const sent: Array<Record<string, unknown>> = []
    const audio: Uint8Array[] = []
    const flags = { interrupted: 0, turn: 0, goAway: 0, setup: 0 }
    const rec = makeEvents()
    const handler = new GeminiMessageHandler({
      send: (f) => sent.push(f),
      events: rec.events,
      tools: makeTools(),
      onAudio: (b) => audio.push(b),
      onInterrupted: () => (flags.interrupted += 1),
      onTurnComplete: () => (flags.turn += 1),
      onGoAway: () => (flags.goAway += 1),
      onSetupComplete: () => (flags.setup += 1),
      now: () => 5,
    })
    return { handler, sent, audio, flags, ...rec }
  }

  it('answers tool calls with a toolResponse frame', async () => {
    apiMock.mockResolvedValue({ ok: true, content: 'ok content' })
    const { handler, sent } = build()
    await handler.handle({
      toolCall: { functionCalls: [{ id: 'f1', name: 'list_household_status', args: {} }] },
    })
    expect(sent).toEqual([
      { toolResponse: { functionResponses: [{ id: 'f1', name: 'list_household_status', response: { output: 'ok content' } }] } },
    ])
  })

  it('stores the resume handle and signals goAway and setup', async () => {
    const { handler, flags, states } = build()
    await handler.handle({ setupComplete: {} })
    await handler.handle({ sessionResumptionUpdate: { newHandle: 'h1', resumable: true } })
    await handler.handle({ sessionResumptionUpdate: { newHandle: 'h2', resumable: false } })
    await handler.handle({ goAway: {} })
    expect(handler.resumeHandle).toBe('h1')
    expect(flags.setup).toBe(1)
    expect(flags.goAway).toBe(1)
    expect(states).toEqual(['listening'])
  })

  it('flushes transcripts on turn complete and clears playback on interrupt', async () => {
    const { handler, transcripts, flags, audio } = build()
    await handler.handle({ serverContent: { inputTranscription: { text: 'what is ' } } })
    await handler.handle({ serverContent: { inputTranscription: { text: 'new' } } })
    await handler.handle({ serverContent: { outputTranscription: { text: 'Two things.' } } })
    await handler.handle({ serverContent: { modelTurn: { parts: [{ inlineData: { data: 'AQID' } }] } } })
    await handler.handle({ serverContent: { turnComplete: true } })
    expect(Array.from(audio[0])).toEqual([1, 2, 3])
    expect(transcripts.map((t) => [t.role, t.text])).toEqual([
      ['user', 'what is new'],
      ['assistant', 'Two things.'],
    ])
    await handler.handle({ serverContent: { interrupted: true } })
    expect(flags.interrupted).toBe(1)
    expect(flags.turn).toBe(1)
  })

  it('surfaces meido_error from the bridge', async () => {
    const { handler, errors } = build()
    await handler.handle({ meido_error: 'upstream closed' })
    expect(errors).toEqual(['upstream closed'])
  })
})

describe('vadStep', () => {
  const idle = { recording: false, startedAt: 0, lastVoiceAt: 0 }

  it('starts on voice and ignores silence while idle', () => {
    expect(vadStep(idle, VAD_LEVEL, 100)).toBe('start')
    expect(vadStep(idle, VAD_LEVEL / 2, 100)).toBe('none')
  })

  it('stops after sustained silence following enough speech', () => {
    const s = { recording: true, startedAt: 0, lastVoiceAt: VAD_MIN_SPEECH_MS + 100 }
    expect(vadStep(s, 0, s.lastVoiceAt + VAD_SILENCE_MS - 1)).toBe('none')
    expect(vadStep(s, 0, s.lastVoiceAt + VAD_SILENCE_MS)).toBe('stop')
  })

  it('discards a blip shorter than the minimum speech', () => {
    const s = { recording: true, startedAt: 0, lastVoiceAt: 50 }
    expect(vadStep(s, 0, 50 + VAD_SILENCE_MS)).toBe('discard')
  })

  it('force-stops a runaway utterance', () => {
    const s = { recording: true, startedAt: 0, lastVoiceAt: VAD_MAX_UTTERANCE_MS }
    expect(vadStep(s, 1, VAD_MAX_UTTERANCE_MS)).toBe('stop')
  })
})
