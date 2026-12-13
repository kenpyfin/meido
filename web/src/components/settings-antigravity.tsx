import { useCallback, useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { ConfirmDialog } from './confirm-dialog'
import { LedgerSection, LedgerStatusRow, ServiceNote } from './ledger-chrome'
import { SettingsPanelSkeleton } from './skeleton'
import type { AntigravityEngineConfigResponse } from '../types'

type Api = <T>(path: string, init?: RequestInit) => Promise<T>

type Props = {
  api: Api
  onError: (message: string) => void
  activePersonaId?: number | null
  onSaved?: () => void
}

type ModelRow = { id: string; display_name?: string }

export function SettingsAntigravityPanel({
  api,
  onError,
  activePersonaId = null,
  onSaved,
}: Props) {
  const [config, setConfig] = useState<AntigravityEngineConfigResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [connecting, setConnecting] = useState(false)
  const [finishing, setFinishing] = useState(false)
  const [disconnecting, setDisconnecting] = useState(false)
  const [saveNotice, setSaveNotice] = useState<string | null>(null)
  const [authUrl, setAuthUrl] = useState<string | null>(null)
  const [oauthState, setOauthState] = useState<string | null>(null)
  const [codeDraft, setCodeDraft] = useState('')
  const [model, setModel] = useState('')
  const [models, setModels] = useState<ModelRow[]>([])
  const [confirmDisconnect, setConfirmDisconnect] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setSaveNotice(null)
    try {
      const path =
        activePersonaId != null
          ? `/api/antigravity-engine?persona_id=${activePersonaId}`
          : '/api/antigravity-engine'
      const data = await api<AntigravityEngineConfigResponse>(path)
      setConfig(data)
      setModel(data.model?.trim() || data.default_model?.trim() || '')
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e))
      setConfig(null)
    } finally {
      setLoading(false)
    }
  }, [activePersonaId, api, onError])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    let cancelled = false
    void api<{ models?: ModelRow[] }>('/api/antigravity-engine/models')
      .then((res) => {
        if (!cancelled) setModels(res.models ?? [])
      })
      .catch(() => {
        if (!cancelled) setModels([])
      })
    return () => {
      cancelled = true
    }
  }, [api])

  const oauthConnected = config?.oauth_connected === true
  const engineReady = config?.engine_ready === true
  const statusLabel = engineReady ? 'Ready' : oauthConnected ? 'Needs model' : 'Needs sign-in'
  const statusDetail = engineReady
    ? 'Antigravity is signed in and ready for the next turn.'
    : oauthConnected
      ? 'Signed in. Choose a model and save before the next turn.'
      : 'Sign in with Google to use Antigravity quota.'

  async function startSignIn() {
    setConnecting(true)
    setSaveNotice(null)
    try {
      const res = await api<{
        auth_url?: string
        state?: string
        message?: string
      }>('/api/antigravity-engine/oauth/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ redirect_uri: 'http://127.0.0.1:8765/oauth-callback' }),
      })
      setAuthUrl(res.auth_url ?? null)
      setOauthState(res.state ?? null)
      setSaveNotice(res.message ?? 'Open the Google sign-in link, then paste the code below.')
      if (res.auth_url) {
        window.open(res.auth_url, '_blank', 'noopener,noreferrer')
      }
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e))
    } finally {
      setConnecting(false)
    }
  }

  async function finishSignIn() {
    if (!oauthState || !codeDraft.trim()) {
      onError('Paste the authorization code (or full redirect URL) first.')
      return
    }
    setFinishing(true)
    setSaveNotice(null)
    try {
      const res = await api<{ message?: string }>('/api/antigravity-engine/oauth/callback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: codeDraft.trim(), state: oauthState }),
      })
      setCodeDraft('')
      setAuthUrl(null)
      setOauthState(null)
      setSaveNotice(res.message ?? 'Signed in.')
      await load()
      onSaved?.()
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e))
    } finally {
      setFinishing(false)
    }
  }

  async function disconnect() {
    setDisconnecting(true)
    setSaveNotice(null)
    try {
      const res = await api<{ message?: string }>('/api/antigravity-engine/disconnect', {
        method: 'POST',
      })
      setConfirmDisconnect(false)
      setSaveNotice(res.message ?? 'Disconnected.')
      await load()
      onSaved?.()
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e))
    } finally {
      setDisconnecting(false)
    }
  }

  async function saveModel() {
    const next = model.trim()
    if (!next) {
      onError('Choose an Antigravity model before saving.')
      return
    }
    setSaving(true)
    setSaveNotice(null)
    try {
      const body =
        activePersonaId != null
          ? { persona_id: activePersonaId, model: next }
          : { default_model: next }
      const res = await api<{ message?: string }>('/api/antigravity-engine', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      setSaveNotice(res.message ?? 'Saved.')
      await load()
      onSaved?.()
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e))
    } finally {
      setSaving(false)
    }
  }

  if (loading) return <SettingsPanelSkeleton />

  return (
    <div className="flex flex-col gap-3">
      <LedgerSection title="Antigravity" owed={!engineReady} scope="live" className="flex flex-col gap-2">
        <div className="mc-ledger-rows">
          <LedgerStatusRow label="Status" state={statusLabel} detail={statusDetail} />
          <LedgerStatusRow
            label="Account"
            state={oauthConnected ? 'Ready' : 'Missing'}
            detail={
              oauthConnected
                ? `${config?.account_email ?? '(set)'}${config?.tier ? ` · ${config.tier}` : ''}`
                : 'Not signed in'
            }
          />
          {config?.project_id ? (
            <LedgerStatusRow label="Project" state="Ready" detail={config.project_id} />
          ) : null}
        </div>
        <ServiceNote summary="Antigravity uses Google OAuth and Cloud Code Assist quota. Tokens stay on this machine and are never shown here.">
          Sign in once per host. The model below is saved for this persona. Disconnect removes the local OAuth tokens.
        </ServiceNote>
        <div className="flex flex-wrap gap-2">
          {!oauthConnected ? (
            <Button onClick={() => void startSignIn()} disabled={connecting}>
              {connecting ? 'Starting…' : 'Sign in with Google'}
            </Button>
          ) : (
            <Button variant="destructive" onClick={() => setConfirmDisconnect(true)} disabled={disconnecting}>
              Disconnect Antigravity
            </Button>
          )}
        </div>
        {authUrl ? (
          <div className="flex flex-col gap-2 rounded-md border border-[color:var(--mc-border-soft)] p-3">
            <p className="text-xs text-muted-foreground">
              If the browser did not open, use this link, then paste the code or full redirect URL below.
            </p>
            <a
              className="break-all text-xs text-[color:var(--mc-accent-primary)] underline"
              href={authUrl}
              target="_blank"
              rel="noreferrer"
            >
              Open Google sign-in
            </a>
            <Input
              type="password"
              autoComplete="off"
              placeholder="Paste authorization code or redirect URL"
              value={codeDraft}
              onChange={(e) => setCodeDraft(e.target.value)}
              aria-label="Antigravity authorization code"
            />
            <Button onClick={() => void finishSignIn()} disabled={finishing || !codeDraft.trim()}>
              {finishing ? 'Finishing…' : 'Finish sign-in'}
            </Button>
          </div>
        ) : null}
      </LedgerSection>

      <LedgerSection title="Model" owed={!model.trim()} scope="live" className="flex flex-col gap-2">
        <label className="text-xs text-muted-foreground" htmlFor="antigravity-model">
          Antigravity model
        </label>
        <select
          id="antigravity-model"
          className="mc-input h-9 rounded-md border border-[color:var(--mc-border-soft)] bg-transparent px-2 text-sm"
          value={model}
          onChange={(e) => setModel(e.target.value)}
        >
          <option value="">Choose a model</option>
          {models.map((m) => (
            <option key={m.id} value={m.id}>
              {m.display_name || m.id}
            </option>
          ))}
          {model && !models.some((m) => m.id === model) ? (
            <option value={model}>{model}</option>
          ) : null}
        </select>
        <Button onClick={() => void saveModel()} disabled={saving || !model.trim()}>
          {saving ? 'Saving…' : 'Save Antigravity model'}
        </Button>
        {saveNotice ? (
          <span className="text-xs text-muted-foreground" role="status">
            {saveNotice}
          </span>
        ) : null}
      </LedgerSection>

      <ConfirmDialog
        open={confirmDisconnect}
        onOpenChange={setConfirmDisconnect}
        title="Disconnect Antigravity?"
        description="This removes the local OAuth tokens. Antigravity turns will stop until you sign in again."
        confirmLabel="Disconnect"
        busyLabel="Disconnecting…"
        destructive
        loading={disconnecting}
        onConfirm={() => void disconnect()}
      />
    </div>
  )
}
