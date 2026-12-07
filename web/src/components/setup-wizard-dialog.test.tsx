import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CoordinatorSettingsResponse } from '@/lib/coordinator-voice/types'
import { buttonByText, flush, setInputValue } from '@/test-utils/ui-mocks'
import { SetupWizardDialog } from './setup-wizard-dialog'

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
vi.mock('./llm-model-fields', () => ({
  LlmModelFields: ({
    onProvider,
    onModel,
    onListed,
  }: {
    onProvider: (id: string) => void
    onModel: (id: string) => void
    onListed?: (ids: string[]) => void
  }) => {
    React.useEffect(() => {
      onProvider('openai')
      onModel('gpt')
      onListed?.(['gpt'])
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [])
    return <div>LLM fields</div>
  },
}))
vi.mock('@/components/ui/dialog', async () => (await import('@/test-utils/ui-mocks')).dialogModule)
vi.mock('@/components/ui/select', async () => (await import('@/test-utils/ui-mocks')).selectModule)
vi.mock('@/components/ui/switch', async () => (await import('@/test-utils/ui-mocks')).switchModule)
vi.mock('@/components/ui/button', async () => (await import('@/test-utils/ui-mocks')).buttonModule)
vi.mock('@/components/ui/input', async () => (await import('@/test-utils/ui-mocks')).inputModule)

function settings(overrides: Partial<CoordinatorSettingsResponse> = {}): CoordinatorSettingsResponse {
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
    tts_route: { source: 'gemini', model: 'tts', voice: 'Kore' },
    google_key_set: false,
    openai_key_set: false,
    provider_key_set: false,
    ready_error: 'Add a Google (Gemini) key under Settings → Connections first.',
    system_llm: { configured: true, label: 'openai · gpt' },
    voices: { gemini: ['Kore'], openai: ['alloy'] },
    ...overrides,
  }
}

const envConfig = { fields: [], probes: { mempalace_installed: false, steel_installed: false } }
const api = vi.fn()

let container: HTMLDivElement
let root: Root

async function mount() {
  await act(async () => {
    root.render(
      <SetupWizardDialog api={api as never} open onOpenChange={vi.fn()} onRestart={vi.fn()} restartBusy={false} />,
    )
  })
  await act(async () => {
    await flush()
  })
}

async function pressContinue() {
  await act(async () => {
    buttonByText(container, 'Continue')?.click()
  })
  await act(async () => {
    await flush()
  })
}

async function reachCoordinatorStep() {
  for (let i = 0; i < 4; i += 1) await pressContinue()
}

function heading(): string {
  return container.querySelector('p')?.textContent ?? ''
}

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  for (const fn of Object.values(apiMocks)) fn.mockReset()
  api.mockReset().mockImplementation(async () => envConfig)
  apiMocks.fetchCoordinatorSettings.mockResolvedValue(settings())
  apiMocks.fetchCoordinatorModels.mockResolvedValue(['gemini-live-model'])
  apiMocks.saveCoordinatorSettings.mockResolvedValue({})
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
})

describe('SetupWizardDialog Coordinator step', () => {
  it('adds the Coordinator step after System LLM and counts eight steps', async () => {
    await mount()
    expect(heading()).toContain('Step 1 of 8: Workspace')
    await reachCoordinatorStep()
    expect(heading()).toContain('Step 5 of 8: Coordinator')
    expect(container.textContent).toContain('It stays off unless you turn it on.')
    expect(apiMocks.fetchCoordinatorSettings).toHaveBeenCalledTimes(1)
  })

  it('does not load Coordinator settings before its step', async () => {
    await mount()
    await pressContinue()
    expect(apiMocks.fetchCoordinatorSettings).not.toHaveBeenCalled()
  })

  it('leaves the Coordinator off and moves on without writing anything', async () => {
    await mount()
    await reachCoordinatorStep()
    await pressContinue()
    expect(heading()).toContain('Step 6 of 8: Cursor')
    expect(apiMocks.saveCoordinatorSettings).not.toHaveBeenCalled()
  })

  it('blocks Continue until a missing key is pasted, then saves key and settings', async () => {
    await mount()
    await reachCoordinatorStep()
    await act(async () => (container.querySelector('[aria-label="Enable Meido Coordinator"]') as HTMLInputElement).click())
    await pressContinue()
    expect(heading()).toContain('Coordinator')
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('Paste a Google (Gemini) API key')
    expect(apiMocks.saveCoordinatorSettings).not.toHaveBeenCalled()

    const key = container.querySelector('input[type="password"]') as HTMLInputElement
    expect(key.placeholder).toBe('Leave blank to keep the saved value')
    await act(async () => setInputValue(key, 'not-a-real-key'))
    api.mockClear()
    await pressContinue()

    const connection = api.mock.calls.find(([path]) => path === '/api/connections') as [string, RequestInit]
    expect(JSON.parse(String(connection[1].body))).toEqual({ id: 'google', secret: 'not-a-real-key' })
    expect(apiMocks.saveCoordinatorSettings).toHaveBeenCalledTimes(1)
    expect(apiMocks.saveCoordinatorSettings.mock.calls[0][0]).toMatchObject({ enabled: true, engine: 'gemini_live' })
    expect(JSON.stringify(apiMocks.saveCoordinatorSettings.mock.calls[0][0])).not.toContain('not-a-real-key')
    expect(heading()).toContain('Step 6 of 8: Cursor')
  })

  it('turns an enabled Coordinator off when the switch is cleared', async () => {
    apiMocks.fetchCoordinatorSettings.mockResolvedValue(
      settings({
        google_key_set: true,
        ready_error: null,
        settings: { ...settings().settings, enabled: true },
      }),
    )
    await mount()
    await reachCoordinatorStep()
    const toggle = container.querySelector('[aria-label="Enable Meido Coordinator"]') as HTMLInputElement
    expect(toggle.checked).toBe(true)
    await act(async () => toggle.click())
    await pressContinue()
    expect(apiMocks.saveCoordinatorSettings).toHaveBeenCalledWith({ enabled: false })
    expect(heading()).toContain('Step 6 of 8: Cursor')
  })

  it('still requires MemPalace and Steel by step name, not by number', async () => {
    await mount()
    await reachCoordinatorStep()
    await pressContinue()
    await pressContinue()
    expect(heading()).toContain('Step 7 of 8: MemPalace and Steel')
    await pressContinue()
    expect(heading()).toContain('Step 7 of 8')
    expect(container.textContent).toContain('MemPalace and Steel Browser are required.')
  })
})
