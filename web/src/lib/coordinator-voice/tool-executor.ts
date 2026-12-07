/**
 * One tool runner for all three engines. Read tools call server endpoints that return at most
 * 1,200 characters. `dispatch_to_persona` uses the normal `/api/send_stream` path, so the
 * persona runs exactly as if the operator typed the task.
 */

import { api } from '../../api/client'
import type { CoordinatorChatAction } from './coordinator-api'
import { coordinatorUrl } from './coordinator-api'
import type { CoordinatorToolName, ToolExecutorDeps } from './types'

export type ToolOutcome = { ok: boolean; output: string }

/** Ignore a repeated identical dispatch inside this window (a model may call a tool twice). */
export const DISPATCH_DEDUPE_MS = 60_000

const recentDispatches = new Map<string, number>()

export function resetDispatchDedupe(): void {
  recentDispatches.clear()
}

/** OpenAI sends arguments as a JSON string. Gemini sends an object. */
export function parseToolArgs(raw: unknown): Record<string, unknown> {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) return raw as Record<string, unknown>
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed: unknown = JSON.parse(raw)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>
      }
    } catch {
      // fall through
    }
  }
  return {}
}

function asId(value: unknown): number | null {
  const n = typeof value === 'number' ? value : typeof value === 'string' ? Number(value.trim()) : NaN
  return Number.isInteger(n) && n > 0 ? n : null
}

function asText(value: unknown, max = 4000): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed ? trimmed.slice(0, max) : undefined
}

function failure(message: string): ToolOutcome {
  return { ok: false, output: message }
}

async function dispatchToPersona(
  args: Record<string, unknown>,
  deps: ToolExecutorDeps,
): Promise<ToolOutcome> {
  const personaId = asId(args.persona_id)
  const task = asText(args.task_prompt)
  if (personaId == null) return failure('persona_id is required.')
  if (!task) return failure('task_prompt is required.')
  const sessionId = asText(args.session_id, 80) ?? null
  const name = deps.personaName?.(personaId) ?? `persona ${personaId}`

  const key = `${personaId}|${sessionId ?? ''}|${task}`
  const now = Date.now()
  for (const [k, at] of recentDispatches) {
    if (now - at > DISPATCH_DEDUPE_MS) recentDispatches.delete(k)
  }
  if (recentDispatches.has(key)) {
    return { ok: true, output: `That task is already running with ${name}. A briefing follows.` }
  }
  recentDispatches.set(key, now)

  try {
    const res = await api<{ ok?: boolean; run_id?: string }>('/api/send_stream', {
      method: 'POST',
      body: JSON.stringify({
        chat_id: deps.getChatId() ?? undefined,
        persona_id: personaId,
        session_id: sessionId ?? undefined,
        message: task,
        sender_name: 'Coordinator',
        coordinator_dispatched: true,
      }),
    })
    if (!res.run_id) {
      recentDispatches.delete(key)
      return failure(`The task did not start for ${name}.`)
    }
    deps.onDispatchedRun({ runId: res.run_id, personaId, personaName: name, taskPrompt: task })
    return { ok: true, output: `Sent to ${name}. A briefing follows when it finishes. Do not wait.` }
  } catch (err) {
    recentDispatches.delete(key)
    return failure(err instanceof Error ? err.message : 'The task could not be sent.')
  }
}

async function readEndpoint(
  call: () => Promise<{ ok?: boolean; content?: string }>,
): Promise<ToolOutcome> {
  try {
    const res = await call()
    return { ok: res.ok !== false, output: res.content ?? '' }
  } catch (err) {
    return failure(err instanceof Error ? err.message : 'That lookup failed.')
  }
}

export async function executeCoordinatorTool(
  name: string,
  rawArgs: unknown,
  deps: ToolExecutorDeps,
): Promise<ToolOutcome> {
  const args = parseToolArgs(rawArgs)
  const chatId = deps.getChatId()
  switch (name as CoordinatorToolName) {
    case 'dispatch_to_persona':
      return dispatchToPersona(args, deps)
    case 'open_persona_in_ui': {
      const personaId = asId(args.persona_id)
      if (personaId == null) return failure('persona_id is required.')
      deps.onSwitchPersona(personaId, asText(args.session_id, 80) ?? null)
      const label = deps.personaName?.(personaId) ?? `persona ${personaId}`
      return { ok: true, output: `Opened ${label}.` }
    }
    case 'search_persona_knowledge': {
      const query = asText(args.query, 300)
      if (!query) return failure('query is required.')
      return readEndpoint(() =>
        api('/api/coordinator/search-knowledge', {
          method: 'POST',
          body: JSON.stringify({
            chat_id: chatId ?? undefined,
            query,
            persona_id: asId(args.persona_id) ?? undefined,
            scope: asText(args.scope, 20),
            from_date: asText(args.from_date, 10),
            to_date: asText(args.to_date, 10),
          }),
        }),
      )
    }
    case 'read_persona_content': {
      const personaId = asId(args.persona_id)
      const target = asText(args.target, 40)
      if (personaId == null) return failure('persona_id is required.')
      if (!target) return failure('target is required.')
      const limit = asId(args.limit)
      return readEndpoint(() =>
        api(
          coordinatorUrl(`/api/coordinator/persona-context/${personaId}`, chatId, {
            target,
            question: asText(args.question, 400),
            session_id: asText(args.session_id, 80),
            limit: limit ?? undefined,
            mode: 'voice',
          }),
        ),
      )
    }
    case 'list_household_status':
      return readEndpoint(() =>
        api(coordinatorUrl('/api/coordinator/household-status', chatId, { mode: 'voice' })),
      )
    default:
      return failure(`${name} is not a Coordinator tool.`)
  }
}

/** Run the `dispatch` and `open_persona` directives that `/api/coordinator/chat` returns. */
export async function applyChatActions(
  actions: CoordinatorChatAction[],
  deps: ToolExecutorDeps,
): Promise<ToolOutcome[]> {
  const outcomes: ToolOutcome[] = []
  for (const action of actions) {
    if (action.type === 'dispatch') {
      outcomes.push(
        await dispatchToPersona(
          {
            persona_id: action.persona_id,
            task_prompt: action.task_prompt,
            session_id: action.session_id ?? undefined,
          },
          {
            ...deps,
            personaName: (id) =>
              id === action.persona_id ? action.persona_name : (deps.personaName?.(id) ?? null),
          },
        ),
      )
    } else if (action.type === 'open_persona') {
      deps.onSwitchPersona(action.persona_id, action.session_id ?? null)
      outcomes.push({ ok: true, output: `Opened ${action.persona_name}.` })
    }
  }
  return outcomes
}
