import { useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../api/client'
import { asEngineId, engineLabel, type EngineId } from '../lib/agent-engine'
import {
  TURN_STYLE_OPTIONS,
  modelOverrideLabel,
  normalizeModelOverride,
  styleLabel,
  type ComposerTurnOptions,
  type TurnStyleId,
} from '../lib/turn-options'
import type {
  CursorModelCatalogEntry,
  LlmConfigResponse,
  LlmLiveCatalogResponse,
  PersonaAgentEngineInfo,
} from '../types'
import { Button } from './ui/button'
import { listedModelIds } from './model-select'

type Props = {
  personaId: number | null
  /** Hint from the parent; the control re-resolves the live engine from the persona bulletin. */
  engine: EngineId
  options: ComposerTurnOptions
  onChange: (next: ComposerTurnOptions) => void
  disabled?: boolean
}

type ModelChoice = { id: string; label: string }

async function resolvePersonaEngine(personaId: number, fallback: EngineId): Promise<EngineId> {
  try {
    const bulletin = await api<{
      agent_engine?: PersonaAgentEngineInfo | null
      agent_engine_override?: string | null
      agent_engine_effective?: string
    }>(`/api/personas/${personaId}/bulletin`)
    // Prefer nested agent_engine.effective (resolved server-side), then top-level fields.
    const raw =
      (typeof bulletin.agent_engine?.effective === 'string' &&
      bulletin.agent_engine.effective.trim()
        ? bulletin.agent_engine.effective
        : null) ??
      (typeof bulletin.agent_engine_effective === 'string' &&
      bulletin.agent_engine_effective.trim()
        ? bulletin.agent_engine_effective
        : null) ??
      (typeof bulletin.agent_engine_override === 'string' &&
      bulletin.agent_engine_override.trim()
        ? bulletin.agent_engine_override
        : null) ??
      fallback
    return asEngineId(raw)
  } catch {
    return fallback
  }
}

export function ComposerTurnControls({
  personaId,
  engine: engineHint,
  options,
  onChange,
  disabled = false,
}: Props) {
  const [openPanel, setOpenPanel] = useState<'model' | 'style' | null>(null)
  const [resolvedEngine, setResolvedEngine] = useState<EngineId>(engineHint)
  const [modelChoices, setModelChoices] = useState<ModelChoice[]>([])
  const [personaDefaultLabel, setPersonaDefaultLabel] = useState('Persona default')
  const [notice, setNotice] = useState<string | null>(null)
  const [loadingModels, setLoadingModels] = useState(false)
  const onChangeRef = useRef(onChange)
  onChangeRef.current = onChange
  const optionsRef = useRef(options)
  optionsRef.current = options

  useEffect(() => {
    if (personaId == null || personaId <= 0) {
      setPersonaDefaultLabel('Persona default')
      setModelChoices([])
      setResolvedEngine(engineHint)
      setLoadingModels(false)
      setNotice(null)
      return
    }
    let cancelled = false
    setNotice(null)
    setLoadingModels(true)
    setModelChoices([])

    async function load() {
      try {
        const engine = await resolvePersonaEngine(personaId, engineHint)
        if (cancelled) return
        setResolvedEngine(engine)

        let choices: ModelChoice[] = []
        let defaultLabel = 'Persona default'

        if (engine === 'cursor') {
          const [cfg, modelsRes] = await Promise.all([
            api<{ sdk_model?: string }>(`/api/cursor-engine?persona_id=${personaId}`),
            api<{ models?: Array<CursorModelCatalogEntry | string | { id: string }> }>(
              '/api/cursor-engine/models',
            ).catch(() => ({ models: [] as CursorModelCatalogEntry[] })),
          ])
          if (cancelled) return
          const label = cfg.sdk_model?.trim()
          defaultLabel = label ? `Persona · ${label}` : 'Persona default'
          for (const row of modelsRes.models ?? []) {
            if (typeof row === 'string') {
              choices.push({ id: row, label: row })
            } else if (row && typeof row === 'object' && 'id' in row && typeof row.id === 'string') {
              const entry = row as CursorModelCatalogEntry
              choices.push({ id: entry.id, label: entry.display_name || entry.id })
            }
          }
        } else if (engine === 'gemini_adk') {
          const [topo, modelsRes] = await Promise.all([
            api<{ profile?: { default_model?: string } | null }>(
              `/api/gemini-adk/topology?persona_id=${personaId}`,
            ),
            api<LlmLiveCatalogResponse>('/api/llm/models?provider=google').catch(
              () => ({ models: [] }) as LlmLiveCatalogResponse,
            ),
          ])
          if (cancelled) return
          const label = topo.profile?.default_model?.trim()
          defaultLabel = label ? `Persona · ${label}` : 'Persona default'
          choices = listedModelIds(modelsRes.models).map((id) => ({ id, label: id }))
        } else if (engine === 'antigravity') {
          const [cfg, modelsRes] = await Promise.all([
            api<{ model?: string }>(`/api/antigravity-engine?persona_id=${personaId}`),
            api<{ models?: Array<{ id: string; display_name?: string }> }>(
              '/api/antigravity-engine/models',
            ).catch(() => ({ models: [] as Array<{ id: string; display_name?: string }> })),
          ])
          if (cancelled) return
          const label = cfg.model?.trim()
          defaultLabel = label ? `Persona · ${label}` : 'Persona default'
          choices = (modelsRes.models ?? []).map((m) => ({
            id: m.id,
            label: m.display_name || m.id,
          }))
        } else {
          // Single turn / Cost routing: models for the persona's current provider only.
          const llm = await api<LlmConfigResponse>(`/api/llm?persona_id=${personaId}`)
          if (cancelled) return
          const provider = llm.provider?.id?.trim() || ''
          const model = llm.model?.trim() || ''
          defaultLabel = model ? `Persona · ${model}` : 'Persona default'
          if (!provider) {
            setPersonaDefaultLabel(defaultLabel)
            setModelChoices([])
            setNotice('Set this persona’s provider and model on the Persona page first.')
            return
          }
          const qs = new URLSearchParams({ provider })
          if (llm.base_url?.trim()) qs.set('base_url', llm.base_url.trim())
          const live = await api<LlmLiveCatalogResponse>(`/api/llm/models?${qs.toString()}`).catch(
            () => null,
          )
          if (cancelled) return
          const ids = listedModelIds(live?.models)
          const fallback = listedModelIds(
            llm.providers?.find((p) => p.id === provider)?.models ?? llm.catalog,
          )
          const list = ids.length > 0 ? ids : fallback
          choices = list.map((id) => ({ id, label: id }))
        }

        if (cancelled) return
        setPersonaDefaultLabel(defaultLabel)
        setModelChoices(choices)

        // Drop a sticky override that belongs to another engine/catalog.
        const selected = optionsRef.current.modelOverride?.model?.trim() || null
        if (selected && choices.length > 0 && !choices.some((c) => c.id === selected)) {
          onChangeRef.current({
            ...optionsRef.current,
            modelOverride: null,
          })
        }
      } catch (e) {
        if (!cancelled) setNotice(e instanceof Error ? e.message : String(e))
      } finally {
        if (!cancelled) setLoadingModels(false)
      }
    }

    void load()
    return () => {
      cancelled = true
    }
  }, [engineHint, personaId])

  const modelSummary = useMemo(
    () => modelOverrideLabel(options.modelOverride, resolvedEngine),
    [options.modelOverride, resolvedEngine],
  )

  const selectedModel = options.modelOverride?.model?.trim() || null

  function applyStyle(style: TurnStyleId) {
    onChange({ ...options, style })
    setOpenPanel(null)
  }

  function selectModel(modelId: string | null) {
    if (!modelId) {
      onChange({ ...options, modelOverride: null })
      setOpenPanel(null)
      return
    }
    onChange({
      ...options,
      modelOverride: normalizeModelOverride({ model: modelId }),
    })
    setOpenPanel(null)
  }

  return (
    <div className="mc-composer-turn-bar" role="group" aria-label="Turn model and style">
      <div className="mc-composer-turn-row">
        <Button
          type="button"
          variant={options.modelOverride ? 'secondary' : 'ghost'}
          size="sm"
          className="mc-composer-turn-pill"
          disabled={disabled || personaId == null}
          onClick={() => setOpenPanel((prev) => (prev === 'model' ? null : 'model'))}
          title={`${engineLabel(resolvedEngine)} model for this turn (does not change Persona settings)`}
        >
          Model · {modelSummary}
        </Button>
        <Button
          type="button"
          variant={options.style !== 'default' ? 'secondary' : 'ghost'}
          size="sm"
          className="mc-composer-turn-pill"
          disabled={disabled}
          onClick={() => setOpenPanel((prev) => (prev === 'style' ? null : 'style'))}
          title="Style for this turn"
        >
          Style · {styleLabel(options.style)}
        </Button>
      </div>

      {openPanel === 'style' ? (
        <div className="mc-composer-turn-panel" role="listbox" aria-label="Turn style">
          {TURN_STYLE_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              className={
                options.style === opt.id
                  ? 'mc-composer-turn-choice mc-composer-turn-choice-active'
                  : 'mc-composer-turn-choice'
              }
              title={opt.title}
              onClick={() => applyStyle(opt.id)}
            >
              {opt.label}
            </button>
          ))}
        </div>
      ) : null}

      {openPanel === 'model' ? (
        <div className="mc-composer-turn-panel" role="listbox" aria-label="Turn model">
          <div className="mc-composer-turn-engine" aria-live="polite">
            {loadingModels ? 'Resolving engine…' : engineLabel(resolvedEngine)}
          </div>
          <button
            type="button"
            className={
              !selectedModel
                ? 'mc-composer-turn-choice mc-composer-turn-choice-active'
                : 'mc-composer-turn-choice'
            }
            onClick={() => selectModel(null)}
          >
            {personaDefaultLabel}
          </button>
          <div className="mc-composer-turn-list">
            {modelChoices.map((choice) => (
              <button
                key={choice.id}
                type="button"
                className={
                  selectedModel === choice.id
                    ? 'mc-composer-turn-choice mc-composer-turn-choice-active'
                    : 'mc-composer-turn-choice'
                }
                onClick={() => selectModel(choice.id)}
              >
                {choice.label}
              </button>
            ))}
          </div>
          {loadingModels ? (
            <p className="mc-composer-turn-hint" role="status">
              Loading models…
            </p>
          ) : null}
          {notice ? (
            <p className="mc-composer-turn-hint" role="status">
              {notice}
            </p>
          ) : null}
          {!loadingModels && !notice && modelChoices.length === 0 ? (
            <p className="mc-composer-turn-hint" role="status">
              No models listed for {engineLabel(resolvedEngine)} yet.
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
