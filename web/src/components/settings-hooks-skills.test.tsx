import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SettingsHooksPanel, SettingsSkillsPanel } from './settings-hooks-skills'
import { chooseOption, flush } from '@/test-utils/ui-mocks'

vi.mock('./skeleton', () => ({ SettingsPanelSkeleton: () => <div>Loading</div> }))
vi.mock('@/components/ui/button', async () => (await import('@/test-utils/ui-mocks')).buttonModule)
vi.mock('@/components/ui/input', async () => (await import('@/test-utils/ui-mocks')).inputModule)
vi.mock('@/components/ui/select', async () => (await import('@/test-utils/ui-mocks')).selectModule)
vi.mock('@/components/ui/switch', async () => (await import('@/test-utils/ui-mocks')).switchModule)
vi.mock('@/components/ui/badge', () => ({
  Badge: ({ children }: { children: React.ReactNode }) => <span>{children}</span>,
}))
vi.mock('@/components/ui/checkbox', () => ({
  Checkbox: ({
    checked,
    onCheckedChange,
    disabled,
    className,
  }: {
    checked?: boolean
    onCheckedChange?: (checked: boolean | 'indeterminate') => void
    disabled?: boolean
    className?: string
  }) => (
    <input
      type="checkbox"
      className={className}
      checked={checked === true}
      disabled={disabled}
      onClick={() => onCheckedChange?.(!(checked === true))}
      onChange={() => {}}
    />
  ),
}))

function rowCheckboxFor(name: string): HTMLInputElement | null {
  const marker = Array.from(container.querySelectorAll('span')).find(
    (el) => el.textContent?.includes(name) && el.className.includes('font-medium'),
  )
  let node: HTMLElement | null = marker ?? null
  while (node) {
    const checkbox = node.querySelector(':scope > input[type="checkbox"]') as HTMLInputElement | null
    if (checkbox) return checkbox
    node = node.parentElement
  }
  return null
}

const restrictedHooks = [
  {
    id: 1,
    name: 'allowed-hook',
    event_name: 'BeforeTurn',
    matcher: null,
    action_type: 'prompt',
    action_payload_json: '{}',
    scoped_persona_ids: null,
    is_global: true,
    enabled: true,
    updated_at: '2026-01-01T00:00:00Z',
    scoped_for_persona: true,
    allowed_for_persona: true,
    active_for_persona: true,
  },
  {
    id: 2,
    name: 'unselected-hook',
    event_name: 'PreToolUse',
    matcher: null,
    action_type: 'command',
    action_payload_json: '{}',
    scoped_persona_ids: null,
    is_global: true,
    enabled: true,
    updated_at: '2026-01-01T00:00:00Z',
    scoped_for_persona: true,
    allowed_for_persona: false,
    active_for_persona: false,
  },
  {
    id: 3,
    name: 'other-persona-hook',
    event_name: 'PostToolUse',
    matcher: null,
    action_type: 'block',
    action_payload_json: '{}',
    scoped_persona_ids: [99],
    is_global: false,
    enabled: true,
    updated_at: '2026-01-01T00:00:00Z',
    scoped_for_persona: false,
    allowed_for_persona: false,
    active_for_persona: false,
  },
]

const restrictedSkills = [
  {
    name: 'allowed-skill',
    description: 'Allowed skill',
    remote: false,
    allowed_for_persona: true,
  },
  {
    name: 'unselected-skill',
    description: 'Not in allowlist',
    remote: false,
    allowed_for_persona: false,
  },
]

function hooksApi() {
  return vi.fn(async (path: string) => {
    if (path.startsWith('/api/hooks')) return { hooks: restrictedHooks }
    if (path.startsWith('/api/skills')) {
      return { skills: [], total: 0, remote_count: 0 }
    }
    if (path.includes('/policy')) {
      return {
        allowed_hook_ids: [1],
        allowed_skill_names: null,
        uses_default_hooks: false,
        uses_default_skills: true,
      }
    }
    return {}
  })
}

function skillsApi() {
  return vi.fn(async (path: string) => {
    if (path.startsWith('/api/hooks')) return { hooks: [] }
    if (path.startsWith('/api/skills')) {
      return { skills: restrictedSkills, total: restrictedSkills.length, remote_count: 0 }
    }
    if (path.includes('/policy')) {
      return {
        allowed_hook_ids: null,
        allowed_skill_names: ['allowed-skill'],
        uses_default_hooks: true,
        uses_default_skills: false,
      }
    }
    return {}
  })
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

describe('SettingsHooksPanel restricted catalog', () => {
  it('shows selected and unselected in-scope hooks, hides other-persona until toggled', async () => {
    const onError = vi.fn()
    const api = hooksApi()
    await act(async () => {
      root.render(
        <SettingsHooksPanel
          api={api as <T>(path: string, init?: RequestInit) => Promise<T>}
          onError={onError}
          activePersonaId={7}
        />,
      )
    })
    await act(async () => {
      await flush()
    })

    expect(container.textContent).toContain('allowed-hook')
    expect(container.textContent).toContain('unselected-hook')
    expect(container.textContent).toContain('Not in allowlist')
    expect(container.textContent).not.toContain('other-persona-hook')
    expect(container.textContent).toContain(
      'Show all personas (include hooks scoped to other personas)',
    )

    const showAll = Array.from(container.querySelectorAll('input[type="checkbox"]')).find((el) =>
      el.closest('label')?.textContent?.includes('Show all personas'),
    ) as HTMLInputElement | undefined
    expect(showAll).toBeTruthy()
    await act(async () => {
      showAll!.click()
    })
    expect(container.textContent).toContain('other-persona-hook')
    expect(onError).not.toHaveBeenCalled()
  })

  it('lets the operator check an unselected in-scope hook', async () => {
    const onError = vi.fn()
    const api = hooksApi()
    await act(async () => {
      root.render(
        <SettingsHooksPanel
          api={api as <T>(path: string, init?: RequestInit) => Promise<T>}
          onError={onError}
          activePersonaId={7}
        />,
      )
    })
    await act(async () => {
      await flush()
    })

    const checkbox = rowCheckboxFor('unselected-hook')
    expect(checkbox).toBeTruthy()
    expect(checkbox!.checked).toBe(false)

    await act(async () => {
      checkbox!.click()
    })
    expect(rowCheckboxFor('unselected-hook')!.checked).toBe(true)
    expect(container.textContent).toContain('2 of 3 hooks allowed')
    expect(onError).not.toHaveBeenCalled()
  })
})

describe('SettingsSkillsPanel restricted catalog', () => {
  it('shows selected and unselected skills when restriction is on', async () => {
    const onError = vi.fn()
    const api = skillsApi()
    await act(async () => {
      root.render(
        <SettingsSkillsPanel
          api={api as <T>(path: string, init?: RequestInit) => Promise<T>}
          onError={onError}
          activePersonaId={7}
        />,
      )
    })
    await act(async () => {
      await flush()
    })

    expect(container.textContent).toContain('allowed-skill')
    expect(container.textContent).toContain('unselected-skill')
    expect(container.textContent).toContain('Not in allowlist')
    expect(container.textContent).toContain('1 of 2 skills allowed')
    expect(container.textContent).not.toContain('Show all personas')
    expect(onError).not.toHaveBeenCalled()
  })

  it('lets the operator check an unselected skill and filters by status', async () => {
    const onError = vi.fn()
    const api = skillsApi()
    await act(async () => {
      root.render(
        <SettingsSkillsPanel
          api={api as <T>(path: string, init?: RequestInit) => Promise<T>}
          onError={onError}
          activePersonaId={7}
        />,
      )
    })
    await act(async () => {
      await flush()
    })

    const checkbox = rowCheckboxFor('unselected-skill')
    expect(checkbox).toBeTruthy()
    expect(checkbox!.checked).toBe(false)

    await act(async () => {
      checkbox!.click()
    })
    expect(rowCheckboxFor('unselected-skill')!.checked).toBe(true)
    expect(container.textContent).toContain('2 of 2 skills allowed')

    const statusSelect = container.querySelector(
      'select[aria-label="Skill status"]',
    ) as HTMLSelectElement | null
    expect(statusSelect).toBeTruthy()
    await act(async () => {
      chooseOption(statusSelect!, 'blocked')
    })
    expect(container.textContent).not.toContain('allowed-skill')
    expect(container.textContent).not.toContain('unselected-skill')
    expect(container.textContent).toContain('No skills match the current filter.')

    await act(async () => {
      chooseOption(statusSelect!, 'allowed')
    })
    expect(container.textContent).toContain('allowed-skill')
    expect(container.textContent).toContain('unselected-skill')
    expect(onError).not.toHaveBeenCalled()
  })
})
