import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { LlmModelFields } from '../llm-model-fields'
import { ModelSelect } from '../model-select'
import { ENGINE_OPTIONS, type CoordinatorSettingsController } from './use-coordinator-settings'
import type { CoordinatorEngine } from '@/lib/coordinator-voice/types'

type Api = <T>(path: string, init?: RequestInit) => Promise<T>

/**
 * Engine, key, and model. The onboarding step and Settings → Coordinator both render this,
 * so a key that is `(set)` reads the same in both places.
 */
export function CoordinatorModelFields({
  api,
  controller,
}: {
  api: Api
  controller: CoordinatorSettingsController
}) {
  const { draft, server, busy } = controller
  if (!draft) return null
  const live = draft.engine !== 'standard_llm'
  const showKey = controller.keyState !== 'not_needed'
  const keyStored = controller.keyState === 'set'

  return (
    <div className="grid gap-3">
      <label className="grid gap-1 text-xs">
        <span className="text-muted-foreground">Engine</span>
        <Select
          value={draft.engine}
          disabled={busy}
          onValueChange={(value) => controller.setEngine(value as CoordinatorEngine)}
        >
          <SelectTrigger aria-label="Coordinator engine" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {ENGINE_OPTIONS.map((option) => (
              <SelectItem key={option.id} value={option.id}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <span className="text-muted-foreground">
          {live
            ? 'Live voice. Speak or type, and hear the answer at once.'
            : 'Works with any Meido model. Your speech is transcribed, answered, then spoken back.'}
        </span>
      </label>

      {draft.engine === 'standard_llm' ? (
        <div className="grid gap-2">
          <div className="flex items-center justify-between gap-3">
            <div className="flex min-w-0 flex-col gap-0.5">
              <span className="text-sm font-medium">Use the System LLM</span>
              <span className="text-xs text-muted-foreground">
                {server?.system_llm.configured
                  ? `Follows Settings → System LLM (${server.system_llm.label}).`
                  : 'The System LLM is not set. Pick a model below instead.'}
              </span>
            </div>
            <Switch
              aria-label="Use the System LLM"
              checked={draft.use_system_llm}
              disabled={busy}
              onCheckedChange={(checked) => controller.update({ use_system_llm: checked })}
            />
          </div>
          {!draft.use_system_llm ? (
            <LlmModelFields
              api={api}
              provider={draft.provider}
              model={draft.model}
              onProvider={(id) => controller.update({ provider: id, model: '' })}
              onModel={(id) => controller.update({ model: id })}
              disabled={busy}
              fillProviderWhenMissing
            />
          ) : null}
        </div>
      ) : null}

      {showKey ? (
        <label className="grid gap-1 text-xs">
          <span className="flex items-center justify-between gap-2 text-muted-foreground">
            <span>
              {controller.keyLabel} {keyStored ? '(set)' : null}
            </span>
            <span role="status">{keyStored ? 'Ready' : 'Missing'}</span>
          </span>
          <Input
            type="password"
            autoComplete="off"
            value={controller.keyDraft}
            disabled={busy}
            placeholder="Leave blank to keep the saved value"
            onChange={(event) => controller.setKeyDraft(event.target.value)}
          />
          <span className="text-muted-foreground">
            Stored with your other provider keys under Settings → Connections. The browser never sees it again.
          </span>
        </label>
      ) : null}

      {live ? (
        <div className="grid gap-1 text-xs">
          <span className="text-muted-foreground">Model</span>
          <div className="flex flex-wrap items-start gap-2">
            <ModelSelect
              value={draft.model}
              options={controller.realtimeModels.map((id) => ({ id }))}
              ariaLabel="Coordinator model"
              disabled={busy || controller.loadingModels}
              onChange={(id) => controller.update({ model: id })}
              emptyHint={
                controller.keyState === 'missing'
                  ? 'Save the key above, then refresh models.'
                  : 'Refresh models, then pick one.'
              }
            />
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy || controller.loadingModels}
              onClick={() => void controller.refreshModels()}
            >
              {controller.loadingModels ? 'Refreshing…' : 'Refresh models'}
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  )
}
