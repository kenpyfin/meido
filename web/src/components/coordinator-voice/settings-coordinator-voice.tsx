import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { PcmStreamPlayer, speakCoordinatorText, type SpeechHandle } from '@/lib/coordinator-voice/pcm-player'
import { LedgerJump, LedgerSection, LedgerStatusRow, ServiceNote } from '../ledger-chrome'
import { SettingsPanelSkeleton } from '../skeleton'
import { CoordinatorModelFields } from './coordinator-model-fields'
import {
  TTS_SOURCE_OPTIONS,
  useCoordinatorSettings,
  type CoordinatorDraft,
  type CoordinatorSettingsController,
} from './use-coordinator-settings'

type Api = <T>(path: string, init?: RequestInit) => Promise<T>

type Props = {
  api: Api
  onError: (message: string) => void
  /** Jump to another Settings page. */
  onOpenPage?: (page: 'connections' | 'system-llm') => void
  /** Called after a save so the header can show or hide the Coordinator button. */
  onSaved?: () => void
}

const DEFAULT_VOICE = '__default_voice__'
const PREVIEW_TEXT = 'Hello. This is how your Coordinator will read a briefing.'

type VoiceFamily = 'gemini' | 'openai' | 'none'

/** Which vendor's voice names apply to what the operator will hear. */
function voiceFamily(draft: CoordinatorDraft): VoiceFamily {
  if (draft.engine === 'gemini_live') return 'gemini'
  if (draft.engine === 'openai_realtime') return 'openai'
  switch (draft.tts_source) {
    case 'gemini':
      return 'gemini'
    case 'openai':
    case 'local_openai':
      return 'openai'
    case 'browser':
      return 'none'
    default: {
      const provider = draft.provider.trim().toLowerCase()
      if (provider === 'google' || provider === 'gemini') return 'gemini'
      if (provider === 'openai') return 'openai'
      return 'none'
    }
  }
}

function VoiceSelect({ controller }: { controller: CoordinatorSettingsController }) {
  const { draft, server, busy } = controller
  if (!draft || !server) return null
  const family = voiceFamily(draft)
  if (family === 'none') {
    return (
      <p className="text-xs text-muted-foreground">
        This setup speaks with your browser voice. Pick a Gemini or OpenAI voice under Spoken briefings to choose another.
      </p>
    )
  }
  const voices = server.voices[family]
  const known = voices.includes(draft.voice)
  return (
    <label className="grid gap-1 text-xs">
      <span className="text-muted-foreground">Voice</span>
      <Select
        value={known ? draft.voice : DEFAULT_VOICE}
        disabled={busy}
        onValueChange={(value) => controller.update({ voice: value === DEFAULT_VOICE ? '' : value })}
      >
        <SelectTrigger aria-label="Coordinator voice" className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={DEFAULT_VOICE}>Default voice</SelectItem>
          {voices.map((voice) => (
            <SelectItem key={voice} value={voice}>
              {voice}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </label>
  )
}

export function SettingsCoordinatorVoicePanel({ api, onError, onOpenPage, onSaved }: Props) {
  const controller = useCoordinatorSettings(api)
  const { draft, server, busy } = controller
  const [previewing, setPreviewing] = useState(false)
  const [previewError, setPreviewError] = useState('')
  const playerRef = useRef<PcmStreamPlayer | null>(null)
  const speechRef = useRef<SpeechHandle | null>(null)

  useEffect(() => {
    if (controller.error) onError(controller.error)
  }, [controller.error, onError])

  useEffect(
    () => () => {
      speechRef.current?.cancel()
      speechRef.current = null
    },
    [],
  )

  if (controller.loading && !draft) return <SettingsPanelSkeleton />
  if (!draft || !server) {
    return (
      <LedgerSection title="Meido Coordinator" scope="live">
        <p className="text-sm text-muted-foreground">
          Coordinator settings did not load. Reload this page to try again.
        </p>
        <Button type="button" size="sm" variant="outline" className="mt-2" onClick={() => void controller.reload()}>
          Reload
        </Button>
      </LedgerSection>
    )
  }

  const savedReady = server.ready_error == null
  const enabledOnServer = server.settings.enabled
  const route = server.tts_route
  const canSave = controller.dirty && !busy && (!draft.enabled || controller.blocker == null)

  async function save() {
    const ok = await controller.save()
    if (ok) onSaved?.()
  }

  async function preview() {
    setPreviewError('')
    setPreviewing(true)
    try {
      speechRef.current?.cancel()
      const player = (playerRef.current ??= new PcmStreamPlayer())
      const handle = speakCoordinatorText({ chatId: null, text: PREVIEW_TEXT, player })
      speechRef.current = handle
      await handle.done
    } catch (err) {
      setPreviewError(err instanceof Error ? err.message : 'The preview could not play.')
    } finally {
      setPreviewing(false)
    }
  }

  return (
    <div className="grid gap-3">
      <LedgerSection title="Meido Coordinator" scope="live">
        <ServiceNote summary="A fast model that knows every persona. Speak or type, and it answers, sends work to the right persona, and briefs you when they finish.">
          Off by default. While it is off, no Coordinator button, request, or microphone runs. Persona chat is never routed through it.
        </ServiceNote>
        {enabledOnServer ? (
          <div className="mc-ledger-rows">
            <LedgerStatusRow
              label="Coordinator"
              state={savedReady ? 'Ready' : 'Missing'}
              detail={server.ready_error ?? `${route.source} · ${route.voice}`}
            />
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">The Coordinator is off.</p>
        )}
        <div className="mt-3 flex items-center justify-between gap-3">
          <div className="flex min-w-0 flex-col gap-0.5">
            <span className="text-sm font-medium">Enable Meido Coordinator</span>
            <span className="text-xs text-muted-foreground">
              Turn it on, choose a model below, then Save Coordinator. No restart needed.
            </span>
          </div>
          <Switch
            aria-label="Enable Meido Coordinator"
            checked={draft.enabled}
            disabled={busy}
            onCheckedChange={(checked) => controller.update({ enabled: checked })}
          />
        </div>
      </LedgerSection>

      <LedgerSection title="Coordinator model, key & voice" scope="live">
        <CoordinatorModelFields api={api} controller={controller} />
        <div className="mt-3">
          <VoiceSelect controller={controller} />
        </div>
        {controller.keyState === 'missing' ? (
          <p className="mt-2 text-xs text-muted-foreground">
            Keys for every provider live in one place.{' '}
            {onOpenPage ? <LedgerJump onClick={() => onOpenPage('connections')}>Open Connections</LedgerJump> : null}
          </p>
        ) : null}
      </LedgerSection>

      <LedgerSection title="Spoken briefings (TTS)" scope="live">
        <div className="grid gap-3">
          <label className="grid gap-1 text-xs">
            <span className="text-muted-foreground">Speak briefings with</span>
            <Select
              value={draft.tts_source}
              disabled={busy}
              onValueChange={(value) => controller.update({ tts_source: value as CoordinatorDraft['tts_source'] })}
            >
              <SelectTrigger aria-label="Briefing speech source" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {TTS_SOURCE_OPTIONS.map((option) => (
                  <SelectItem key={option.id} value={option.id}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </label>
          {draft.tts_source === 'local_openai' ? (
            <label className="grid gap-1 text-xs">
              <span className="text-muted-foreground">Local speech server URL</span>
              <Input
                type="url"
                autoComplete="off"
                value={draft.tts_local_url}
                disabled={busy}
                placeholder="http://127.0.0.1:8880/v1"
                onChange={(event) => controller.update({ tts_local_url: event.target.value })}
              />
            </label>
          ) : null}
          {draft.tts_source !== 'browser' ? (
            <label className="grid gap-1 text-xs">
              <span className="text-muted-foreground">Speech model (optional)</span>
              <Input
                autoComplete="off"
                value={draft.tts_model}
                disabled={busy}
                placeholder={route.model}
                onChange={(event) => controller.update({ tts_model: event.target.value })}
              />
            </label>
          ) : null}
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={previewing || controller.dirty || !enabledOnServer}
              onClick={() => void preview()}
            >
              {previewing ? 'Playing…' : 'Preview voice'}
            </Button>
            <span className="text-xs text-muted-foreground">
              {!enabledOnServer
                ? 'Save with the Coordinator on to preview.'
                : controller.dirty
                  ? 'Save Coordinator first. The preview uses the saved voice.'
                  : `Using ${route.source} · ${route.voice}.`}
            </span>
          </div>
          {previewError ? (
            <p role="alert" className="text-xs text-destructive">
              {previewError}
            </p>
          ) : null}
        </div>
      </LedgerSection>

      <LedgerSection title="Briefing summary & scope" scope="live">
        <div className="grid gap-3">
          <p className="text-xs text-muted-foreground">
            The briefing is written by the System LLM job “Coordinator chat &amp; briefing”
            {server.system_llm.configured ? ` (${server.system_llm.label}).` : ', which is not set yet.'}{' '}
            {onOpenPage ? <LedgerJump onClick={() => onOpenPage('system-llm')}>Open System LLM</LedgerJump> : null}
          </p>
          <div className="flex items-center justify-between gap-3">
            <div className="flex min-w-0 flex-col gap-0.5">
              <span className="text-sm font-medium">Brief long replies too</span>
              <span className="text-xs text-muted-foreground">
                Also brief a persona run you started yourself when the reply is long. Tasks the Coordinator sends are always briefed.
              </span>
            </div>
            <Switch
              aria-label="Brief long replies too"
              checked={draft.brief_all_long_runs}
              disabled={busy}
              onCheckedChange={(checked) => controller.update({ brief_all_long_runs: checked })}
            />
          </div>
        </div>
      </LedgerSection>

      {controller.error ? (
        <p role="alert" className="text-sm text-destructive">
          {controller.error}
        </p>
      ) : null}
      {draft.enabled && controller.blocker && controller.dirty ? (
        <p role="status" className="text-xs text-muted-foreground">
          {controller.blocker}
        </p>
      ) : null}
      {controller.notice ? (
        <p role="status" className="mc-notice-settled">
          {controller.notice}
        </p>
      ) : null}
      <div className="flex justify-end">
        <Button type="button" variant="default" disabled={!canSave} onClick={() => void save()}>
          {busy ? 'Saving…' : 'Save Coordinator'}
        </Button>
      </div>
    </div>
  )
}
