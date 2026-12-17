import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  COORDINATOR_SETTINGS_EVENT,
  dismissAllCoordinatorBriefings,
  fetchCoordinatorBriefings,
  fetchCoordinatorSettings,
  markAllCoordinatorBriefingsRead,
  postCoordinatorChat,
  setCoordinatorBriefingStatus,
} from '@/lib/coordinator-voice/coordinator-api'
import {
  getAudioContext,
  playChime,
  setupMediaSession,
  unlockAudio,
} from '@/lib/coordinator-voice/audio-unlock'
import { GeminiWsTransport } from '@/lib/coordinator-voice/gemini-ws-transport'
import { OpenAiWebRtcTransport } from '@/lib/coordinator-voice/openai-webrtc-transport'
import { PcmStreamPlayer, speakCoordinatorText, type SpeechHandle } from '@/lib/coordinator-voice/pcm-player'
import { StitchedVoiceTransport } from '@/lib/coordinator-voice/stitched-voice-transport'
import { applyChatActions } from '@/lib/coordinator-voice/tool-executor'
import {
  historyFromTranscripts,
  loadStoredTranscripts,
  saveStoredTranscripts,
} from '@/lib/coordinator-voice/transcript-history'
import type {
  CoordinatorBriefingItem,
  CoordinatorSettingsResponse,
  CoordinatorTranscriptItem,
  CoordinatorTransport,
  CoordinatorVoiceState,
  DeliveryMode,
  DispatchedRunInfo,
  ToolExecutorDeps,
  TransportOptions,
} from '@/lib/coordinator-voice/types'
import type { Persona } from '../../types'
import { CoordinatorMascot } from './coordinator-mascot'
import { CoordinatorTray } from './coordinator-tray'
import { createLevelStore } from './live-waveform'
import type { MascotAnchor } from './mascot-position'

export { historyFromTranscripts } from '@/lib/coordinator-voice/transcript-history'

const DELIVERY_STORAGE_KEY = 'meido.coordinator.delivery'
const MAX_TRANSCRIPTS = 60

const ENGINE_LABELS: Record<string, string> = {
  gemini_live: 'Gemini Live',
  openai_realtime: 'OpenAI Realtime',
  standard_llm: 'Standard LLM',
}

/** Replace a streaming item by id, or append. Keeps the log bounded. */
export function upsertTranscript(
  items: CoordinatorTranscriptItem[],
  item: CoordinatorTranscriptItem,
): CoordinatorTranscriptItem[] {
  const index = items.findIndex((existing) => existing.id === item.id)
  const next = index >= 0 ? items.map((existing, i) => (i === index ? item : existing)) : [...items, item]
  return next.length > MAX_TRANSCRIPTS ? next.slice(next.length - MAX_TRANSCRIPTS) : next
}

/** Scheduler tags runs as `scheduled_run:{id}` or `scheduled:{task_id}`. */
export function isScheduledBriefing(briefing: CoordinatorBriefingItem): boolean {
  const runId = briefing.run_id ?? ''
  return runId.startsWith('scheduled_run:') || runId.startsWith('scheduled:')
}

/** Deterministic transcript row so a reply briefing survives dismiss and remount. */
export function replyBriefingTranscriptItem(
  briefing: CoordinatorBriefingItem,
  at = Date.now(),
): CoordinatorTranscriptItem {
  return {
    id: `b:${briefing.id}`,
    role: 'assistant',
    text: briefing.spoken_text,
    final: true,
    at,
    source: 'text',
  }
}

function readDelivery(): DeliveryMode {
  try {
    return window.localStorage.getItem(DELIVERY_STORAGE_KEY) === 'auto_speak' ? 'auto_speak' : 'chime_click'
  } catch {
    return 'chime_click'
  }
}

function audioRunning(): boolean {
  try {
    return getAudioContext().state === 'running'
  } catch {
    return false
  }
}

export type CoordinatorHostProps = {
  open: boolean
  chatId: number | null
  personas: Persona[]
  unreadBriefings: number
  onClose: () => void
  /** The mascot was tapped. The shell opens or closes the tray. */
  onToggle: () => void
  onOpenSettings: () => void
  onSwitchPersona: (personaId: number, sessionId?: string | null) => void
  /** Ask the shell to refresh `/api/ops_poll` after a dispatch or a briefing change. */
  onOpsChanged: () => void
  /** True while a call is connected or a briefing is playing. */
  onActiveChange?: (active: boolean) => void
}

/**
 * Mounted only while Headmaid is on. It owns the call and the briefing queue, so both
 * keep working when the tray is closed, and it always shows the floating mascot that opens the
 * tray. It makes no request until the operator acts, except
 * one briefing fetch when `/api/ops_poll` reports unread briefings. It opens no SSE stream.
 */
export const CoordinatorHost = React.memo(function CoordinatorHost({
  open,
  chatId,
  personas,
  unreadBriefings,
  onClose,
  onToggle,
  onOpenSettings,
  onSwitchPersona,
  onOpsChanged,
  onActiveChange,
}: CoordinatorHostProps) {
  const [anchor, setAnchor] = useState<MascotAnchor | null>(null)
  const [settings, setSettings] = useState<CoordinatorSettingsResponse | null>(null)
  const [transcripts, setTranscripts] = useState<CoordinatorTranscriptItem[]>(() =>
    loadStoredTranscripts(chatId),
  )
  const [briefings, setBriefings] = useState<CoordinatorBriefingItem[]>([])
  const [voiceState, setVoiceState] = useState<CoordinatorVoiceState>('idle')
  const [connected, setConnected] = useState(false)
  const [muted, setMuted] = useState(false)
  const [sending, setSending] = useState(false)
  const [input, setInput] = useState('')
  const [error, setError] = useState('')
  const [delivery, setDelivery] = useState<DeliveryMode>(readDelivery)
  const [playingId, setPlayingId] = useState<number | null>(null)

  const levelStore = useMemo(() => createLevelStore(), [])
  const transportRef = useRef<CoordinatorTransport | null>(null)
  const transportEchoesText = useRef(false)
  const transcriptsRef = useRef<CoordinatorTranscriptItem[]>(transcripts)
  const chatIdRef = useRef(chatId)
  const personasRef = useRef(personas)
  const deliveryRef = useRef(delivery)
  const knownBriefingsRef = useRef<Set<number> | null>(null)
  const speechRef = useRef<SpeechHandle | null>(null)
  const playerRef = useRef<PcmStreamPlayer | null>(null)
  const mediaSessionRef = useRef<(() => void) | null>(null)
  const seqRef = useRef(0)
  const playingIdRef = useRef<number | null>(null)
  const callbacksRef = useRef({ onSwitchPersona, onOpsChanged, onActiveChange })
  chatIdRef.current = chatId
  personasRef.current = personas
  deliveryRef.current = delivery
  transcriptsRef.current = transcripts
  playingIdRef.current = playingId
  callbacksRef.current = { onSwitchPersona, onOpsChanged, onActiveChange }

  // --- small helpers ---------------------------------------------------------

  const pushTranscript = useCallback((item: CoordinatorTranscriptItem) => {
    setTranscripts((current) => upsertTranscript(current, item))
  }, [])

  const addLocal = useCallback(
    (role: CoordinatorTranscriptItem['role'], text: string, source: 'voice' | 'text' = 'text') => {
      seqRef.current += 1
      pushTranscript({ id: `l:${seqRef.current}`, role, text, final: true, at: Date.now(), source })
    },
    [pushTranscript],
  )

  const personaName = useCallback(
    (id: number) => personasRef.current.find((p) => p.id === id)?.name ?? null,
    [],
  )

  const toolDeps = useMemo<ToolExecutorDeps>(
    () => ({
      getChatId: () => chatIdRef.current,
      personaName,
      onSwitchPersona: (personaId, sessionId) => callbacksRef.current.onSwitchPersona(personaId, sessionId),
      onDispatchedRun: (info: DispatchedRunInfo) => {
        addLocal('system', `Sent to ${info.personaName}: ${info.taskPrompt.slice(0, 120)}`)
        callbacksRef.current.onOpsChanged()
      },
    }),
    [addLocal, personaName],
  )

  const refreshSettings = useCallback(async () => {
    try {
      setSettings(await fetchCoordinatorSettings())
    } catch {
      // The pill stays blank. Sending still reports its own error.
    }
  }, [])

  // --- settings --------------------------------------------------------------

  useEffect(() => {
    void refreshSettings()
    const onChanged = () => void refreshSettings()
    window.addEventListener(COORDINATOR_SETTINGS_EVENT, onChanged)
    return () => window.removeEventListener(COORDINATOR_SETTINGS_EVENT, onChanged)
  }, [refreshSettings])

  useEffect(() => {
    if (open) void refreshSettings()
  }, [open, refreshSettings])

  // Keep the last few turns across remounts and chat switches.
  useEffect(() => {
    const restored = loadStoredTranscripts(chatId)
    setTranscripts(restored)
    transcriptsRef.current = restored
  }, [chatId])

  useEffect(() => {
    saveStoredTranscripts(chatId, transcripts)
  }, [chatId, transcripts])

  // --- call ------------------------------------------------------------------

  const teardown = useCallback(() => {
    const transport = transportRef.current
    transportRef.current = null
    transport?.disconnect()
    levelStore.set(0)
    setConnected(false)
    setMuted(false)
    setVoiceState('idle')
  }, [levelStore])

  // The microphone must never outlive Headmaid.
  useEffect(
    () => () => {
      const transport = transportRef.current
      transportRef.current = null
      transport?.disconnect()
      speechRef.current?.cancel()
      mediaSessionRef.current?.()
      playerRef.current?.dispose()
    },
    [],
  )

  const connect = useCallback(async () => {
    if (transportRef.current) return
    const engine = settings?.settings.engine ?? 'gemini_live'
    setError('')
    setVoiceState('connecting')
    const options: TransportOptions = {
      getChatId: () => chatIdRef.current,
      tools: toolDeps,
      getHistory: () => historyFromTranscripts(transcriptsRef.current),
      events: {
        onState: (state) => {
          setVoiceState(state)
          if (state === 'idle' && transportRef.current) {
            // The transport closed itself, for example after repeated reconnect failures.
            transportRef.current = null
            levelStore.set(0)
            setConnected(false)
            setMuted(false)
          }
        },
        onTranscript: pushTranscript,
        onError: (message) => setError(message),
        onLevel: (level) => levelStore.set(level),
      },
    }
    const transport: CoordinatorTransport =
      engine === 'gemini_live'
        ? new GeminiWsTransport(options)
        : engine === 'openai_realtime'
          ? new OpenAiWebRtcTransport(options)
          : new StitchedVoiceTransport(options)
    transportEchoesText.current = engine === 'standard_llm'
    transportRef.current = transport
    try {
      await transport.connect()
      if (transportRef.current === transport) {
        setConnected(true)
        // A transport reports its own states. If it has not yet, an open call is listening.
        setVoiceState((state) => (state === 'connecting' ? 'listening' : state))
      }
    } catch (err) {
      if (transportRef.current === transport) transportRef.current = null
      setConnected(false)
      setVoiceState('idle')
      setError(err instanceof Error ? err.message : 'Voice could not start.')
    }
  }, [levelStore, pushTranscript, settings, toolDeps])

  const toggleVoice = useCallback(() => {
    if (transportRef.current) teardown()
    else void connect()
  }, [connect, teardown])

  const toggleMute = useCallback(() => {
    const transport = transportRef.current
    if (!transport) return
    setMuted((current) => {
      transport.setMuted(!current)
      return !current
    })
  }, [])

  // --- typed input -----------------------------------------------------------

  const sendText = useCallback(async () => {
    const text = input.trim()
    if (!text) return
    setInput('')
    setError('')
    const transport = transportRef.current
    if (transport) {
      if (!transportEchoesText.current) addLocal('user', text, 'text')
      await transport.sendUserText(text)
      return
    }
    // No call: a plain text exchange. The reply is shown, not spoken.
    const history = historyFromTranscripts(transcriptsRef.current)
    addLocal('user', text, 'text')
    setSending(true)
    try {
      const res = await postCoordinatorChat(chatIdRef.current, text, history)
      await applyChatActions(res.actions, toolDeps)
      if (res.reply) addLocal('assistant', res.reply, 'text')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Headmaid could not answer.')
    } finally {
      setSending(false)
    }
  }, [addLocal, input, toolDeps])

  // --- briefings -------------------------------------------------------------

  const setPlaying = useCallback((id: number | null, persona = '') => {
    setPlayingId(id)
    mediaSessionRef.current?.()
    mediaSessionRef.current =
      id == null
        ? null
        : setupMediaSession(`Briefing from ${persona}`, { onPause: () => speechRef.current?.cancel() })
  }, [])

  const markPlayed = useCallback(
    async (briefing: CoordinatorBriefingItem) => {
      setBriefings((current) =>
        current.map((b) => (b.id === briefing.id && b.status === 'unread' ? { ...b, status: 'played' } : b)),
      )
      try {
        await setCoordinatorBriefingStatus(chatIdRef.current, briefing.id, 'played')
      } catch {
        // The next poll restores the true state.
      }
      callbacksRef.current.onOpsChanged()
    },
    [],
  )

  /** Keep reply briefings in Headmaid chat history so follow-ups still see them after dismiss. */
  const recordReplyBriefingInTranscript = useCallback(
    (briefing: CoordinatorBriefingItem) => {
      if (isScheduledBriefing(briefing)) return
      if (!briefing.spoken_text.trim()) return
      pushTranscript(replyBriefingTranscriptItem(briefing))
    },
    [pushTranscript],
  )
  const recordReplyBriefingRef = useRef(recordReplyBriefingInTranscript)
  recordReplyBriefingRef.current = recordReplyBriefingInTranscript

  const playBriefing = useCallback(
    async (briefing: CoordinatorBriefingItem) => {
      setError('')
      const transport = transportRef.current
      if (transport) {
        // Live / stitched engines put the announcement into the call context and speak it.
        // Server-side recent briefings also cover typed follow-ups after the fact.
        transport.injectBriefingNotice(briefing.spoken_text)
        void markPlayed(briefing)
        return
      }
      recordReplyBriefingInTranscript(briefing)
      try {
        await unlockAudio()
        speechRef.current?.cancel()
        const player = (playerRef.current ??= new PcmStreamPlayer())
        const handle = speakCoordinatorText({
          chatId: chatIdRef.current,
          briefingId: briefing.id,
          text: briefing.spoken_text,
          player,
        })
        speechRef.current = handle
        setPlaying(briefing.id, briefing.persona_name)
        await handle.done
        if (speechRef.current === handle) {
          void markPlayed(briefing)
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'The briefing could not be played. Read it instead.')
      } finally {
        if (playingIdRef.current === briefing.id) setPlaying(null)
      }
    },
    [markPlayed, recordReplyBriefingInTranscript, setPlaying],
  )
  const playBriefingRef = useRef(playBriefing)
  playBriefingRef.current = playBriefing

  const pauseBriefing = useCallback(() => {
    speechRef.current?.cancel()
    speechRef.current = null
    setPlaying(null)
  }, [setPlaying])

  const dismissBriefing = useCallback(async (briefing: CoordinatorBriefingItem) => {
    setBriefings((current) => current.filter((b) => b.id !== briefing.id))
    try {
      await setCoordinatorBriefingStatus(chatIdRef.current, briefing.id, 'dismissed')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The briefing could not be dismissed.')
    }
    callbacksRef.current.onOpsChanged()
  }, [])

  const markAllPlayed = useCallback(async () => {
    setBriefings((current) => current.map((b) => (b.status === 'unread' ? { ...b, status: 'played' } : b)))
    try {
      await markAllCoordinatorBriefingsRead(chatIdRef.current)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The briefings could not be marked.')
    }
    callbacksRef.current.onOpsChanged()
  }, [])

  const dismissAllBriefings = useCallback(async () => {
    speechRef.current?.cancel()
    speechRef.current = null
    setPlaying(null)
    setBriefings([])
    try {
      await dismissAllCoordinatorBriefings(chatIdRef.current)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The briefings could not be dismissed.')
    }
    callbacksRef.current.onOpsChanged()
  }, [setPlaying])

  const openPersona = useCallback(
    (briefing: CoordinatorBriefingItem) => {
      onSwitchPersona(briefing.persona_id, briefing.session_id)
      void markPlayed(briefing)
    },
    [markPlayed, onSwitchPersona],
  )

  // Fetch when `/api/ops_poll` reports a change in unread briefings, or the tray opens.
  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        const { briefings: rows } = await fetchCoordinatorBriefings(chatIdRef.current)
        if (cancelled) return
        const visible = rows.filter((b) => b.status !== 'dismissed')
        setBriefings(visible)
        const known = knownBriefingsRef.current
        if (known == null) {
          // First load: briefings that were already waiting are shown, never auto-spoken.
          // Reply briefings still join Headmaid history so a follow-up can reference them.
          knownBriefingsRef.current = new Set(visible.map((b) => b.id))
          for (const briefing of visible) {
            if (briefing.status === 'unread') {
              recordReplyBriefingRef.current(briefing)
            }
          }
          return
        }
        const fresh = visible.filter((b) => b.status === 'unread' && !known.has(b.id))
        for (const b of visible) known.add(b.id)
        for (const briefing of fresh) {
          const live = transportRef.current
          if (deliveryRef.current === 'auto_speak' && live) {
            // Live call: speak into the call context; the engine emits its own transcript.
            await playBriefingRef.current(briefing)
          } else if (deliveryRef.current === 'auto_speak' && audioRunning()) {
            await playBriefingRef.current(briefing)
          } else {
            // Chime and wait for a click. Also the fallback when the browser blocks sound.
            recordReplyBriefingRef.current(briefing)
            playChime()
          }
        }
      } catch {
        // Briefings are best effort. The badge count from the poll still shows.
      }
    })()
    return () => {
      cancelled = true
    }
  }, [unreadBriefings, open, markPlayed])

  // After a reload the browser keeps audio locked. One click anywhere unlocks Auto-speak.
  useEffect(() => {
    if (delivery !== 'auto_speak') return
    const unlock = () => {
      void unlockAudio().catch(() => undefined)
    }
    window.addEventListener('pointerdown', unlock, { once: true })
    return () => window.removeEventListener('pointerdown', unlock)
  }, [delivery])

  const changeDelivery = useCallback((mode: DeliveryMode) => {
    setDelivery(mode)
    try {
      window.localStorage.setItem(DELIVERY_STORAGE_KEY, mode)
    } catch {
      // Private mode. The choice lasts for this tab.
    }
    // This click is the gesture that lets later briefings play on their own.
    if (mode === 'auto_speak') void unlockAudio().catch(() => undefined)
  }, [])

  const active = connected || playingId != null
  useEffect(() => {
    callbacksRef.current.onActiveChange?.(active)
  }, [active])

  const statusLabel = settings
    ? `${ENGINE_LABELS[settings.settings.engine] ?? settings.settings.engine} · ${settings.tts_route.voice}`
    : ''

  return (
    <>
      <CoordinatorMascot
        open={open}
        voiceState={voiceState}
        connected={connected}
        briefingPlaying={playingId != null}
        unreadCount={unreadBriefings}
        levelStore={levelStore}
        onToggle={onToggle}
        onAnchorChange={setAnchor}
      />
      {open ? (
        <CoordinatorTray
          anchor={anchor}
          voiceState={voiceState}
          connected={connected}
          muted={muted}
          sending={sending}
          transcripts={transcripts}
          briefings={briefings}
          playingBriefingId={playingId}
          delivery={delivery}
          statusLabel={statusLabel}
          readyError={settings?.ready_error ?? null}
          error={error}
          input={input}
          levelStore={levelStore}
          onInputChange={setInput}
          onSend={() => void sendText()}
          onToggleVoice={toggleVoice}
          onToggleMute={toggleMute}
          onDeliveryChange={changeDelivery}
          onPlayBriefing={(b) => void playBriefing(b)}
          onPauseBriefing={pauseBriefing}
          onOpenPersona={openPersona}
          onDismissBriefing={(b) => void dismissBriefing(b)}
          onMarkAllPlayed={() => void markAllPlayed()}
          onDismissAllBriefings={() => void dismissAllBriefings()}
          onOpenSettings={onOpenSettings}
          onClose={onClose}
        />
      ) : null}
    </>
  )
})
