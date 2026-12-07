import { useEffect, useRef, type CSSProperties } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import type {
  CoordinatorBriefingItem,
  CoordinatorTranscriptItem,
  CoordinatorVoiceState,
  DeliveryMode,
} from '@/lib/coordinator-voice/types'
import { LiveWaveform, type LevelStore } from './live-waveform'
import type { MascotAnchor, MascotViewport } from './mascot-position'

const TRAY_GAP = 12
const TRAY_PAD = 12
/** The sticky header is 56px tall. A tray never slides under it. */
const TRAY_TOP_PAD = 64
const TRAY_MAX_WIDTH = 420
const TRAY_MAX_HEIGHT = 640
const TRAY_MIN_HEIGHT = 160
/** Below this width the tray cannot sit beside her, so it docks above or below. */
const TRAY_NARROW = 520

/**
 * Where the tray goes for a given mascot box. Beside her when there is room (toward the screen
 * center, so she stays visible), otherwise above or below. Anchoring uses `top` or `bottom` so
 * a tray that is shorter than its limit stays next to her instead of floating away.
 */
export function computeTrayPlacement(anchor: MascotAnchor, viewport: MascotViewport): CSSProperties {
  const width = Math.min(TRAY_MAX_WIDTH, viewport.width - TRAY_PAD * 2)
  const heightCap = Math.min(TRAY_MAX_HEIGHT, Math.floor(viewport.height * 0.72))
  const anchorBottom = anchor.top + anchor.height
  const centerX = anchor.left + anchor.width / 2
  const centerY = anchor.top + anchor.height / 2
  const lower = centerY > viewport.height / 2

  const leftEdge = anchor.left - TRAY_GAP - width
  const rightEdge = anchor.left + anchor.width + TRAY_GAP
  const fitsLeft = leftEdge >= TRAY_PAD
  const fitsRight = rightEdge + width <= viewport.width - TRAY_PAD
  const preferLeft = centerX > viewport.width / 2
  let side: 'left' | 'right' | null = null
  if (viewport.width >= TRAY_NARROW) {
    if (preferLeft) side = fitsLeft ? 'left' : fitsRight ? 'right' : null
    else side = fitsRight ? 'right' : fitsLeft ? 'left' : null
  }

  if (side) {
    const left = side === 'left' ? leftEdge : rightEdge
    if (lower) {
      // Her feet and the tray's bottom edge line up. The tray grows upward.
      const maxHeight = Math.max(TRAY_MIN_HEIGHT, Math.min(heightCap, anchorBottom - TRAY_TOP_PAD))
      return { left, width, bottom: viewport.height - anchorBottom, maxHeight }
    }
    const top = Math.max(TRAY_TOP_PAD, anchor.top)
    const maxHeight = Math.max(TRAY_MIN_HEIGHT, Math.min(heightCap, viewport.height - top - TRAY_PAD))
    return { left, width, top, maxHeight }
  }

  // Narrow screen or no room at either side: centered, above her in the lower half, below in the upper.
  const left = Math.max(TRAY_PAD, Math.min(viewport.width - TRAY_PAD - width, centerX - width / 2))
  if (lower) {
    const maxHeight = Math.max(TRAY_MIN_HEIGHT, Math.min(heightCap, anchor.top - TRAY_GAP - TRAY_TOP_PAD))
    return { left, width, bottom: viewport.height - anchor.top + TRAY_GAP, maxHeight }
  }
  const top = anchorBottom + TRAY_GAP
  const maxHeight = Math.max(TRAY_MIN_HEIGHT, Math.min(heightCap, viewport.height - top - TRAY_PAD))
  return { left, width, top, maxHeight }
}

export type CoordinatorTrayProps = {
  /** Where the mascot is parked. Without it the tray uses the old top-right corner. */
  anchor?: MascotAnchor | null
  voiceState: CoordinatorVoiceState
  connected: boolean
  muted: boolean
  sending: boolean
  transcripts: CoordinatorTranscriptItem[]
  briefings: CoordinatorBriefingItem[]
  playingBriefingId: number | null
  delivery: DeliveryMode
  /** Engine and voice, for the status pill. Empty while settings load. */
  statusLabel: string
  /** Why the engine cannot start. Shown above the composer. */
  readyError: string | null
  error: string
  input: string
  levelStore: LevelStore
  onInputChange: (value: string) => void
  onSend: () => void
  onToggleVoice: () => void
  onToggleMute: () => void
  onDeliveryChange: (mode: DeliveryMode) => void
  onPlayBriefing: (briefing: CoordinatorBriefingItem) => void
  onPauseBriefing: () => void
  onOpenPersona: (briefing: CoordinatorBriefingItem) => void
  onDismissBriefing: (briefing: CoordinatorBriefingItem) => void
  onMarkAllPlayed: () => void
  onOpenSettings: () => void
  onClose: () => void
}

const STATE_WORDS: Record<CoordinatorVoiceState, string> = {
  idle: 'Not listening',
  connecting: 'Connecting',
  listening: 'Listening',
  thinking: 'Thinking',
  speaking: 'Speaking',
  error: 'Error',
}

export function voiceStateWord(state: CoordinatorVoiceState): string {
  return STATE_WORDS[state]
}

function clip(text: string, max: number): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat
}

function timeLabel(iso: string): string {
  const date = new Date(iso.includes('T') ? iso : `${iso.replace(' ', 'T')}Z`)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
}

function BriefingCard({
  briefing,
  playing,
  onPlay,
  onPause,
  onOpen,
  onDismiss,
}: {
  briefing: CoordinatorBriefingItem
  playing: boolean
  onPlay: () => void
  onPause: () => void
  onOpen: () => void
  onDismiss: () => void
}) {
  const unread = briefing.status === 'unread'
  return (
    <article
      className="rounded-md border border-[color:var(--mc-border-soft)] p-3"
      data-briefing-id={briefing.id}
      data-status={briefing.status}
      aria-label={`Briefing from ${briefing.persona_name}`}
    >
      <header className="flex items-baseline justify-between gap-2 text-xs">
        <span className="font-medium">{briefing.persona_name}</span>
        <span className="text-muted-foreground">
          {unread ? 'New' : 'Played'}
          {timeLabel(briefing.created_at) ? ` · ${timeLabel(briefing.created_at)}` : ''}
        </span>
      </header>
      {briefing.task_prompt ? (
        <p className="mt-1 text-xs text-muted-foreground">Task: {clip(briefing.task_prompt, 120)}</p>
      ) : null}
      <p className="mt-2 text-sm leading-snug">{briefing.spoken_text}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        {playing ? (
          <Button type="button" size="sm" variant="secondary" onClick={onPause}>
            Pause
          </Button>
        ) : (
          <Button type="button" size="sm" variant="secondary" onClick={onPlay}>
            Play briefing
          </Button>
        )}
        <Button type="button" size="sm" variant="outline" onClick={onOpen}>
          Open {briefing.persona_name}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onDismiss}>
          Dismiss
        </Button>
      </div>
    </article>
  )
}

/**
 * Fixed-position surface. It is outside the thread layout, so opening it never moves the
 * thread or its scroll position, and it opens no event streams of its own.
 */
export function CoordinatorTray(props: CoordinatorTrayProps) {
  const {
    voiceState,
    connected,
    muted,
    sending,
    transcripts,
    briefings,
    playingBriefingId,
    delivery,
    statusLabel,
    readyError,
    error,
    input,
    levelStore,
  } = props
  const logRef = useRef<HTMLDivElement | null>(null)
  const unreadCount = briefings.filter((b) => b.status === 'unread').length

  useEffect(() => {
    const el = logRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [transcripts.length, briefings.length])

  const canSend = input.trim().length > 0 && !sending
  const empty = transcripts.length === 0 && briefings.length === 0
  const anchor = props.anchor ?? null
  const placement = anchor
    ? computeTrayPlacement(anchor, { width: window.innerWidth, height: window.innerHeight })
    : undefined

  return (
    <section
      role="region"
      aria-label="Meido Coordinator"
      data-anchored={anchor ? 'true' : 'false'}
      style={placement}
      className={`fixed z-40 flex flex-col rounded-lg border border-[color:var(--mc-border-soft)] bg-[color:var(--mc-bg-panel)] shadow-lg ${
        anchor
          ? ''
          : 'right-3 top-14 max-h-[min(72vh,640px)] w-[min(440px,calc(100vw-1.5rem))]'
      }`}
      onKeyDown={(event) => {
        if (event.key === 'Escape') props.onClose()
      }}
    >
      <header className="flex items-center justify-between gap-2 border-b border-[color:var(--mc-border-soft)] px-3 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <h2 className="mc-display-title text-lg leading-none">Coordinator</h2>
          <button
            type="button"
            className="min-w-0 truncate rounded-full border border-[color:var(--mc-border-soft)] px-2 py-0.5 text-xs text-muted-foreground hover:bg-[color:var(--mc-surface-elevated)]"
            title="Open Coordinator settings"
            onClick={props.onOpenSettings}
          >
            {statusLabel || 'Settings'}
          </button>
        </div>
        <Button type="button" size="sm" variant="secondary" onClick={props.onClose}>
          Close
        </Button>
      </header>

      <div ref={logRef} className="flex min-h-[120px] flex-1 flex-col gap-2 overflow-y-auto px-3 py-3" aria-live="polite">
        {empty ? (
          <p className="text-sm text-muted-foreground">
            Ask about any persona, or tell me what to hand off. Type below, or press Voice and speak.
          </p>
        ) : null}
        {briefings.map((briefing) => (
          <BriefingCard
            key={briefing.id}
            briefing={briefing}
            playing={playingBriefingId === briefing.id}
            onPlay={() => props.onPlayBriefing(briefing)}
            onPause={props.onPauseBriefing}
            onOpen={() => props.onOpenPersona(briefing)}
            onDismiss={() => props.onDismissBriefing(briefing)}
          />
        ))}
        {unreadCount > 1 ? (
          <div>
            <Button type="button" size="sm" variant="ghost" onClick={props.onMarkAllPlayed}>
              Mark all played
            </Button>
          </div>
        ) : null}
        {transcripts.map((item) => (
          <p
            key={item.id}
            data-role={item.role}
            data-final={item.final ? 'true' : 'false'}
            className={
              item.role === 'user'
                ? 'self-end rounded-md bg-[color:var(--mc-surface-elevated)] px-3 py-1.5 text-sm'
                : item.role === 'system'
                  ? 'text-xs text-muted-foreground'
                  : 'text-sm'
            }
          >
            {item.text}
          </p>
        ))}
      </div>

      <div className="border-t border-[color:var(--mc-border-soft)] px-3 py-2">
        {readyError ? (
          <p role="status" className="mb-2 text-xs text-muted-foreground">
            {readyError}
          </p>
        ) : null}
        {error ? (
          <p role="alert" className="mb-2 text-xs text-destructive">
            {error}
          </p>
        ) : null}
        <div className="mb-2 flex items-center justify-between gap-2">
          <span className="text-xs text-muted-foreground" role="status">
            {voiceStateWord(voiceState)}
          </span>
          <LiveWaveform store={levelStore} active={connected && voiceState !== 'idle' && !muted} />
        </div>
        <form
          className="flex items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault()
            if (canSend) props.onSend()
          }}
        >
          <Input
            aria-label="Message the Coordinator"
            autoComplete="off"
            value={input}
            placeholder="Ask or give a task"
            onChange={(event) => props.onInputChange(event.target.value)}
          />
          <Button type="submit" variant="default" disabled={!canSend}>
            {sending ? 'Sending…' : 'Send'}
          </Button>
        </form>
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
          <div className="flex gap-2">
            <Button
              type="button"
              size="sm"
              variant={connected ? 'outline' : 'secondary'}
              disabled={voiceState === 'connecting'}
              onClick={props.onToggleVoice}
            >
              {voiceState === 'connecting' ? 'Connecting…' : connected ? 'End voice' : 'Voice'}
            </Button>
            {connected ? (
              <Button type="button" size="sm" variant="outline" aria-pressed={muted} onClick={props.onToggleMute}>
                {muted ? 'Unmute' : 'Mute'}
              </Button>
            ) : null}
          </div>
          <div className="flex items-center gap-1" role="group" aria-label="Briefing delivery">
            <Button
              type="button"
              size="sm"
              variant={delivery === 'auto_speak' ? 'secondary' : 'ghost'}
              aria-pressed={delivery === 'auto_speak'}
              onClick={() => props.onDeliveryChange('auto_speak')}
            >
              Auto-speak
            </Button>
            <Button
              type="button"
              size="sm"
              variant={delivery === 'chime_click' ? 'secondary' : 'ghost'}
              aria-pressed={delivery === 'chime_click'}
              onClick={() => props.onDeliveryChange('chime_click')}
            >
              Chime + click
            </Button>
          </div>
        </div>
      </div>
    </section>
  )
}
