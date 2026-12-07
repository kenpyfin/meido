import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  fetchCoordinatorModels,
  fetchCoordinatorSettings,
  saveCoordinatorSettings,
} from '@/lib/coordinator-voice/coordinator-api'
import type {
  CoordinatorEngine,
  CoordinatorSettingsPatch,
  CoordinatorSettingsResponse,
  CoordinatorVoiceSettings,
} from '@/lib/coordinator-voice/types'

type Api = <T>(path: string, init?: RequestInit) => Promise<T>

export const ENGINE_OPTIONS: Array<{ id: CoordinatorEngine; label: string; provider: string | null }> = [
  { id: 'gemini_live', label: 'Google Gemini Live', provider: 'google' },
  { id: 'openai_realtime', label: 'OpenAI Realtime', provider: 'openai' },
  { id: 'standard_llm', label: 'Standard LLM + voice bridge', provider: null },
]

export const TTS_SOURCE_OPTIONS: Array<{ id: CoordinatorVoiceSettings['tts_source']; label: string }> = [
  { id: 'match', label: 'Match the Coordinator provider' },
  { id: 'gemini', label: 'Google Gemini voice' },
  { id: 'openai', label: 'OpenAI voice' },
  { id: 'local_openai', label: 'Local OpenAI-compatible server' },
  { id: 'browser', label: 'This browser voice' },
]

/** Providers whose key is written through `PATCH /api/connections` with the provider id. */
const KEYED_PROVIDERS = new Set(['google', 'openai', 'anthropic', 'xai', 'openrouter', 'deepseek'])

function normalizeProvider(raw: string): string {
  const id = raw.trim().toLowerCase()
  if (id === 'gemini') return 'google'
  if (id === 'grok') return 'xai'
  return id
}

export function engineProvider(engine: CoordinatorEngine, provider: string): string {
  const fixed = ENGINE_OPTIONS.find((option) => option.id === engine)?.provider
  return fixed ?? normalizeProvider(provider)
}

export type KeyState = 'set' | 'missing' | 'not_needed'

export type CoordinatorDraft = CoordinatorVoiceSettings & {
  /** Standard engine only: follow the System LLM instead of a chosen provider and model. */
  use_system_llm: boolean
}

export type CoordinatorSettingsController = {
  loading: boolean
  busy: boolean
  error: string
  notice: string
  server: CoordinatorSettingsResponse | null
  draft: CoordinatorDraft | null
  dirty: boolean
  keyDraft: string
  setKeyDraft: (value: string) => void
  keyLabel: string
  keyState: KeyState
  connectionId: string | null
  realtimeModels: string[]
  loadingModels: boolean
  refreshModels: () => Promise<void>
  update: (patch: Partial<CoordinatorDraft>) => void
  setEngine: (engine: CoordinatorEngine) => void
  /** Why Save cannot run, in words. Null when it can. */
  blocker: string | null
  save: (overrides?: Partial<CoordinatorDraft>) => Promise<boolean>
  reload: () => Promise<void>
}

function toDraft(settings: CoordinatorVoiceSettings): CoordinatorDraft {
  return {
    ...settings,
    use_system_llm: settings.engine === 'standard_llm' && !settings.provider && !settings.model,
  }
}

function sameSettings(a: CoordinatorDraft, b: CoordinatorDraft): boolean {
  return (
    a.enabled === b.enabled &&
    a.engine === b.engine &&
    a.provider === b.provider &&
    a.model === b.model &&
    a.voice === b.voice &&
    a.tts_source === b.tts_source &&
    a.tts_model === b.tts_model &&
    a.tts_local_url === b.tts_local_url &&
    a.brief_all_long_runs === b.brief_all_long_runs &&
    a.use_system_llm === b.use_system_llm
  )
}

function keyLabelFor(provider: string): string {
  switch (provider) {
    case 'google':
      return 'Google (Gemini) API key'
    case 'openai':
      return 'OpenAI API key'
    case 'anthropic':
      return 'Anthropic API key'
    case 'xai':
      return 'xAI API key'
    case 'openrouter':
      return 'OpenRouter API key'
    case 'deepseek':
      return 'DeepSeek API key'
    default:
      return 'Provider API key'
  }
}

/**
 * One state machine for the onboarding step and the Settings page, so the two cannot drift.
 * The key goes to `/api/connections` only when the field is not blank. Settings go to
 * `/api/coordinator/voice/settings`. Neither value is ever logged or echoed back.
 */
export function useCoordinatorSettings(api: Api, active = true): CoordinatorSettingsController {
  const [server, setServer] = useState<CoordinatorSettingsResponse | null>(null)
  const [saved, setSaved] = useState<CoordinatorDraft | null>(null)
  const [draft, setDraft] = useState<CoordinatorDraft | null>(null)
  const [keyDraft, setKeyDraft] = useState('')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [realtimeModels, setRealtimeModels] = useState<string[]>([])
  const [loadingModels, setLoadingModels] = useState(false)
  const draftRef = useRef<CoordinatorDraft | null>(null)
  draftRef.current = draft

  const reload = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const data = await fetchCoordinatorSettings()
      setServer(data)
      const next = toDraft(data.settings)
      setSaved(next)
      setDraft(next)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (active) void reload()
  }, [active, reload])

  const engine = draft?.engine ?? 'gemini_live'
  const provider = draft ? engineProvider(draft.engine, draft.provider) : ''
  const live = engine !== 'standard_llm'

  const refreshModels = useCallback(async () => {
    if (!live || (provider !== 'google' && provider !== 'openai')) {
      setRealtimeModels([])
      return
    }
    setLoadingModels(true)
    try {
      const ids = await fetchCoordinatorModels(provider, 'realtime')
      setRealtimeModels(ids)
      setError('')
    } catch (err) {
      setRealtimeModels([])
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoadingModels(false)
    }
  }, [live, provider])

  useEffect(() => {
    if (!active || !draft) return
    void refreshModels()
    // Reload the catalog when the engine changes, not on every keystroke.
  }, [active, engine, provider, server?.google_key_set, server?.openai_key_set])

  // After an engine change the server clears the model. Offer the first listed one so the
  // operator sees a real choice instead of an empty menu.
  useEffect(() => {
    if (!live || !draft || draft.model.trim() || realtimeModels.length === 0) return
    setDraft((current) =>
      current && !current.model.trim() ? { ...current, model: realtimeModels[0] } : current,
    )
  }, [live, draft, realtimeModels])

  const update = useCallback((patch: Partial<CoordinatorDraft>) => {
    setDraft((current) => (current ? { ...current, ...patch } : current))
    setNotice('')
  }, [])

  const setEngine = useCallback((next: CoordinatorEngine) => {
    setDraft((current) => {
      if (!current || current.engine === next) return current
      // The server clears model and voice on an engine change. Mirror it so the draft is honest.
      return {
        ...current,
        engine: next,
        provider: next === 'standard_llm' ? '' : (ENGINE_OPTIONS.find((o) => o.id === next)?.provider ?? ''),
        model: '',
        voice: '',
        use_system_llm: next === 'standard_llm',
      }
    })
    setKeyDraft('')
    setNotice('')
  }, [])

  const connectionId = useMemo(
    () => (KEYED_PROVIDERS.has(provider) ? provider : null),
    [provider],
  )

  const keyState: KeyState = useMemo(() => {
    if (!server || !draft) return 'missing'
    if (draft.engine === 'standard_llm' && draft.use_system_llm) return 'not_needed'
    if (draft.engine === 'standard_llm' && !connectionId) return 'not_needed'
    if (provider === 'google') return server.google_key_set ? 'set' : 'missing'
    if (provider === 'openai') return server.openai_key_set ? 'set' : 'missing'
    return server.provider_key_set && draft.provider === saved?.provider ? 'set' : 'missing'
  }, [server, draft, saved, provider, connectionId])

  const dirty = draft != null && saved != null && (!sameSettings(draft, saved) || keyDraft.trim() !== '')

  const blocker = useMemo((): string | null => {
    if (!draft) return 'Settings are still loading.'
    if (keyState === 'missing' && !keyDraft.trim()) {
      return `Paste a ${keyLabelFor(provider)}, or add it under Connections.`
    }
    if (live && !draft.model.trim()) return 'Pick a model, then save.'
    if (draft.engine === 'standard_llm' && !draft.use_system_llm) {
      if (!draft.provider.trim() || !draft.model.trim()) return 'Pick a provider and model, or use the System LLM.'
    }
    if (draft.tts_source === 'local_openai' && !draft.tts_local_url.trim()) {
      return 'Enter the local speech server URL.'
    }
    return null
  }, [draft, keyState, keyDraft, live, provider])

  const save = useCallback(
    async (overrides?: Partial<CoordinatorDraft>): Promise<boolean> => {
      const current = draftRef.current
      if (!current) return false
      const next: CoordinatorDraft = { ...current, ...overrides }
      setBusy(true)
      setError('')
      setNotice('')
      try {
        const secret = keyDraft.trim()
        const connection = KEYED_PROVIDERS.has(engineProvider(next.engine, next.provider))
          ? engineProvider(next.engine, next.provider)
          : null
        if (secret && connection) {
          await api('/api/connections', {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ id: connection, secret }),
          })
          setKeyDraft('')
        }
        const standardSystem = next.engine === 'standard_llm' && next.use_system_llm
        const patch: CoordinatorSettingsPatch = {
          enabled: next.enabled,
          engine: next.engine,
          provider: standardSystem ? '' : engineProvider(next.engine, next.provider),
          model: standardSystem ? '' : next.model,
          voice: next.voice,
          tts_source: next.tts_source,
          tts_model: next.tts_model,
          tts_local_url: next.tts_local_url,
          brief_all_long_runs: next.brief_all_long_runs,
        }
        await saveCoordinatorSettings(patch)
        await reload()
        setNotice(next.enabled ? 'Saved. The Coordinator is on.' : 'Saved. The Coordinator is off.')
        return true
      } catch (err) {
        // A failed write keeps the draft, including the model choice.
        setError(err instanceof Error ? err.message : String(err))
        // The key may have landed before the settings write failed.
        void fetchCoordinatorSettings()
          .then((data) => setServer(data))
          .catch(() => undefined)
        return false
      } finally {
        setBusy(false)
      }
    },
    [api, keyDraft, reload],
  )

  return {
    loading,
    busy,
    error,
    notice,
    server,
    draft,
    dirty,
    keyDraft,
    setKeyDraft,
    keyLabel: keyLabelFor(provider),
    keyState,
    connectionId,
    realtimeModels,
    loadingModels,
    refreshModels,
    update,
    setEngine,
    blocker,
    save,
    reload,
  }
}
