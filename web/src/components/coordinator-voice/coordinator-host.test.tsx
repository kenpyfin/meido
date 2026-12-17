import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CoordinatorBriefingItem, CoordinatorTranscriptItem } from '@/lib/coordinator-voice/types'
import { buttonByText, flush, setInputValue } from '@/test-utils/ui-mocks'
import {
  CoordinatorHost,
  historyFromTranscripts,
  isScheduledBriefing,
  replyBriefingTranscriptItem,
  upsertTranscript,
  type CoordinatorHostProps,
} from './coordinator-host'

const mocks = vi.hoisted(() => {
  const transports: Array<{
    disconnect: ReturnType<typeof vi.fn>
    connect: ReturnType<typeof vi.fn>
    injectBriefingNotice: ReturnType<typeof vi.fn>
    kind: string
  }> = []
  return {
    transports,
    fetchCoordinatorSettings: vi.fn(),
    fetchCoordinatorBriefings: vi.fn(),
    postCoordinatorChat: vi.fn(),
    setCoordinatorBriefingStatus: vi.fn(),
    markAllCoordinatorBriefingsRead: vi.fn(),
    dismissAllCoordinatorBriefings: vi.fn(),
    applyChatActions: vi.fn(),
    playChime: vi.fn(),
    unlockAudio: vi.fn(),
    audioState: { state: 'suspended' },
    speak: vi.fn(),
  }
})

vi.mock('@/lib/coordinator-voice/coordinator-api', () => ({
  COORDINATOR_SETTINGS_EVENT: 'meido:coordinator-settings-changed',
  fetchCoordinatorSettings: mocks.fetchCoordinatorSettings,
  fetchCoordinatorBriefings: mocks.fetchCoordinatorBriefings,
  postCoordinatorChat: mocks.postCoordinatorChat,
  setCoordinatorBriefingStatus: mocks.setCoordinatorBriefingStatus,
  markAllCoordinatorBriefingsRead: mocks.markAllCoordinatorBriefingsRead,
  dismissAllCoordinatorBriefings: mocks.dismissAllCoordinatorBriefings,
}))
vi.mock('@/lib/coordinator-voice/tool-executor', () => ({ applyChatActions: mocks.applyChatActions }))
vi.mock('@/lib/coordinator-voice/audio-unlock', () => ({
  getAudioContext: () => mocks.audioState,
  playChime: mocks.playChime,
  unlockAudio: mocks.unlockAudio,
  setupMediaSession: () => () => undefined,
}))
vi.mock('@/lib/coordinator-voice/pcm-player', () => ({
  PcmStreamPlayer: class {
    dispose() {}
  },
  speakCoordinatorText: (args: unknown) => mocks.speak(args),
}))
function fakeTransport(kind: string) {
  return class {
    connect = vi.fn(async () => undefined)
    disconnect = vi.fn()
    setMuted = vi.fn()
    sendUserText = vi.fn()
    injectBriefingNotice = vi.fn()
    constructor() {
      mocks.transports.push(this as never)
      ;(this as unknown as { kind: string }).kind = kind
    }
  }
}
vi.mock('@/lib/coordinator-voice/gemini-ws-transport', () => ({ GeminiWsTransport: fakeTransport('gemini') }))
vi.mock('@/lib/coordinator-voice/openai-webrtc-transport', () => ({ OpenAiWebRtcTransport: fakeTransport('openai') }))
vi.mock('@/lib/coordinator-voice/stitched-voice-transport', () => ({ StitchedVoiceTransport: fakeTransport('stitched') }))
vi.mock('@/components/ui/button', async () => (await import('@/test-utils/ui-mocks')).buttonModule)
vi.mock('@/components/ui/input', async () => (await import('@/test-utils/ui-mocks')).inputModule)

function briefing(
  id: number,
  status: CoordinatorBriefingItem['status'] = 'unread',
  overrides: Partial<CoordinatorBriefingItem> = {},
): CoordinatorBriefingItem {
  return {
    id,
    chat_id: 1,
    persona_id: 3,
    persona_name: 'Nova',
    session_id: null,
    run_id: `run-${id}`,
    task_prompt: 'Draft the note',
    spoken_text: `Nova finished task ${id}.`,
    status,
    created_at: '2026-12-05T10:00:00Z',
    ...overrides,
  }
}

const personas = [{ id: 3, name: 'Nova', is_active: true }] as never

function props(overrides: Partial<CoordinatorHostProps> = {}): CoordinatorHostProps {
  return {
    open: true,
    chatId: 1,
    personas,
    unreadBriefings: 0,
    onClose: vi.fn(),
    onToggle: vi.fn(),
    onOpenSettings: vi.fn(),
    onSwitchPersona: vi.fn(),
    onOpsChanged: vi.fn(),
    onActiveChange: vi.fn(),
    ...overrides,
  }
}

let container: HTMLDivElement
let root: Root

async function render(p: CoordinatorHostProps) {
  await act(async () => {
    root.render(<CoordinatorHost {...p} />)
  })
  await act(async () => {
    await flush()
  })
}

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  window.localStorage.clear()
  window.sessionStorage.clear()
  mocks.transports.length = 0
  mocks.audioState.state = 'suspended'
  for (const fn of [
    mocks.fetchCoordinatorSettings,
    mocks.fetchCoordinatorBriefings,
    mocks.postCoordinatorChat,
    mocks.setCoordinatorBriefingStatus,
    mocks.markAllCoordinatorBriefingsRead,
    mocks.dismissAllCoordinatorBriefings,
    mocks.applyChatActions,
    mocks.playChime,
    mocks.unlockAudio,
    mocks.speak,
  ]) {
    fn.mockReset()
  }
  mocks.fetchCoordinatorSettings.mockResolvedValue({
    settings: { engine: 'gemini_live' },
    tts_route: { voice: 'Kore' },
    ready_error: null,
  })
  mocks.fetchCoordinatorBriefings.mockResolvedValue({ briefings: [], unread: 0 })
  mocks.setCoordinatorBriefingStatus.mockResolvedValue(undefined)
  mocks.markAllCoordinatorBriefingsRead.mockResolvedValue(undefined)
  mocks.dismissAllCoordinatorBriefings.mockResolvedValue(undefined)
  mocks.applyChatActions.mockResolvedValue([])
  mocks.unlockAudio.mockResolvedValue(undefined)
  mocks.speak.mockImplementation(() => ({ done: Promise.resolve(), cancel: vi.fn() }))
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
})

describe('transcript helpers', () => {
  const item = (id: string, text: string, final: boolean, role: CoordinatorTranscriptItem['role'] = 'assistant') =>
    ({ id, role, text, final, at: 1, source: 'voice' }) as CoordinatorTranscriptItem

  it('replaces a streaming item by id and bounds the log', () => {
    const first = upsertTranscript([], item('a', 'Hel', false))
    const second = upsertTranscript(first, item('a', 'Hello', true))
    expect(second).toHaveLength(1)
    expect(second[0].text).toBe('Hello')
    let many: CoordinatorTranscriptItem[] = []
    for (let i = 0; i < 80; i += 1) many = upsertTranscript(many, item(`i${i}`, `t${i}`, true))
    expect(many).toHaveLength(60)
    expect(many[0].id).toBe('i20')
  })

  it('replays only finished user and assistant turns', () => {
    const turns = historyFromTranscripts([
      item('1', 'hi', true, 'user'),
      item('2', 'partial', false),
      item('3', 'Sent to Nova', true, 'system'),
      item('4', 'hello', true),
    ])
    expect(turns).toEqual([
      { role: 'user', text: 'hi' },
      { role: 'assistant', text: 'hello' },
    ])
  })
})

describe('CoordinatorHost', () => {
  it('shows only the mascot while closed and starts no call', async () => {
    await render(props({ open: false }))
    expect(container.querySelector('[role="region"]')).toBeNull()
    expect(container.querySelector('button.mc-coord-mascot')).not.toBeNull()
    expect(mocks.transports).toHaveLength(0)
  })

  it('opens and closes through the mascot and shows the unread count on her', async () => {
    const p = props({ open: false, unreadBriefings: 2 })
    await render(p)
    const mascot = container.querySelector('button.mc-coord-mascot') as HTMLButtonElement
    expect(mascot.getAttribute('aria-label')).toBe('Headmaid, 2 new briefings')
    await act(async () => mascot.click())
    expect(p.onToggle).toHaveBeenCalledTimes(1)
  })

  it('anchors the tray beside the mascot once it opens', async () => {
    window.innerWidth = 1280
    window.innerHeight = 800
    await render(props({ open: true }))
    const region = container.querySelector('[role="region"]') as HTMLElement
    expect(region.getAttribute('data-anchored')).toBe('true')
    // Default spot is bottom right, so the tray opens to her left.
    expect(Number.parseFloat(region.style.left)).toBeLessThan(1180)
  })

  it('answers typed text without a call and applies the actions it returns', async () => {
    mocks.postCoordinatorChat.mockResolvedValue({
      ok: true,
      reply: 'Sent it to Nova.',
      actions: [{ type: 'dispatch', persona_id: 3, persona_name: 'Nova', task_prompt: 'Draft' }],
    })
    const p = props()
    await render(p)
    const input = container.querySelector('input[aria-label="Message Headmaid"]') as HTMLInputElement
    await act(async () => setInputValue(input, 'ask Nova to draft the note'))
    await act(async () => buttonByText(container, 'Send')?.click())
    await act(async () => {
      await flush()
    })
    expect(mocks.postCoordinatorChat).toHaveBeenCalledWith(1, 'ask Nova to draft the note', [])
    expect(mocks.applyChatActions).toHaveBeenCalledTimes(1)
    expect(container.textContent).toContain('ask Nova to draft the note')
    expect(container.textContent).toContain('Sent it to Nova.')
    expect(mocks.transports).toHaveLength(0)
  })

  it('sends the previous Headmaid turns as history on the next message', async () => {
    mocks.postCoordinatorChat
      .mockResolvedValueOnce({ ok: true, reply: 'First reply.', actions: [] })
      .mockResolvedValueOnce({ ok: true, reply: 'Second reply.', actions: [] })
    await render(props())
    const input = container.querySelector('input[aria-label="Message Headmaid"]') as HTMLInputElement
    await act(async () => setInputValue(input, 'first ask'))
    await act(async () => buttonByText(container, 'Send')?.click())
    await act(async () => {
      await flush()
    })
    await act(async () => setInputValue(input, 'follow up'))
    await act(async () => buttonByText(container, 'Send')?.click())
    await act(async () => {
      await flush()
    })
    expect(mocks.postCoordinatorChat).toHaveBeenNthCalledWith(2, 1, 'follow up', [
      { role: 'user', text: 'first ask' },
      { role: 'assistant', text: 'First reply.' },
    ])
  })

  it('starts the engine from settings on Voice and stops the microphone on End voice', async () => {
    await render(props())
    await act(async () => buttonByText(container, 'Voice')?.click())
    await act(async () => {
      await flush()
    })
    expect(mocks.transports).toHaveLength(1)
    expect((mocks.transports[0] as unknown as { kind: string }).kind).toBe('gemini')
    expect(mocks.transports[0].connect).toHaveBeenCalledTimes(1)
    await act(async () => buttonByText(container, 'End voice')?.click())
    expect(mocks.transports[0].disconnect).toHaveBeenCalledTimes(1)
    expect(buttonByText(container, 'Voice')).toBeDefined()
  })

  it('stops the microphone when Headmaid unmounts', async () => {
    await render(props())
    await act(async () => buttonByText(container, 'Voice')?.click())
    await act(async () => {
      await flush()
    })
    await act(async () => root.render(<div />))
    expect(mocks.transports[0].disconnect).toHaveBeenCalled()
  })

  it('shows waiting briefings on first load without chiming or speaking', async () => {
    mocks.fetchCoordinatorBriefings.mockResolvedValue({ briefings: [briefing(1)], unread: 1 })
    await render(props({ unreadBriefings: 1 }))
    expect(container.textContent).toContain('Nova finished task 1.')
    expect(mocks.playChime).not.toHaveBeenCalled()
    expect(mocks.speak).not.toHaveBeenCalled()
  })

  it('chimes for a new briefing and waits for a click by default', async () => {
    await render(props({ unreadBriefings: 0 }))
    mocks.fetchCoordinatorBriefings.mockResolvedValue({ briefings: [briefing(2)], unread: 1 })
    await render(props({ unreadBriefings: 1 }))
    expect(mocks.playChime).toHaveBeenCalledTimes(1)
    expect(mocks.speak).not.toHaveBeenCalled()
    await act(async () => buttonByText(container, 'Play briefing')?.click())
    await act(async () => {
      await flush()
    })
    expect(mocks.speak).toHaveBeenCalledWith(expect.objectContaining({ briefingId: 2, chatId: 1 }))
    expect(mocks.setCoordinatorBriefingStatus).toHaveBeenCalledWith(1, 2, 'played')
    expect(container.textContent).not.toContain('Briefing —')
    expect(container.querySelector('[data-role="assistant"]')?.textContent).toBe('Nova finished task 2.')
  })

  it('keeps a reply briefing in Headmaid history after dismiss for follow-up chat', async () => {
    mocks.fetchCoordinatorBriefings.mockResolvedValue({ briefings: [briefing(21)], unread: 1 })
    await render(props({ unreadBriefings: 1 }))
    expect(container.querySelector('[data-role="assistant"]')?.textContent).toBe('Nova finished task 21.')
    await act(async () => buttonByText(container, 'Dismiss')?.click())
    await act(async () => {
      await flush()
    })
    expect(container.querySelector('[data-briefing-id="21"]')).toBeNull()
    expect(container.querySelector('[data-role="assistant"]')?.textContent).toBe('Nova finished task 21.')

    mocks.postCoordinatorChat.mockResolvedValue({ ok: true, reply: 'Follow-up on that.', actions: [] })
    const input = container.querySelector('input[aria-label="Message Headmaid"]') as HTMLInputElement
    await act(async () => setInputValue(input, 'what did Nova finish?'))
    await act(async () => buttonByText(container, 'Send')?.click())
    await act(async () => {
      await flush()
    })
    expect(mocks.postCoordinatorChat).toHaveBeenCalledWith(1, 'what did Nova finish?', [
      { role: 'assistant', text: 'Nova finished task 21.' },
    ])
  })

  it('does not put scheduled briefings into Headmaid chat history', async () => {
    mocks.fetchCoordinatorBriefings.mockResolvedValue({
      briefings: [briefing(22, 'unread', { run_id: 'scheduled_run:1', spoken_text: 'Scheduled job done.' })],
      unread: 1,
    })
    await render(props({ unreadBriefings: 1 }))
    expect(container.textContent).toContain('Scheduled job done.')
    expect(container.querySelector('[data-briefing-id="22"]')).not.toBeNull()
    expect(container.querySelector('[data-role="assistant"]')).toBeNull()
  })

  it('classifies scheduler run keys as scheduled briefings', () => {
    expect(isScheduledBriefing(briefing(1, 'unread', { run_id: 'scheduled_run:9' }))).toBe(true)
    expect(isScheduledBriefing(briefing(1, 'unread', { run_id: 'scheduled:3' }))).toBe(true)
    expect(isScheduledBriefing(briefing(1, 'unread', { run_id: 'run-1' }))).toBe(false)
    expect(replyBriefingTranscriptItem(briefing(7)).id).toBe('b:7')
  })

  it('speaks a new briefing on its own in Auto-speak when audio is unlocked', async () => {
    window.localStorage.setItem('meido.coordinator.delivery', 'auto_speak')
    mocks.audioState.state = 'running'
    await render(props({ unreadBriefings: 0 }))
    mocks.fetchCoordinatorBriefings.mockResolvedValue({ briefings: [briefing(3)], unread: 1 })
    await render(props({ unreadBriefings: 1 }))
    expect(mocks.speak).toHaveBeenCalledWith(expect.objectContaining({ briefingId: 3 }))
    expect(mocks.playChime).not.toHaveBeenCalled()
  })

  it('falls back to a chime in Auto-speak when the browser still blocks sound', async () => {
    window.localStorage.setItem('meido.coordinator.delivery', 'auto_speak')
    await render(props({ unreadBriefings: 0 }))
    mocks.fetchCoordinatorBriefings.mockResolvedValue({ briefings: [briefing(4)], unread: 1 })
    await render(props({ unreadBriefings: 1 }))
    expect(mocks.playChime).toHaveBeenCalledTimes(1)
    expect(mocks.speak).not.toHaveBeenCalled()
  })

  it('hands a briefing to a live call instead of playing it separately', async () => {
    window.localStorage.setItem('meido.coordinator.delivery', 'auto_speak')
    await render(props({ unreadBriefings: 0 }))
    await act(async () => buttonByText(container, 'Voice')?.click())
    await act(async () => {
      await flush()
    })
    mocks.fetchCoordinatorBriefings.mockResolvedValue({ briefings: [briefing(5)], unread: 1 })
    await render(props({ unreadBriefings: 1 }))
    expect(mocks.transports[0].injectBriefingNotice).toHaveBeenCalledWith('Nova finished task 5.')
    expect(mocks.speak).not.toHaveBeenCalled()
  })

  it('opens the persona, marks the briefing played, and can dismiss it', async () => {
    mocks.fetchCoordinatorBriefings.mockResolvedValue({ briefings: [briefing(6)], unread: 1 })
    const p = props({ unreadBriefings: 1 })
    await render(p)
    await act(async () => buttonByText(container, 'Open Nova')?.click())
    expect(p.onSwitchPersona).toHaveBeenCalledWith(3, null)
    expect(mocks.setCoordinatorBriefingStatus).toHaveBeenCalledWith(1, 6, 'played')
    await act(async () => buttonByText(container, 'Dismiss')?.click())
    await act(async () => {
      await flush()
    })
    expect(mocks.setCoordinatorBriefingStatus).toHaveBeenCalledWith(1, 6, 'dismissed')
    expect(container.querySelector('[data-briefing-id="6"]')).toBeNull()
  })

  it('dismisses every briefing with Dismiss all', async () => {
    mocks.fetchCoordinatorBriefings.mockResolvedValue({
      briefings: [briefing(11), briefing(12)],
      unread: 2,
    })
    const p = props({ unreadBriefings: 2 })
    await render(p)
    expect(container.querySelector('[data-briefing-id="11"]')).not.toBeNull()
    expect(container.querySelector('[data-briefing-id="12"]')).not.toBeNull()
    await act(async () => buttonByText(container, 'Dismiss all')?.click())
    await act(async () => {
      await flush()
    })
    expect(mocks.dismissAllCoordinatorBriefings).toHaveBeenCalledWith(1)
    expect(container.querySelector('[data-briefing-id="11"]')).toBeNull()
    expect(container.querySelector('[data-briefing-id="12"]')).toBeNull()
    expect(p.onOpsChanged).toHaveBeenCalled()
  })

  it('remembers the delivery choice and unlocks audio on the Auto-speak click', async () => {
    await render(props())
    await act(async () => buttonByText(container, 'Auto-speak')?.click())
    expect(window.localStorage.getItem('meido.coordinator.delivery')).toBe('auto_speak')
    expect(mocks.unlockAudio).toHaveBeenCalled()
  })

  it('reports an active state while a call is connected', async () => {
    const p = props()
    await render(p)
    await act(async () => buttonByText(container, 'Voice')?.click())
    await act(async () => {
      await flush()
    })
    expect(p.onActiveChange).toHaveBeenLastCalledWith(true)
    await act(async () => buttonByText(container, 'End voice')?.click())
    expect(p.onActiveChange).toHaveBeenLastCalledWith(false)
  })
})
