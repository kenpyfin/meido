import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SettingsAntigravityPanel } from './settings-antigravity'

vi.mock('./confirm-dialog', () => ({ ConfirmDialog: () => null }))
vi.mock('./skeleton', () => ({ SettingsPanelSkeleton: () => <div>Loading</div> }))
vi.mock('@/components/ui/button', () => ({
  Button: ({ children, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement>) => (
    <button {...props}>{children}</button>
  ),
}))
vi.mock('@/components/ui/input', () => ({
  Input: (props: React.InputHTMLAttributes<HTMLInputElement>) => <input {...props} />,
}))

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

describe('SettingsAntigravityPanel', () => {
  it('shows Needs sign-in and never leaks tokens', async () => {
    const onError = vi.fn()
    const api = vi.fn(async (path: string) => {
      if (path.includes('/models')) {
        return { models: [{ id: 'gemini-2.5-pro', display_name: 'Gemini 2.5 Pro' }] }
      }
      return {
        oauth_connected: false,
        engine_ready: false,
        model: '',
        access_token: 'ya29.should-not-appear',
        refresh_token: '1//should-not-appear',
      }
    })
    await act(async () => {
      root.render(
        <SettingsAntigravityPanel
          api={api as <T>(path: string, init?: RequestInit) => Promise<T>}
          onError={onError}
          activePersonaId={3}
        />,
      )
    })
    await act(async () => {
      await Promise.resolve()
    })
    expect(container.textContent).toContain('Needs sign-in')
    expect(container.textContent).toContain('Sign in with Google')
    expect(container.textContent).not.toContain('ya29.should-not-appear')
    expect(container.textContent).not.toContain('1//should-not-appear')
    expect(container.textContent).toContain('Save Antigravity model')
    expect(onError).not.toHaveBeenCalled()
  })

  it('shows Connected state with masked account', async () => {
    const onError = vi.fn()
    const api = vi.fn(async (path: string) => {
      if (path.includes('/models')) {
        return { models: [{ id: 'gemini-2.5-pro', display_name: 'Gemini 2.5 Pro' }] }
      }
      return {
        oauth_connected: true,
        engine_ready: true,
        model: 'gemini-2.5-pro',
        account_email: 'a***@example.com',
        project_id: 'proj-1',
        tier: 'free',
      }
    })
    await act(async () => {
      root.render(
        <SettingsAntigravityPanel
          api={api as <T>(path: string, init?: RequestInit) => Promise<T>}
          onError={onError}
          activePersonaId={3}
        />,
      )
    })
    await act(async () => {
      await Promise.resolve()
    })
    expect(container.textContent).toContain('Ready')
    expect(container.textContent).toContain('a***@example.com')
    expect(container.textContent).toContain('Disconnect Antigravity')
    expect(container.textContent).toContain('Save Antigravity model')
    expect(onError).not.toHaveBeenCalled()
  })
})
