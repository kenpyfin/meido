import { useCallback, useEffect, useState } from 'react'
import { Switch } from '@/components/ui/switch'
import {
  fetchCoordinatorSettings,
  saveCoordinatorSettings,
} from '@/lib/coordinator-voice/coordinator-api'
import type { CoordinatorSettingsResponse } from '@/lib/coordinator-voice/types'
import { LedgerJump } from '../ledger-chrome'

/** Overview row. Applies live. Setup details (engine, key, model) are on Settings → Coordinator. */
export function CoordinatorRuntimeToggle({
  onError,
  onOpenCoordinator,
}: {
  onError: (message: string) => void
  onOpenCoordinator?: () => void
}) {
  const [data, setData] = useState<CoordinatorSettingsResponse | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    try {
      setData(await fetchCoordinatorSettings())
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err))
    }
  }, [onError])

  useEffect(() => {
    void load()
  }, [load])

  async function toggle(enabled: boolean) {
    setBusy(true)
    try {
      await saveCoordinatorSettings({ enabled })
    } catch (err) {
      // Turning on is refused until a key and model exist. Say why and keep the switch honest.
      onError(err instanceof Error ? err.message : String(err))
    } finally {
      await load()
      setBusy(false)
    }
  }

  const enabled = data?.settings.enabled ?? false
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex min-w-[200px] flex-1 flex-col gap-1">
        <span className="text-sm font-medium">Meido Coordinator</span>
        <span className="text-xs text-muted-foreground">
          Voice and text assistant that knows every persona, sends tasks to them, and briefs you when they finish.
          Applies immediately.{' '}
          {data?.ready_error && enabled ? `${data.ready_error} ` : null}
          {onOpenCoordinator ? <LedgerJump onClick={onOpenCoordinator}>Open Coordinator settings</LedgerJump> : null}
        </span>
      </div>
      <Switch
        aria-label="Meido Coordinator"
        checked={enabled}
        disabled={busy || data == null}
        onCheckedChange={(checked) => void toggle(checked)}
      />
    </div>
  )
}
