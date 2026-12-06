import type { EngineId } from './agent-engine'
import { asEngineId } from './agent-engine'

export type TurnStyleId = 'default' | 'plan' | 'rewrite' | 'concise' | 'thorough'

export type TurnModelOverride = {
  provider?: string | null
  model?: string | null
  base_url?: string | null
  model_params?: Array<{ id: string; value: string }> | null
}

export type ComposerTurnOptions = {
  modelOverride: TurnModelOverride | null
  style: TurnStyleId
}

export const TURN_STYLE_OPTIONS: { id: TurnStyleId; label: string; title: string }[] = [
  { id: 'default', label: 'Default', title: 'Persona default tone' },
  { id: 'plan', label: 'Plan', title: 'Structured plan before acting' },
  { id: 'rewrite', label: 'Rewrite', title: 'Polish the user text' },
  { id: 'concise', label: 'Concise', title: 'Short and direct' },
  { id: 'thorough', label: 'Thorough', title: 'Step-by-step detail' },
]

const STORAGE_PREFIX = 'meido.composerTurnOptions.v1'

export function parseTurnStyle(raw: unknown): TurnStyleId {
  switch (raw) {
    case 'plan':
    case 'rewrite':
    case 'concise':
    case 'thorough':
      return raw
    default:
      return 'default'
  }
}

export function emptyTurnOptions(): ComposerTurnOptions {
  return { modelOverride: null, style: 'default' }
}

export function turnOptionsStorageKey(personaId: number | null | undefined): string | null {
  if (personaId == null || personaId <= 0) return null
  return `${STORAGE_PREFIX}:${personaId}`
}

export function readStoredTurnOptions(personaId: number | null | undefined): ComposerTurnOptions {
  const key = turnOptionsStorageKey(personaId)
  if (!key || typeof window === 'undefined') return emptyTurnOptions()
  try {
    const raw = window.localStorage.getItem(key)
    if (!raw) return emptyTurnOptions()
    const parsed = JSON.parse(raw) as {
      modelOverride?: TurnModelOverride | null
      style?: unknown
    }
    const modelOverride =
      parsed.modelOverride && typeof parsed.modelOverride === 'object'
        ? normalizeModelOverride(parsed.modelOverride)
        : null
    return {
      modelOverride,
      style: parseTurnStyle(parsed.style),
    }
  } catch {
    return emptyTurnOptions()
  }
}

export function writeStoredTurnOptions(
  personaId: number | null | undefined,
  options: ComposerTurnOptions,
): void {
  const key = turnOptionsStorageKey(personaId)
  if (!key || typeof window === 'undefined') return
  try {
    if (!options.modelOverride && options.style === 'default') {
      window.localStorage.removeItem(key)
      return
    }
    window.localStorage.setItem(
      key,
      JSON.stringify({
        modelOverride: options.modelOverride,
        style: options.style,
      }),
    )
  } catch {
    // Ignore quota / private-mode failures.
  }
}

export function normalizeModelOverride(ov: TurnModelOverride): TurnModelOverride | null {
  const provider = ov.provider?.trim() || null
  const model = ov.model?.trim() || null
  const base_url = ov.base_url?.trim() || null
  const model_params = Array.isArray(ov.model_params)
    ? ov.model_params.filter((p) => p && p.id?.trim() && p.value != null)
    : null
  if (!provider && !model && !base_url && (!model_params || model_params.length === 0)) {
    return null
  }
  return { provider, model, base_url, model_params }
}

export function modelOverrideLabel(ov: TurnModelOverride | null, _engine?: EngineId): string {
  if (!ov?.model?.trim()) return 'Persona default'
  return ov.model.trim()
}

export function styleLabel(style: TurnStyleId): string {
  return TURN_STYLE_OPTIONS.find((o) => o.id === style)?.label ?? 'Default'
}

export function effectiveEngineForPersona(
  persona: { agent_engine_override?: string | null; agent_engine_effective?: string } | null,
): EngineId {
  // Prefer the server-resolved effective engine; override alone can be stale or empty.
  return asEngineId(
    persona?.agent_engine_effective ?? persona?.agent_engine_override ?? 'classic',
  )
}
