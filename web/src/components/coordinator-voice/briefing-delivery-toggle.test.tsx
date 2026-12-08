import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BriefingDeliveryToggle, deliveryModeHint } from './briefing-delivery-toggle'

let container: HTMLDivElement
let root: Root

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
})

describe('BriefingDeliveryToggle', () => {
  it('reads as one radiogroup switch with a sliding thumb', async () => {
    const onChange = vi.fn()
    await act(async () => {
      root.render(<BriefingDeliveryToggle value="chime_click" onChange={onChange} />)
    })
    const group = container.querySelector('[role="radiogroup"]') as HTMLElement
    expect(group).not.toBeNull()
    expect(group.getAttribute('data-mode')).toBe('chime_click')
    expect(group.querySelector('.mc-coord-delivery-thumb')).not.toBeNull()
    expect(container.textContent).toContain('When a briefing arrives')
    expect(deliveryModeHint('chime_click')).toContain('A chime plays')

    const radios = Array.from(container.querySelectorAll('[role="radio"]')) as HTMLButtonElement[]
    expect(radios).toHaveLength(2)
    expect(radios[0].getAttribute('aria-checked')).toBe('false')
    expect(radios[1].getAttribute('aria-checked')).toBe('true')

    await act(async () => radios[0].click())
    expect(onChange).toHaveBeenCalledWith('auto_speak')
  })

  it('moves with arrow keys', async () => {
    const onChange = vi.fn()
    await act(async () => {
      root.render(<BriefingDeliveryToggle value="auto_speak" onChange={onChange} />)
    })
    const group = container.querySelector('[role="radiogroup"]') as HTMLElement
    await act(async () => {
      group.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    })
    expect(onChange).toHaveBeenCalledWith('chime_click')
  })
})
