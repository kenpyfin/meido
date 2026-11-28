import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CanvasRail } from './canvas-rail'
import type { PersonaCanvas } from '../lib/canvases'

const canvases: PersonaCanvas[] = [
  {
    id: 'c1',
    title: 'Scorer',
    kind: 'html',
    html: '<button id="ask">Ask</button>',
    state_json: { score: 1 },
    pinned: true,
    version: 1,
    created_at: '2026-04-01T00:00:00Z',
    updated_at: '2026-04-01T00:00:00Z',
  },
  {
    id: 'c2',
    title: 'Checklist',
    kind: 'html',
    html: '<ul><li>One</li></ul>',
    state_json: {},
    pinned: false,
    version: 3,
    created_at: '2026-04-02T00:00:00Z',
    updated_at: '2026-04-02T00:00:00Z',
  },
]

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

describe('CanvasRail', () => {
  it('shows the empty state when there is no canvas', async () => {
    await act(async () => {
      root.render(
        <CanvasRail
          canvases={[]}
          selected={null}
          onSelect={() => {}}
          onRename={() => {}}
          onTogglePin={() => {}}
          onDelete={() => {}}
          onPatchState={() => {}}
          onCanvasSend={() => {}}
        />,
      )
    })
    expect(container.textContent).toContain('Interactive canvas')
    expect(container.textContent).toContain('Ask the assistant to build a mini-app')
    expect(container.querySelector('iframe')).toBeNull()
  })

  it('renders a sandboxed iframe without allow-same-origin', async () => {
    await act(async () => {
      root.render(
        <CanvasRail
          canvases={canvases}
          selected={canvases[0]}
          onSelect={() => {}}
          onRename={() => {}}
          onTogglePin={() => {}}
          onDelete={() => {}}
          onPatchState={() => {}}
          onCanvasSend={() => {}}
        />,
      )
    })
    const iframe = container.querySelector('iframe')
    expect(iframe).not.toBeNull()
    expect(iframe?.getAttribute('sandbox')).toBe('allow-scripts')
    expect(iframe?.getAttribute('sandbox')).not.toContain('allow-same-origin')
    expect(iframe?.getAttribute('srcdoc') || '').toContain('window.meido=')
  })

  it('keeps srcDoc stable across state-only updates', async () => {
    const selected = canvases[0]
    await act(async () => {
      root.render(
        <CanvasRail
          canvases={canvases}
          selected={selected}
          onSelect={() => {}}
          onRename={() => {}}
          onTogglePin={() => {}}
          onDelete={() => {}}
          onPatchState={() => {}}
          onCanvasSend={() => {}}
        />,
      )
    })
    const first = container.querySelector('iframe')?.getAttribute('srcdoc') ?? ''
    await act(async () => {
      root.render(
        <CanvasRail
          canvases={canvases}
          selected={{ ...selected, state_json: { score: 99 } }}
          onSelect={() => {}}
          onRename={() => {}}
          onTogglePin={() => {}}
          onDelete={() => {}}
          onPatchState={() => {}}
          onCanvasSend={() => {}}
        />,
      )
    })
    const second = container.querySelector('iframe')?.getAttribute('srcdoc') ?? ''
    expect(second).toBe(first)

    await act(async () => {
      root.render(
        <CanvasRail
          canvases={canvases}
          selected={{ ...selected, version: 2, html: '<p>v2</p>', state_json: { score: 99 } }}
          onSelect={() => {}}
          onRename={() => {}}
          onTogglePin={() => {}}
          onDelete={() => {}}
          onPatchState={() => {}}
          onCanvasSend={() => {}}
        />,
      )
    })
    const third = container.querySelector('iframe')?.getAttribute('srcdoc') ?? ''
    expect(third).not.toBe(first)
    expect(third).toContain('<p>v2</p>')
  })

  it('ignores postMessage from other sources and accepts iframe actions', async () => {
    const onPatchState = vi.fn()
    const onCanvasSend = vi.fn()
    await act(async () => {
      root.render(
        <CanvasRail
          canvases={canvases}
          selected={canvases[0]}
          onSelect={() => {}}
          onRename={() => {}}
          onTogglePin={() => {}}
          onDelete={() => {}}
          onPatchState={onPatchState}
          onCanvasSend={onCanvasSend}
        />,
      )
    })
    const iframe = container.querySelector('iframe') as HTMLIFrameElement
    window.dispatchEvent(
      new MessageEvent('message', {
        data: { type: 'meido:action', prompt: 'from stranger' },
        source: window,
      }),
    )
    expect(onCanvasSend).not.toHaveBeenCalled()

    Object.defineProperty(iframe, 'contentWindow', {
      configurable: true,
      value: window,
    })
    window.dispatchEvent(
      new MessageEvent('message', {
        data: { type: 'meido:action', prompt: 'Analyze selection', payload: { id: 1 } },
        source: window,
      }),
    )
    expect(onCanvasSend).toHaveBeenCalledWith('Analyze selection', { id: 1 })
  })
})
