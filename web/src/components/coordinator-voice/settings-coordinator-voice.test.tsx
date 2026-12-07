import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CoordinatorSettingsResponse } from '@/lib/coordinator-voice/types'
import { buttonByText, chooseOption, flush, setInputValue } from '@/test-utils/ui-mocks'
import { SettingsCoordinatorVoicePanel } from './settings-coordinator-voice'

const apiMocks = vi.hoisted(() => ({
  fetchCoordinatorSettings: vi.fn(),
  saveCoordinatorSettings: vi.fn(),
  fetchCoordinatorModels: vi.fn(),
}))

vi.mock('@/lib/coordinator-voice/coordinator-api', () => ({
  ...apiMocks,
  COORDINATOR_SETTINGS_EVENT: 'meido:coordinator-settings-changed',
  notifyCoordinatorSettingsChanged: () => undefined,
}))
vi.mock('@/lib/coordinator-voice/pcm-player', () => ({
  PcmStreamPlayer: class {},
  speakCoordinatorText: () => ({ done: Promise.resolve(), cancel: () => undefined }),
}))
vi.mock('../llm-model-fields', () => ({
  LlmModelFields: ({ provider, model }: { provider: string; model: string }) => (
    <div data-testid="llm-fields">{provider}/{model}</div>
  ),
}))
vi.mock('@/components/ui/select', async () => (await import('@/test-utils/ui-mocks')).selectModule)
vi.mock('@/components/ui/switch', async () => (await import('@/test-utils/ui-mocks')).switchModule)
vi.mock('@/components/ui/button', async () => (await import('@/test-utils/ui-mocks')).buttonModule)
vi.mock('@/components/ui/input', async () => (await import('@/test-utils/ui-mocks')).inputModule)

function response(overrides: Partial<CoordinatorSettingsResponse> = {}): CoordinatorSettingsResponse {
  return {
    ok: true,
    settings: {
      enabled: false,
      engine: 'gemini_live',
      provider: 'google',
      model: 'gemini-live-model',
      voice: 'Kore',
      tts_source: 'match',
      tts_model: '',
      tts_local_url: '',
      brief_all_long_runs: false,
    },
    tts_route: { source: 'gemini', model: 'tts-model', voice: 'Kore' },
    google_key_set: false,
    openai_key_set: false,
    provider_key_set: false,
    ready_error: 'Add a Google (Gemini) key under Settings → Connections first.',
    system_llm: { configured: true, label: 'openai · gpt' },
    voices: { gemini: ['Kore', 'Puck'], openai: ['alloy', 'verse'] },
    ...overrides,
  }
}

let container: HTMLDivElement
let root: Root
const api = vi.fn()
const onError = vi.fn()
const onSaved = vi.fn()

async function mount() {
  await act(async () => {
    root.render(<SettingsCoordinatorVoicePanel api={api as never} onError={onError} onSaved={onSaved} />)
  })
  await act(async () => {
    await flush()
  })
}

function field(label: string): HTMLInputElement | HTMLSelectElement {
  return container.querySelector(`[aria-label="${label}"]`) as HTMLInputElement | HTMLSelectElement
}

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  for (const fn of Object.values(apiMocks)) fn.mockReset()
  api.mockReset().mockResolvedValue({ ok: true })
  onError.mockReset()
  onSaved.mockReset()
  apiMocks.fetchCoordinatorSettings.mockResolvedValue(response())
  apiMocks.fetchCoordinatorModels.mockResolvedValue(['gemini-live-model', 'gemini-live-2'])
  apiMocks.saveCoordinatorSettings.mockResolvedValue({})
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
})

describe('SettingsCoordinatorVoicePanel', () => {
  it('starts off, states it in words, and disables the only commit', async () => {
    await mount()
    expect(container.textContent).toContain('The Coordinator is off.')
    const filled = Array.from(container.querySelectorAll('button[data-variant="default"]'))
    expect(filled.map((b) => b.textContent)).toEqual(['Save Coordinator'])
    expect((buttonByText(container, 'Save Coordinator') as HTMLButtonElement).disabled).toBe(true)
    expect(apiMocks.saveCoordinatorSettings).not.toHaveBeenCalled()
  })

  it('masks the key, explains a missing key, and keeps Save blocked until it is pasted', async () => {
    await mount()
    await act(async () => field('Enable Meido Coordinator').click())
    const key = container.querySelector('input[type="password"]') as HTMLInputElement
    expect(key.placeholder).toBe('Leave blank to keep the saved value')
    expect(container.textContent).toContain('Missing')
    expect(container.textContent).toContain('Paste a Google (Gemini) API key')
    expect((buttonByText(container, 'Save Coordinator') as HTMLButtonElement).disabled).toBe(true)
    await act(async () => setInputValue(key, 'pasted-key'))
    expect((buttonByText(container, 'Save Coordinator') as HTMLButtonElement).disabled).toBe(false)
  })

  it('saves the key to Connections and the choices to Coordinator settings, never together', async () => {
    await mount()
    await act(async () => field('Enable Meido Coordinator').click())
    const key = container.querySelector('input[type="password"]') as HTMLInputElement
    await act(async () => setInputValue(key, 'AIza-not-a-real-key'))
    await act(async () => buttonByText(container, 'Save Coordinator')?.click())
    await act(async () => {
      await flush()
    })

    expect(api).toHaveBeenCalledTimes(1)
    const [path, init] = api.mock.calls[0] as [string, RequestInit]
    expect(path).toBe('/api/connections')
    expect(init.method).toBe('PATCH')
    expect(JSON.parse(String(init.body))).toEqual({ id: 'google', secret: 'AIza-not-a-real-key' })

    expect(apiMocks.saveCoordinatorSettings).toHaveBeenCalledTimes(1)
    const patch = apiMocks.saveCoordinatorSettings.mock.calls[0][0] as Record<string, unknown>
    expect(patch).toMatchObject({
      enabled: true,
      engine: 'gemini_live',
      provider: 'google',
      model: 'gemini-live-model',
    })
    expect(JSON.stringify(patch)).not.toContain('AIza')
    expect(onSaved).toHaveBeenCalled()
    expect((container.querySelector('input[type="password"]') as HTMLInputElement).value).toBe('')
  })

  it('shows (set) and skips the Connections write when the key is stored', async () => {
    apiMocks.fetchCoordinatorSettings.mockResolvedValue(
      response({ google_key_set: true, ready_error: null, settings: { ...response().settings, enabled: true } }),
    )
    await mount()
    expect(container.textContent).toContain('(set)')
    expect(container.textContent).toContain('Ready')
    await act(async () => field('Brief long replies too').click())
    await act(async () => buttonByText(container, 'Save Coordinator')?.click())
    await act(async () => {
      await flush()
    })
    expect(api).not.toHaveBeenCalled()
    expect(apiMocks.saveCoordinatorSettings).toHaveBeenCalledTimes(1)
    expect(apiMocks.saveCoordinatorSettings.mock.calls[0][0]).toMatchObject({ brief_all_long_runs: true })
  })

  it('keeps the draft and says why when the server refuses the write', async () => {
    apiMocks.fetchCoordinatorSettings.mockResolvedValue(response({ google_key_set: true, ready_error: null }))
    apiMocks.saveCoordinatorSettings.mockRejectedValue(new Error('Pick a model first.'))
    await mount()
    await act(async () => field('Enable Meido Coordinator').click())
    await act(async () => buttonByText(container, 'Save Coordinator')?.click())
    await act(async () => {
      await flush()
    })
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('Pick a model first.')
    expect((field('Enable Meido Coordinator') as HTMLInputElement).checked).toBe(true)
    expect((buttonByText(container, 'Save Coordinator') as HTMLButtonElement).disabled).toBe(false)
  })

  it('follows the System LLM on the standard engine and clears provider and model', async () => {
    apiMocks.fetchCoordinatorSettings.mockResolvedValue(response({ google_key_set: true, ready_error: null }))
    await mount()
    await act(async () => chooseOption(field('Coordinator engine') as HTMLSelectElement, 'standard_llm'))
    expect(container.textContent).toContain('Use the System LLM')
    expect((field('Use the System LLM') as HTMLInputElement).checked).toBe(true)
    await act(async () => field('Enable Meido Coordinator').click())
    await act(async () => buttonByText(container, 'Save Coordinator')?.click())
    await act(async () => {
      await flush()
    })
    expect(apiMocks.saveCoordinatorSettings.mock.calls[0][0]).toMatchObject({
      enabled: true,
      engine: 'standard_llm',
      provider: '',
      model: '',
    })
    expect(api).not.toHaveBeenCalled()
  })

  it('previews the saved voice only when nothing is unsaved', async () => {
    apiMocks.fetchCoordinatorSettings.mockResolvedValue(
      response({ google_key_set: true, ready_error: null, settings: { ...response().settings, enabled: true } }),
    )
    await mount()
    expect((buttonByText(container, 'Preview voice') as HTMLButtonElement).disabled).toBe(false)
    await act(async () => chooseOption(field('Coordinator voice') as HTMLSelectElement, 'Puck'))
    expect((buttonByText(container, 'Preview voice') as HTMLButtonElement).disabled).toBe(true)
    expect(container.textContent).toContain('Save Coordinator first')
  })
})
