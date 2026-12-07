import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CoordinatorBriefingItem } from '@/lib/coordinator-voice/types'
import { buttonByText, setInputValue } from '@/test-utils/ui-mocks'
import { CoordinatorTray, voiceStateWord, type CoordinatorTrayProps } from './coordinator-tray'
import { barHeights, createLevelStore } from './live-waveform'

vi.mock('@/components/ui/button', async () => (await import('@/test-utils/ui-mocks')).buttonModule)
vi.mock('@/components/ui/input', async () => (await import('@/test-utils/ui-mocks')).inputModule)

const briefing: CoordinatorBriefingItem = {
  id: 7,
  chat_id: 1,
  persona_id: 3,
  persona_name: 'Nova',
  session_id: null,
  run_id: 'run-1',
  task_prompt: 'Draft the weekly note',
  spoken_text: 'Nova finished the weekly note. Two items need your review.',
  status: 'unread',
  created_at: '2026-12-05T10:00:00Z',
}

function makeProps(overrides: Partial<CoordinatorTrayProps> = {}): CoordinatorTrayProps {
  return {
    voiceState: 'idle',
    connected: false,
    muted: false,
    sending: false,
    transcripts: [],
    briefings: [],
    playingBriefingId: null,
    delivery: 'chime_click',
    statusLabel: 'Gemini Live · Kore',
    readyError: null,
    error: '',
    input: '',
    levelStore: createLevelStore(),
    onInputChange: vi.fn(),
    onSend: vi.fn(),
    onToggleVoice: vi.fn(),
    onToggleMute: vi.fn(),
    onDeliveryChange: vi.fn(),
    onPlayBriefing: vi.fn(),
    onPauseBriefing: vi.fn(),
    onOpenPersona: vi.fn(),
    onDismissBriefing: vi.fn(),
    onMarkAllPlayed: vi.fn(),
    onOpenSettings: vi.fn(),
    onClose: vi.fn(),
    ...overrides,
  }
}

let container: HTMLDivElement
let root: Root

async function render(props: CoordinatorTrayProps) {
  await act(async () => {
    root.render(<CoordinatorTray {...props} />)
  })
}

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
})

describe('CoordinatorTray', () => {
  it('is fixed outside the thread layout and names its first action', async () => {
    await render(makeProps())
    const region = container.querySelector('[role="region"]') as HTMLElement
    expect(region.getAttribute('aria-label')).toBe('Meido Coordinator')
    for (const cls of ['fixed', 'top-14', 'right-3', 'z-30', 'w-[min(440px,calc(100vw-1.5rem))]']) {
      expect(region.className).toContain(cls)
    }
    expect(container.textContent).toContain('Ask about any persona')
    expect(container.textContent).toContain('Gemini Live · Kore')
  })

  it('keeps Send as the only filled button and disables it when empty', async () => {
    await render(makeProps({ briefings: [briefing] }))
    const filled = Array.from(container.querySelectorAll('button[data-variant="default"]'))
    expect(filled.map((b) => b.textContent)).toEqual(['Send'])
    expect((buttonByText(container, 'Send') as HTMLButtonElement).disabled).toBe(true)
  })

  it('sends typed text on submit and reports input changes', async () => {
    const props = makeProps({ input: 'status of Nova?' })
    await render(props)
    const input = container.querySelector('input[aria-label="Message the Coordinator"]') as HTMLInputElement
    await act(async () => setInputValue(input, 'hello'))
    expect(props.onInputChange).toHaveBeenCalledWith('hello')
    const form = container.querySelector('form') as HTMLFormElement
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })
    expect(props.onSend).toHaveBeenCalledTimes(1)
  })

  it('does not send blank text', async () => {
    const props = makeProps({ input: '   ' })
    await render(props)
    const form = container.querySelector('form') as HTMLFormElement
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })
    expect(props.onSend).not.toHaveBeenCalled()
  })

  it('toggles voice and shows Mute only during a call', async () => {
    const idle = makeProps()
    await render(idle)
    expect(buttonByText(container, 'Mute')).toBeUndefined()
    await act(async () => buttonByText(container, 'Voice')?.click())
    expect(idle.onToggleVoice).toHaveBeenCalledTimes(1)

    const live = makeProps({ connected: true, voiceState: 'listening' })
    await render(live)
    expect(buttonByText(container, 'End voice')).toBeDefined()
    await act(async () => buttonByText(container, 'Mute')?.click())
    expect(live.onToggleMute).toHaveBeenCalledTimes(1)
    expect(container.textContent).toContain('Listening')
  })

  it('renders a briefing card with play, open, and dismiss', async () => {
    const props = makeProps({ briefings: [briefing] })
    await render(props)
    const card = container.querySelector('[data-briefing-id="7"]') as HTMLElement
    expect(card.textContent).toContain('Nova finished the weekly note')
    expect(card.textContent).toContain('Task: Draft the weekly note')
    await act(async () => buttonByText(card, 'Play briefing')?.click())
    await act(async () => buttonByText(card, 'Open Nova')?.click())
    await act(async () => buttonByText(card, 'Dismiss')?.click())
    expect(props.onPlayBriefing).toHaveBeenCalledWith(briefing)
    expect(props.onOpenPersona).toHaveBeenCalledWith(briefing)
    expect(props.onDismissBriefing).toHaveBeenCalledWith(briefing)
  })

  it('shows Pause while a briefing plays', async () => {
    const props = makeProps({ briefings: [briefing], playingBriefingId: 7 })
    await render(props)
    expect(buttonByText(container, 'Play briefing')).toBeUndefined()
    await act(async () => buttonByText(container, 'Pause')?.click())
    expect(props.onPauseBriefing).toHaveBeenCalledTimes(1)
  })

  it('offers Mark all played only for several unread briefings', async () => {
    await render(makeProps({ briefings: [briefing] }))
    expect(buttonByText(container, 'Mark all played')).toBeUndefined()
    const props = makeProps({ briefings: [briefing, { ...briefing, id: 8 }] })
    await render(props)
    await act(async () => buttonByText(container, 'Mark all played')?.click())
    expect(props.onMarkAllPlayed).toHaveBeenCalledTimes(1)
  })

  it('switches briefing delivery and marks the selected mode', async () => {
    const props = makeProps({ delivery: 'chime_click' })
    await render(props)
    expect(buttonByText(container, 'Chime + click')?.getAttribute('aria-pressed')).toBe('true')
    expect(buttonByText(container, 'Auto-speak')?.getAttribute('aria-pressed')).toBe('false')
    await act(async () => buttonByText(container, 'Auto-speak')?.click())
    expect(props.onDeliveryChange).toHaveBeenCalledWith('auto_speak')
  })

  it('closes on Escape and Close, opens settings from the pill', async () => {
    const props = makeProps()
    await render(props)
    await act(async () => {
      container
        .querySelector('[role="region"]')
        ?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    await act(async () => buttonByText(container, 'Close')?.click())
    expect(props.onClose).toHaveBeenCalledTimes(2)
    await act(async () => buttonByText(container, 'Gemini Live · Kore')?.click())
    expect(props.onOpenSettings).toHaveBeenCalledTimes(1)
  })

  it('states failures and readiness in words', async () => {
    await render(makeProps({ error: 'Microphone blocked', readyError: 'Add a Google key first.' }))
    expect(container.querySelector('[role="alert"]')?.textContent).toBe('Microphone blocked')
    expect(container.textContent).toContain('Add a Google key first.')
  })
})

describe('voice state words and waveform', () => {
  it('names every state in words', () => {
    expect(voiceStateWord('idle')).toBe('Not listening')
    expect(voiceStateWord('speaking')).toBe('Speaking')
    expect(voiceStateWord('error')).toBe('Error')
  })

  it('clamps levels and maps them to bar heights', () => {
    const store = createLevelStore()
    store.set(5)
    expect(store.get()).toBe(1)
    store.set(-1)
    expect(store.get()).toBe(0)
    store.set(Number.NaN)
    expect(store.get()).toBe(0)
    expect(barHeights([0, 1])).toEqual([12, 100])
  })
})
