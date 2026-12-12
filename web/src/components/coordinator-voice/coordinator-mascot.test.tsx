import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CoordinatorMascot, mascotLabel, mascotStatusWord, mouthPath, type CoordinatorMascotProps } from './coordinator-mascot'
import { createLevelStore } from './live-waveform'
import { MASCOT_STORAGE_KEY } from './mascot-position'

function props(overrides: Partial<CoordinatorMascotProps> = {}): CoordinatorMascotProps {
  return {
    open: false,
    voiceState: 'idle',
    connected: false,
    briefingPlaying: false,
    unreadCount: 0,
    levelStore: createLevelStore(),
    onToggle: vi.fn(),
    onAnchorChange: vi.fn(),
    ...overrides,
  }
}

let container: HTMLDivElement
let root: Root

async function render(p: CoordinatorMascotProps) {
  await act(async () => {
    root.render(<CoordinatorMascot {...p} />)
  })
}

function button(): HTMLButtonElement {
  return container.querySelector('button.mc-coord-mascot') as HTMLButtonElement
}

function fire(el: Element, type: string, init: MouseEventInit = {}) {
  el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, ...init }))
}

async function drag(el: Element, from: [number, number], to: [number, number]) {
  await act(async () => fire(el, 'pointerdown', { clientX: from[0], clientY: from[1] }))
  await act(async () => fire(el, 'pointermove', { clientX: to[0], clientY: to[1] }))
  await act(async () => fire(el, 'pointerup', { clientX: to[0], clientY: to[1] }))
  await act(async () => fire(el, 'click', { clientX: to[0], clientY: to[1] }))
}

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  window.localStorage.clear()
  window.innerWidth = 1280
  window.innerHeight = 800
  // No continuous RAF loop in tests. Happy-dom never drains requestAnimationFrame.
  window.matchMedia = ((query: string) =>
    ({
      matches: String(query).includes('prefers-reduced-motion'),
      media: query,
      onchange: null,
      addListener: () => undefined,
      removeListener: () => undefined,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      dispatchEvent: () => false,
    })) as typeof window.matchMedia
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
})

describe('mascot helpers', () => {
  it('names the state in words', () => {
    expect(mascotStatusWord('idle', false, false)).toBeNull()
    expect(mascotStatusWord('listening', true, false)).toBe('Listening')
    expect(mascotStatusWord('thinking', true, false)).toBe('Thinking')
    expect(mascotStatusWord('speaking', true, false)).toBe('Speaking')
    expect(mascotStatusWord('idle', false, true)).toBe('Speaking')
  })

  it('builds the accessible label', () => {
    expect(mascotLabel(0, null)).toBe('Headmaid')
    expect(mascotLabel(3, null)).toBe('Headmaid, 3 new briefings')
    expect(mascotLabel(1, 'Speaking')).toBe('Headmaid, 1 new briefing, Speaking')
  })

  it('keeps the closed mouth at the original smile and opens it for speech', () => {
    expect(mouthPath(0)).toBe('M 365 534 C 384 544, 416 544, 435 534')
    expect(mouthPath(1)).not.toBe(mouthPath(0))
    expect(mouthPath(5)).toBe(mouthPath(1))
  })
})

describe('CoordinatorMascot', () => {
  it('is one button with the maid drawn inside and no frame', async () => {
    await render(props())
    expect(container.querySelectorAll('button')).toHaveLength(1)
    expect(button().getAttribute('aria-label')).toBe('Headmaid')
    expect(button().getAttribute('aria-pressed')).toBe('false')
    expect(button().querySelector('svg')).not.toBeNull()
    // Every id carries the prefix so two copies on a page never share gradients.
    const ids = Array.from(button().querySelectorAll('[id]')).map((el) => el.id)
    expect(ids.length).toBeGreaterThan(20)
    expect(ids.every((id) => id.startsWith('mc-coord-'))).toBe(true)
  })

  it('rests bottom right above the composer on first load and reports where', async () => {
    const p = props()
    await render(p)
    expect(button().style.transform).toContain('1180px')
    expect(button().style.transform).toContain('547px')
    expect(p.onAnchorChange).toHaveBeenCalledWith({ left: 1180, top: 547, width: 84, height: 105 })
  })

  it('restores the spot she was left in', async () => {
    window.localStorage.setItem(MASCOT_STORAGE_KEY, JSON.stringify({ xRatio: 0, yRatio: 0 }))
    await render(props())
    expect(button().style.transform).toContain('12px, 12px')
  })

  it('toggles the tray on a tap', async () => {
    const p = props()
    await render(p)
    await act(async () => fire(button(), 'pointerdown', { clientX: 500, clientY: 500 }))
    await act(async () => fire(button(), 'pointerup', { clientX: 503, clientY: 502 }))
    await act(async () => button().click())
    expect(p.onToggle).toHaveBeenCalledTimes(1)
  })

  it('reports aria-pressed while the tray is open', async () => {
    await render(props({ open: true }))
    expect(button().getAttribute('aria-pressed')).toBe('true')
  })

  it('moves on a drag past 6px, remembers the spot, and does not toggle', async () => {
    const p = props()
    await render(p)
    await drag(button(), [500, 500], [440, 420])
    expect(button().style.transform).toContain('1120px')
    expect(button().style.transform).toContain('467px')
    expect(p.onToggle).not.toHaveBeenCalled()
    const stored = JSON.parse(window.localStorage.getItem(MASCOT_STORAGE_KEY) ?? 'null')
    expect(stored.xRatio).toBeGreaterThan(0.9)
    expect(stored.yRatio).toBeGreaterThan(0.5)
    // The next tap still works.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 120))
    })
    await act(async () => button().click())
    expect(p.onToggle).toHaveBeenCalledTimes(1)
  })

  it('keeps her inside the window edges while dragging', async () => {
    await render(props())
    await drag(button(), [500, 500], [-4000, -4000])
    expect(button().style.transform).toContain('12px, 12px')
    expect(JSON.parse(window.localStorage.getItem(MASCOT_STORAGE_KEY) ?? 'null')).toEqual({ xRatio: 0, yRatio: 0 })
  })

  it('moves the tray anchor during a drag only while the tray is open', async () => {
    const closed = props({ open: false })
    await render(closed)
    ;(closed.onAnchorChange as ReturnType<typeof vi.fn>).mockClear()
    await act(async () => fire(button(), 'pointerdown', { clientX: 500, clientY: 500 }))
    await act(async () => fire(button(), 'pointermove', { clientX: 400, clientY: 400 }))
    expect(closed.onAnchorChange).not.toHaveBeenCalled()
    await act(async () => fire(button(), 'pointerup', { clientX: 400, clientY: 400 }))
    expect(closed.onAnchorChange).toHaveBeenCalledTimes(1)

    const open = props({ open: true })
    await render(open)
    ;(open.onAnchorChange as ReturnType<typeof vi.fn>).mockClear()
    await act(async () => fire(button(), 'pointerdown', { clientX: 500, clientY: 500 }))
    await act(async () => fire(button(), 'pointermove', { clientX: 450, clientY: 450 }))
    expect(open.onAnchorChange).toHaveBeenCalled()
  })

  it('nudges with Alt and the arrow keys', async () => {
    const p = props()
    await render(p)
    await act(async () => {
      button().dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', altKey: true, bubbles: true, cancelable: true }))
    })
    expect(button().style.transform).toContain(`${1180 - 24}px`)
    // Without Alt the arrow does nothing.
    await act(async () => {
      button().dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true }))
    })
    expect(button().style.transform).toContain(`${1180 - 24}px`)
  })

  it('shows unread briefings as a count and in the label', async () => {
    await render(props({ unreadCount: 3 }))
    expect(button().querySelector('.mc-badge-counter')?.textContent).toBe('3')
    expect(button().getAttribute('aria-label')).toBe('Headmaid, 3 new briefings')
    await render(props({ unreadCount: 120 }))
    expect(button().querySelector('.mc-badge-counter')?.textContent).toBe('99+')
  })

  it('states a live call in words on her name plate', async () => {
    await render(props({ connected: true, voiceState: 'listening' }))
    const plate = button().querySelector('.mc-coord-mascot-plate') as HTMLElement
    expect(plate.textContent).toBe('Listening')
    expect(plate.getAttribute('data-idle')).toBe('false')
    expect(button().getAttribute('data-state')).toBe('attentive')

    await render(props({ connected: true, voiceState: 'speaking' }))
    expect(button().getAttribute('data-state')).toBe('speaking')
    expect(button().getAttribute('aria-label')).toBe('Headmaid, Speaking')
  })

  it('speaks while a briefing plays even with no call', async () => {
    await render(props({ briefingPlaying: true }))
    expect(button().getAttribute('data-state')).toBe('speaking')
  })

  it('shows only the name on her plate while idle', async () => {
    await render(props())
    const plate = button().querySelector('.mc-coord-mascot-plate') as HTMLElement
    expect(plate.textContent).toBe('Headmaid')
    expect(plate.getAttribute('data-idle')).toBe('true')
  })
})
