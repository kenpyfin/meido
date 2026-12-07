/** Shared types for the Meido Voice and Text Coordinator. */

export type CoordinatorEngine = 'gemini_live' | 'openai_realtime' | 'standard_llm'

export type CoordinatorVoiceState =
  | 'idle'
  | 'connecting'
  | 'listening'
  | 'thinking'
  | 'speaking'
  | 'error'

/** `auto_speak` plays a finished briefing at once. `chime_click` chimes and waits for a click. */
export type DeliveryMode = 'auto_speak' | 'chime_click'

export type CoordinatorTurn = { role: 'user' | 'assistant'; text: string }

export type CoordinatorTranscriptItem = {
  id: string
  role: 'user' | 'assistant' | 'system'
  text: string
  /** False while a live transcript is still streaming in. */
  final: boolean
  at: number
  source: 'voice' | 'text'
}

export type BriefingStatus = 'unread' | 'played' | 'dismissed'

export type CoordinatorBriefingItem = {
  id: number
  chat_id: number
  persona_id: number
  persona_name: string
  session_id: string | null
  run_id: string | null
  task_prompt: string
  spoken_text: string
  status: BriefingStatus
  created_at: string
}

export type CoordinatorVoiceSettings = {
  enabled: boolean
  engine: CoordinatorEngine
  provider: string
  model: string
  voice: string
  tts_source: 'match' | 'gemini' | 'openai' | 'local_openai' | 'browser'
  tts_model: string
  tts_local_url: string
  brief_all_long_runs: boolean
}

export type CoordinatorSettingsResponse = {
  ok: boolean
  settings: CoordinatorVoiceSettings
  tts_route: { source: string; model: string; voice: string }
  google_key_set: boolean
  openai_key_set: boolean
  provider_key_set: boolean
  /** Why the current engine cannot start, or null when it is ready. */
  ready_error: string | null
  system_llm: { configured: boolean; label: string }
  voices: { gemini: string[]; openai: string[] }
}

export type CoordinatorSettingsPatch = Partial<CoordinatorVoiceSettings>

export type CoordinatorToolName =
  | 'search_persona_knowledge'
  | 'read_persona_content'
  | 'list_household_status'
  | 'dispatch_to_persona'
  | 'open_persona_in_ui'

export type DispatchedRunInfo = {
  runId: string
  personaId: number
  personaName: string
  taskPrompt: string
}

export type ToolExecutorDeps = {
  getChatId: () => number | null
  /** Called as soon as the server accepts a dispatched run. */
  onDispatchedRun: (info: DispatchedRunInfo) => void
  onSwitchPersona: (personaId: number, sessionId?: string | null) => void
  /** Name lookup for spoken confirmations. */
  personaName?: (personaId: number) => string | null
}

export type CoordinatorTransportEvents = {
  onState: (state: CoordinatorVoiceState) => void
  onTranscript: (item: CoordinatorTranscriptItem) => void
  onError: (message: string) => void
  /** Microphone level, 0 to 1, for the waveform. */
  onLevel?: (level: number) => void
}

export interface CoordinatorTransport {
  /** Must run inside a user click: it opens the microphone and unlocks audio. */
  connect(): Promise<void>
  /** Idempotent. Stops every microphone track. */
  disconnect(): void
  setMuted(muted: boolean): void
  sendUserText(text: string): Promise<void> | void
  /** Tell the model, or speak directly, that a persona finished. */
  injectBriefingNotice(text: string): void
  /** Stop the current spoken reply. */
  interrupt?(): void
}

export type TransportOptions = {
  getChatId: () => number | null
  tools: ToolExecutorDeps
  events: CoordinatorTransportEvents
  /** Last turns of the shared typed and spoken thread. */
  getHistory: () => CoordinatorTurn[]
}
