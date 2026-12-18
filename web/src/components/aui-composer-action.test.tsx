import React, { act, createContext, useContext } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * Mirrors the Queue-while-running + Stop composer action behavior without
 * mounting the full Assistant UI runtime (which disables ComposerPrimitive.Send
 * while `isRunning`).
 */
type Controls = {
  isRunning: boolean
  hasActiveRun: boolean
  text: string
  onQueueFollowUp?: (text: string) => void | Promise<void>
  onStopActiveRun?: () => void | Promise<void>
}

const ControlsContext = createContext<Controls>({
  isRunning: false,
  hasActiveRun: false,
  text: '',
})

function ComposerActionUnderTest() {
  const { isRunning, hasActiveRun, text, onQueueFollowUp, onStopActiveRun } =
    useContext(ControlsContext)
  return (
    <div>
      {isRunning && onQueueFollowUp ? (
        <button
          type="button"
          aria-label="Queue follow-up"
          disabled={!text.trim()}
          onClick={() => void onQueueFollowUp(text.trim())}
        >
          Queue
        </button>
      ) : (
        <button type="button" aria-label="Send">
          Send
        </button>
      )}
      {isRunning || hasActiveRun ? (
        <button type="button" aria-label="Stop active run" onClick={() => void onStopActiveRun?.()}>
          Stop
        </button>
      ) : null}
    </div>
  )
}

function Harness(props: Controls) {
  return (
    <ControlsContext.Provider value={props}>
      <ComposerActionUnderTest />
    </ControlsContext.Provider>
  )
}

let container: HTMLDivElement
let root: Root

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

describe('ComposerAction while a run is active', () => {
  it('keeps a queue/send control usable alongside Stop while running', async () => {
    const onQueueFollowUp = vi.fn()
    const onStopActiveRun = vi.fn()
    await act(async () => {
      root.render(
        <Harness
          isRunning
          hasActiveRun
          text="next instruction"
          onQueueFollowUp={onQueueFollowUp}
          onStopActiveRun={onStopActiveRun}
        />,
      )
    })
    const queueBtn = container.querySelector(
      'button[aria-label="Queue follow-up"]',
    ) as HTMLButtonElement | null
    const stopBtn = container.querySelector(
      'button[aria-label="Stop active run"]',
    ) as HTMLButtonElement | null
    expect(queueBtn).not.toBeNull()
    expect(queueBtn?.disabled).toBe(false)
    expect(stopBtn).not.toBeNull()
    await act(async () => {
      queueBtn?.click()
      stopBtn?.click()
    })
    expect(onQueueFollowUp).toHaveBeenCalledWith('next instruction')
    expect(onStopActiveRun).toHaveBeenCalled()
  })

  it('shows Send when idle and hides Stop when there is no active run', async () => {
    await act(async () => {
      root.render(<Harness isRunning={false} hasActiveRun={false} text="hello" />)
    })
    expect(container.querySelector('button[aria-label="Send"]')).not.toBeNull()
    expect(container.querySelector('button[aria-label="Stop active run"]')).toBeNull()
  })
})
