//! HTTP and WebSocket routes for the Meido Voice and Text Coordinator.
//!
//! Merged into the router by `web_collab::routes()`. Every route needs the web token except
//! `/api/coordinator/voice/gemini-ws`, which browsers open without headers and which a
//! single-use 30 second ticket from `/voice/gemini-session` authenticates (same shape as
//! `web_terminal`). Provider keys never leave the server. When the Coordinator is off, the
//! action routes answer 403 and nothing else runs.

use std::time::Duration;

use axum::body::Body;
use axum::extract::ws::{Message as AxMsg, WebSocket};
use axum::extract::{DefaultBodyLimit, Multipart, Path, Query, State, WebSocketUpgrade};
use axum::http::{header, HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use futures_util::{SinkExt, StreamExt};
use serde::Deserialize;
use serde_json::{json, Value};
use tokio_tungstenite::{connect_async, tungstenite::Message as TgMsg};
use tracing::{info, warn};

use crate::collab::voice_coordinator::{self as vc, ActiveWsGuard, CoordinatorTurn};
use crate::db::call_blocking;
use crate::db_collab::clip_chars;
use crate::topics::{load_job_choice, SystemLlmChoice, SystemLlmJob};
use crate::web::{
    ensure_web_binding_for_universal, require_auth, resolve_chat_id_for_web, WebState,
};

type ApiError = (StatusCode, String);
type ApiResult = Result<Json<Value>, ApiError>;

const STT_MAX_BYTES: usize = 8 * 1024 * 1024;
const SDP_MAX_BYTES: usize = 100 * 1024;
const TTS_MAX_CHARS: usize = 1_500;
const UPSTREAM_TIMEOUT_SECS: u64 = 20;
const MAX_CLIENT_FRAME_BYTES: usize = 1_000_000;
const GEMINI_WS_URL: &str = "wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent";
const GEMINI_STT_MODEL: &str = "gemini-2.5-flash";

pub(crate) fn routes() -> Router<WebState> {
    Router::new()
        .route(
            "/api/coordinator/voice/settings",
            get(get_settings).patch(patch_settings),
        )
        .route("/api/coordinator/voice/models", get(list_models))
        .route("/api/coordinator/chat", post(coordinator_chat))
        .route(
            "/api/coordinator/stt",
            post(coordinator_stt).layer(DefaultBodyLimit::max(STT_MAX_BYTES)),
        )
        .route("/api/coordinator/search-knowledge", post(search_knowledge))
        .route(
            "/api/coordinator/persona-context/:persona_id",
            get(persona_context),
        )
        .route("/api/coordinator/household-status", get(household_status))
        .route("/api/coordinator/briefings", get(list_briefings))
        .route(
            "/api/coordinator/briefings/read-all",
            post(read_all_briefings),
        )
        .route(
            "/api/coordinator/briefings/dismiss-all",
            post(dismiss_all_briefings),
        )
        .route(
            "/api/coordinator/briefings/:id/status",
            post(set_briefing_status),
        )
        .route("/api/coordinator/voice/openai-sdp", post(openai_sdp))
        .route(
            "/api/coordinator/voice/gemini-session",
            post(gemini_session),
        )
        .route("/api/coordinator/voice/gemini-ws", get(gemini_ws))
        .route("/api/coordinator/tts", post(coordinator_tts))
}

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

async fn chat(
    headers: &HeaderMap,
    state: &WebState,
    requested: Option<i64>,
) -> Result<i64, ApiError> {
    require_auth(headers, state)?;
    let chat_id = resolve_chat_id_for_web(requested, &state.app_state.config)?;
    ensure_web_binding_for_universal(state, chat_id).await?;
    Ok(chat_id)
}

fn internal(err: impl std::fmt::Display) -> ApiError {
    (StatusCode::INTERNAL_SERVER_ERROR, err.to_string())
}

async fn load_settings(state: &WebState) -> Result<vc::CoordinatorVoiceSettings, ApiError> {
    call_blocking(state.app_state.db.clone(), |db| Ok(vc::load_settings(db)))
        .await
        .map_err(internal)
}

async fn require_enabled(state: &WebState) -> Result<vc::CoordinatorVoiceSettings, ApiError> {
    let settings = load_settings(state).await?;
    if !settings.enabled {
        return Err((
            StatusCode::FORBIDDEN,
            "The Coordinator is off. Turn it on in Settings → Coordinator.".into(),
        ));
    }
    Ok(settings)
}

fn provider_key(state: &WebState, provider: &str) -> String {
    crate::llm_catalog::resolve_api_key_for_provider_with_config(
        provider,
        Some(&state.app_state.config),
    )
}

fn missing_key_error(label: &str) -> ApiError {
    (
        StatusCode::SERVICE_UNAVAILABLE,
        format!("Add a {label} key under Settings → Connections first."),
    )
}

/// What stops this engine from working right now. `None` means ready.
async fn readiness_error(
    state: &WebState,
    settings: &vc::CoordinatorVoiceSettings,
) -> Option<String> {
    match settings.engine.as_str() {
        vc::ENGINE_GEMINI_LIVE if provider_key(state, "google").is_empty() => {
            Some("Add a Google (Gemini) key under Settings → Connections first.".into())
        }
        vc::ENGINE_OPENAI_REALTIME if provider_key(state, "openai").is_empty() => {
            Some("Add an OpenAI key under Settings → Connections first.".into())
        }
        vc::ENGINE_STANDARD_LLM => {
            match vc::coordinator_text_target(&state.app_state, settings, true).await {
                None => Some(
                    "Pick a provider and model for the Coordinator, or set the System LLM.".into(),
                ),
                Some((provider, _, _))
                    if !crate::llm_catalog::is_local_provider(&provider)
                        && provider_key(state, &provider).is_empty() =>
                {
                    Some(format!(
                        "Add a {provider} key under Settings → Connections first."
                    ))
                }
                Some(_) => None,
            }
        }
        _ => None,
    }
}

// ---------------------------------------------------------------------------
// Settings and models
// ---------------------------------------------------------------------------

#[derive(Deserialize)]
struct AuthOnlyQuery {
    chat_id: Option<i64>,
}

async fn get_settings(
    headers: HeaderMap,
    State(state): State<WebState>,
    Query(_query): Query<AuthOnlyQuery>,
) -> ApiResult {
    require_auth(&headers, &state)?;
    let settings = load_settings(&state).await?;
    let system_llm =
        match load_job_choice(&state.app_state, SystemLlmJob::CoordinatorBriefing).await {
            SystemLlmChoice::Local { model, .. } => {
                json!({ "configured": true, "label": format!("Local · {model}") })
            }
            SystemLlmChoice::Provider { provider_id, model } => {
                json!({ "configured": true, "label": format!("{provider_id} · {model}") })
            }
            SystemLlmChoice::Missing => json!({ "configured": false, "label": "Not set" }),
        };
    let route = vc::resolve_tts_route(&settings);
    let provider_key_set = !settings.provider.is_empty()
        && (crate::llm_catalog::is_local_provider(&settings.provider)
            || !provider_key(&state, &settings.provider).is_empty());
    Ok(Json(json!({
        "ok": true,
        "settings": settings,
        "tts_route": { "source": route.source, "model": route.model, "voice": route.voice },
        "google_key_set": !provider_key(&state, "google").is_empty(),
        "openai_key_set": !provider_key(&state, "openai").is_empty(),
        "provider_key_set": provider_key_set,
        "ready_error": readiness_error(&state, &settings).await,
        "system_llm": system_llm,
        "voices": {
            "gemini": vc::curated_voices(vc::TTS_GEMINI),
            "openai": vc::curated_voices(vc::TTS_OPENAI),
        },
    })))
}

async fn patch_settings(
    headers: HeaderMap,
    State(state): State<WebState>,
    Json(patch): Json<vc::CoordinatorVoicePatch>,
) -> ApiResult {
    require_auth(&headers, &state)?;
    let current = load_settings(&state).await?;
    // Turning it on, or switching engine while on, must leave a working setup.
    let preview = vc::preview_patch(&current, &patch);
    if preview.enabled && (patch.enabled == Some(true) || patch.engine.is_some()) {
        if let Some(reason) = readiness_error(&state, &preview).await {
            return Err((StatusCode::BAD_REQUEST, reason));
        }
    }
    let for_write = patch.clone();
    call_blocking(state.app_state.db.clone(), move |db| {
        vc::apply_patch(db, &for_write).map_err(crate::error::FinallyAValueBotError::ToolExecution)
    })
    .await
    .map_err(|e| (StatusCode::BAD_REQUEST, e.to_string()))?;
    let settings = load_settings(&state).await?;
    info!(
        enabled = settings.enabled,
        engine = %settings.engine,
        "coordinator settings saved"
    );
    Ok(Json(json!({ "ok": true, "settings": settings })))
}

#[derive(Deserialize)]
struct ModelsQuery {
    provider: String,
    kind: String,
}

async fn list_models(
    headers: HeaderMap,
    State(state): State<WebState>,
    Query(query): Query<ModelsQuery>,
) -> ApiResult {
    require_auth(&headers, &state)?;
    let ids = vc::list_coordinator_audio_models(&state.app_state, &query.provider, &query.kind)
        .await
        .map_err(|e| (StatusCode::BAD_REQUEST, e))?;
    Ok(Json(json!({
        "ok": true,
        "models": ids.into_iter().map(|id| json!({ "id": id })).collect::<Vec<_>>(),
    })))
}

// ---------------------------------------------------------------------------
// Typed and standard_llm chat, speech to text
// ---------------------------------------------------------------------------

#[derive(Deserialize)]
struct ChatBody {
    chat_id: Option<i64>,
    message: String,
    #[serde(default)]
    history: Vec<CoordinatorTurn>,
}

async fn coordinator_chat(
    headers: HeaderMap,
    State(state): State<WebState>,
    Json(body): Json<ChatBody>,
) -> ApiResult {
    let chat_id = chat(&headers, &state, body.chat_id).await?;
    require_enabled(&state).await?;
    let outcome = vc::run_coordinator_chat(
        &state.app_state,
        &state.coordinator_hub,
        chat_id,
        &body.message,
        &body.history,
    )
    .await
    .map_err(|e| (StatusCode::BAD_GATEWAY, e))?;
    Ok(Json(json!({
        "ok": true,
        "reply": outcome.reply,
        "actions": outcome.actions,
    })))
}

/// `audio/webm;codecs=opus` -> (`audio/webm`, `webm`). Unknown types are refused.
fn audio_upload_kind(content_type: &str) -> Option<(&'static str, &'static str)> {
    let base = content_type
        .split(';')
        .next()
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase();
    match base.as_str() {
        "audio/webm" | "video/webm" => Some(("audio/webm", "webm")),
        "audio/ogg" | "application/ogg" => Some(("audio/ogg", "ogg")),
        "audio/mp4" | "audio/m4a" | "audio/x-m4a" | "video/mp4" => Some(("audio/mp4", "m4a")),
        "audio/mpeg" | "audio/mp3" => Some(("audio/mpeg", "mp3")),
        "audio/wav" | "audio/x-wav" | "audio/wave" => Some(("audio/wav", "wav")),
        _ => None,
    }
}

async fn coordinator_stt(
    headers: HeaderMap,
    State(state): State<WebState>,
    mut multipart: Multipart,
) -> ApiResult {
    require_auth(&headers, &state)?;
    require_enabled(&state).await?;
    let mut upload: Option<(Vec<u8>, &'static str, &'static str)> = None;
    while let Some(field) = multipart.next_field().await.map_err(|e| {
        (
            StatusCode::BAD_REQUEST,
            format!("invalid multipart upload: {e}"),
        )
    })? {
        if field.name() != Some("file") {
            continue;
        }
        let declared = field.content_type().unwrap_or("").to_string();
        let (mime, ext) = audio_upload_kind(&declared).ok_or((
            StatusCode::UNSUPPORTED_MEDIA_TYPE,
            "Send audio as webm, ogg, mp4, mp3, or wav.".to_string(),
        ))?;
        let bytes = field.bytes().await.map_err(|e| {
            (
                StatusCode::BAD_REQUEST,
                format!("failed to read audio: {e}"),
            )
        })?;
        if bytes.len() > STT_MAX_BYTES {
            return Err((StatusCode::PAYLOAD_TOO_LARGE, "Audio is too long.".into()));
        }
        upload = Some((bytes.to_vec(), mime, ext));
        break;
    }
    let (bytes, mime, ext) = upload.ok_or((
        StatusCode::BAD_REQUEST,
        "Attach the recording as the file field.".to_string(),
    ))?;
    if bytes.is_empty() {
        return Ok(Json(json!({ "ok": true, "text": "" })));
    }
    let openai = provider_key(&state, "openai");
    let gemini = provider_key(&state, "google");
    let text = if !openai.is_empty() {
        crate::transcribe::transcribe_audio_with_mime(
            &openai,
            &bytes,
            &format!("utterance.{ext}"),
            mime,
        )
        .await
    } else if !gemini.is_empty() {
        crate::transcribe::transcribe_audio_gemini(&gemini, GEMINI_STT_MODEL, &bytes, mime).await
    } else {
        return Err(missing_key_error("OpenAI or Google (Gemini)"));
    }
    .map_err(|e| {
        warn!("coordinator stt failed");
        (
            StatusCode::BAD_GATEWAY,
            state.app_state.env_redactor.redact(&clip_chars(&e, 200)),
        )
    })?;
    // Transcripts are user content; log only the size.
    info!(chars = text.chars().count(), "coordinator stt ok");
    Ok(Json(json!({ "ok": true, "text": text })))
}

// ---------------------------------------------------------------------------
// Read-only retrieval (voice tool endpoints)
// ---------------------------------------------------------------------------

async fn run_read(
    state: &WebState,
    chat_id: i64,
    tool: &str,
    args: Value,
) -> Result<Json<Value>, ApiError> {
    require_enabled(state).await?;
    match vc::execute_read_tool(
        &state.app_state,
        &state.coordinator_hub,
        chat_id,
        tool,
        &args,
    )
    .await
    {
        Ok(content) => Ok(Json(json!({ "ok": true, "content": content }))),
        // Tool errors go back to the model as text, not as an HTTP failure.
        Err(message) => Ok(Json(json!({ "ok": false, "content": message }))),
    }
}

#[derive(Deserialize)]
struct SearchBody {
    chat_id: Option<i64>,
    query: String,
    persona_id: Option<i64>,
    scope: Option<String>,
    from_date: Option<String>,
    to_date: Option<String>,
}

async fn search_knowledge(
    headers: HeaderMap,
    State(state): State<WebState>,
    Json(body): Json<SearchBody>,
) -> ApiResult {
    let chat_id = chat(&headers, &state, body.chat_id).await?;
    run_read(
        &state,
        chat_id,
        vc::TOOL_SEARCH,
        json!({
            "query": body.query,
            "persona_id": body.persona_id,
            "scope": body.scope,
            "from_date": body.from_date,
            "to_date": body.to_date,
        }),
    )
    .await
}

#[derive(Deserialize)]
struct PersonaContextQuery {
    chat_id: Option<i64>,
    target: Option<String>,
    question: Option<String>,
    session_id: Option<String>,
    limit: Option<i64>,
}

async fn persona_context(
    headers: HeaderMap,
    State(state): State<WebState>,
    Path(persona_id): Path<i64>,
    Query(query): Query<PersonaContextQuery>,
) -> ApiResult {
    let chat_id = chat(&headers, &state, query.chat_id).await?;
    run_read(
        &state,
        chat_id,
        vc::TOOL_READ,
        json!({
            "persona_id": persona_id,
            "target": query.target.unwrap_or_else(|| "service_briefing".into()),
            "question": query.question,
            "session_id": query.session_id,
            "limit": query.limit,
        }),
    )
    .await
}

async fn household_status(
    headers: HeaderMap,
    State(state): State<WebState>,
    Query(query): Query<AuthOnlyQuery>,
) -> ApiResult {
    let chat_id = chat(&headers, &state, query.chat_id).await?;
    run_read(&state, chat_id, vc::TOOL_STATUS, json!({})).await
}

// ---------------------------------------------------------------------------
// Briefings
// ---------------------------------------------------------------------------

#[derive(Deserialize)]
struct BriefingsQuery {
    chat_id: Option<i64>,
    status: Option<String>,
    limit: Option<usize>,
}

async fn list_briefings(
    headers: HeaderMap,
    State(state): State<WebState>,
    Query(query): Query<BriefingsQuery>,
) -> ApiResult {
    let chat_id = chat(&headers, &state, query.chat_id).await?;
    let status = query.status.filter(|s| !s.trim().is_empty());
    if let Some(status) = status.as_deref() {
        if !matches!(status, "unread" | "played" | "dismissed") {
            return Err((
                StatusCode::BAD_REQUEST,
                "status must be unread, played, or dismissed".into(),
            ));
        }
    }
    let limit = query.limit.unwrap_or(20);
    let (rows, unread) = call_blocking(state.app_state.db.clone(), move |db| {
        Ok((
            db.list_coordinator_briefings(chat_id, status.as_deref(), limit)?,
            db.count_unread_coordinator_briefings(chat_id)?,
        ))
    })
    .await
    .map_err(internal)?;
    Ok(Json(
        json!({ "ok": true, "briefings": rows, "unread": unread }),
    ))
}

#[derive(Deserialize)]
struct BriefingStatusBody {
    chat_id: Option<i64>,
    status: String,
}

async fn set_briefing_status(
    headers: HeaderMap,
    State(state): State<WebState>,
    Path(id): Path<i64>,
    Json(body): Json<BriefingStatusBody>,
) -> ApiResult {
    let chat_id = chat(&headers, &state, body.chat_id).await?;
    let status = body.status.trim().to_string();
    let updated = call_blocking(state.app_state.db.clone(), move |db| {
        db.update_coordinator_briefing_status(chat_id, id, &status)
    })
    .await
    .map_err(|e| (StatusCode::BAD_REQUEST, e.to_string()))?;
    if !updated {
        return Err((StatusCode::NOT_FOUND, "Briefing not found.".into()));
    }
    Ok(Json(json!({ "ok": true })))
}

async fn read_all_briefings(
    headers: HeaderMap,
    State(state): State<WebState>,
    Query(query): Query<AuthOnlyQuery>,
) -> ApiResult {
    let chat_id = chat(&headers, &state, query.chat_id).await?;
    let cleared = call_blocking(state.app_state.db.clone(), move |db| {
        db.mark_all_coordinator_briefings_read(chat_id)
    })
    .await
    .map_err(internal)?;
    Ok(Json(json!({ "ok": true, "cleared": cleared })))
}

async fn dismiss_all_briefings(
    headers: HeaderMap,
    State(state): State<WebState>,
    Query(query): Query<AuthOnlyQuery>,
) -> ApiResult {
    let chat_id = chat(&headers, &state, query.chat_id).await?;
    let dismissed = call_blocking(state.app_state.db.clone(), move |db| {
        db.dismiss_all_coordinator_briefings(chat_id)
    })
    .await
    .map_err(internal)?;
    Ok(Json(json!({ "ok": true, "dismissed": dismissed })))
}

// ---------------------------------------------------------------------------
// OpenAI Realtime (browser WebRTC; the server only brokers the SDP and the session)
// ---------------------------------------------------------------------------

#[derive(Deserialize)]
struct OpenAiSdpBody {
    chat_id: Option<i64>,
    sdp: String,
    #[serde(default)]
    history: Vec<CoordinatorTurn>,
}

async fn openai_sdp(
    headers: HeaderMap,
    State(state): State<WebState>,
    Json(body): Json<OpenAiSdpBody>,
) -> ApiResult {
    let chat_id = chat(&headers, &state, body.chat_id).await?;
    let settings = require_enabled(&state).await?;
    if settings.engine != vc::ENGINE_OPENAI_REALTIME {
        return Err((
            StatusCode::CONFLICT,
            "The Coordinator engine is not OpenAI Realtime.".into(),
        ));
    }
    let sdp = body.sdp.trim();
    if sdp.is_empty() || sdp.len() > SDP_MAX_BYTES || !sdp.starts_with("v=0") {
        return Err((
            StatusCode::BAD_REQUEST,
            "The WebRTC offer is not valid.".into(),
        ));
    }
    let key = provider_key(&state, "openai");
    if key.is_empty() {
        return Err(missing_key_error("OpenAI"));
    }
    let roster = vc::build_household_roster_dossier(&state.app_state, chat_id, &body.history)
        .await
        .map_err(internal)?;
    let instructions = vc::build_coordinator_instructions(&roster);
    let session = vc::build_openai_session_json(&settings.model, &settings.voice, &instructions);
    let form = reqwest::multipart::Form::new()
        .part(
            "sdp",
            reqwest::multipart::Part::text(sdp.to_string())
                .mime_str("application/sdp")
                .map_err(internal)?,
        )
        .part(
            "session",
            reqwest::multipart::Part::text(session.to_string())
                .mime_str("application/json")
                .map_err(internal)?,
        );
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(UPSTREAM_TIMEOUT_SECS))
        .build()
        .map_err(internal)?;
    let resp = client
        .post("https://api.openai.com/v1/realtime/calls")
        .bearer_auth(&key)
        .multipart(form)
        .send()
        .await
        .map_err(|_| {
            (
                StatusCode::BAD_GATEWAY,
                "OpenAI Realtime could not be reached.".to_string(),
            )
        })?;
    let status = resp.status();
    let text = resp.text().await.unwrap_or_default();
    if !status.is_success() {
        warn!(status = status.as_u16(), "openai realtime call rejected");
        return Err((
            StatusCode::BAD_GATEWAY,
            format!(
                "OpenAI Realtime refused the call (HTTP {}): {}",
                status.as_u16(),
                state.app_state.env_redactor.redact(&clip_chars(&text, 200))
            ),
        ));
    }
    Ok(Json(json!({
        "ok": true,
        "sdp_answer": text,
        "model": settings.model,
        "voice": settings.voice,
    })))
}

// ---------------------------------------------------------------------------
// Gemini Live bridge
// ---------------------------------------------------------------------------

#[derive(Deserialize)]
struct GeminiSessionBody {
    chat_id: Option<i64>,
    #[serde(default)]
    history: Vec<CoordinatorTurn>,
    resume_handle: Option<String>,
}

async fn gemini_session(
    headers: HeaderMap,
    State(state): State<WebState>,
    Json(body): Json<GeminiSessionBody>,
) -> ApiResult {
    let chat_id = chat(&headers, &state, body.chat_id).await?;
    let settings = require_enabled(&state).await?;
    if settings.engine != vc::ENGINE_GEMINI_LIVE {
        return Err((
            StatusCode::CONFLICT,
            "The Coordinator engine is not Gemini Live.".into(),
        ));
    }
    if provider_key(&state, "google").is_empty() {
        return Err(missing_key_error("Google (Gemini)"));
    }
    let (session_id, ticket) = state
        .coordinator_hub
        .issue_ticket(chat_id, body.history, body.resume_handle)
        .await
        .map_err(|e| (StatusCode::TOO_MANY_REQUESTS, e))?;
    Ok(Json(json!({
        "ok": true,
        "session_id": session_id,
        "ws_ticket": ticket,
        "expires_in_secs": vc::TICKET_TTL_SECS,
    })))
}

#[derive(Deserialize)]
struct GeminiWsQuery {
    session_id: String,
    ticket: String,
}

async fn gemini_ws(
    ws: WebSocketUpgrade,
    State(state): State<WebState>,
    Query(query): Query<GeminiWsQuery>,
) -> Result<Response, ApiError> {
    // The ticket is the credential. Consume it before upgrading so a bad one never gets a socket.
    let pending = state
        .coordinator_hub
        .consume_ticket(&query.session_id, &query.ticket)
        .await
        .ok_or((StatusCode::UNAUTHORIZED, "unauthorized".to_string()))?;
    let settings = require_enabled(&state).await?;
    if settings.engine != vc::ENGINE_GEMINI_LIVE {
        return Err((
            StatusCode::CONFLICT,
            "The Coordinator engine is not Gemini Live.".into(),
        ));
    }
    let key = provider_key(&state, "google");
    if key.is_empty() {
        return Err(missing_key_error("Google (Gemini)"));
    }
    let guard = state.coordinator_hub.try_acquire_ws_slot().ok_or((
        StatusCode::TOO_MANY_REQUESTS,
        "Too many live Coordinator calls.".to_string(),
    ))?;
    let roster =
        vc::build_household_roster_dossier(&state.app_state, pending.chat_id, &pending.history)
            .await
            .map_err(internal)?;
    let instructions = vc::build_coordinator_instructions(&roster);
    let setup = vc::build_gemini_setup(
        &settings.model,
        &settings.voice,
        &instructions,
        pending.resume_handle.as_deref(),
    )
    .to_string();
    // Seed prior turns after setup when this is a fresh call (not a Gemini resume).
    let history_seed = if pending.resume_handle.is_some() {
        None
    } else {
        vc::build_gemini_history_seed(&pending.history).map(|v| v.to_string())
    };
    Ok(ws
        .on_upgrade(move |socket| gemini_bridge(socket, key, setup, history_seed, guard))
        .into_response())
}

/// Allow only the three frame kinds a client may send. A browser `setup` frame would replace
/// the server-built instructions and tools, so it never passes.
pub(crate) fn filter_client_frame(text: &str) -> Option<String> {
    if text.len() > MAX_CLIENT_FRAME_BYTES {
        return None;
    }
    let value: Value = serde_json::from_str(text).ok()?;
    let object = value.as_object()?;
    if object.is_empty() {
        return None;
    }
    const ALLOWED: [&str; 3] = ["realtimeInput", "clientContent", "toolResponse"];
    if object.keys().all(|k| ALLOWED.contains(&k.as_str())) {
        Some(text.to_string())
    } else {
        None
    }
}

async fn send_error_frame(
    socket_tx: &mut futures_util::stream::SplitSink<WebSocket, AxMsg>,
    message: &str,
) {
    let _ = socket_tx
        .send(AxMsg::Text(json!({ "meido_error": message }).to_string()))
        .await;
}

async fn gemini_bridge(
    socket: WebSocket,
    key: String,
    setup: String,
    mut history_seed: Option<String>,
    _guard: ActiveWsGuard,
) {
    let (mut client_tx, mut client_rx) = socket.split();
    // The key rides in the URL as Gemini requires. Never log this URL or the connect error.
    let url = format!("{GEMINI_WS_URL}?key={key}");
    let upstream = match tokio::time::timeout(
        Duration::from_secs(UPSTREAM_TIMEOUT_SECS),
        connect_async(url.as_str()),
    )
    .await
    {
        Ok(Ok((ws, _))) => ws,
        _ => {
            warn!("gemini live connect failed");
            send_error_frame(&mut client_tx, "Gemini Live could not be reached.").await;
            let _ = client_tx.close().await;
            return;
        }
    };
    let (mut up_tx, mut up_rx) = upstream.split();
    if up_tx.send(TgMsg::Text(setup.into())).await.is_err() {
        send_error_frame(&mut client_tx, "Gemini Live closed during setup.").await;
        let _ = client_tx.close().await;
        return;
    }
    // Wait for setupComplete, then seed prior Headmaid turns as real conversation items.
    let mut seeded = history_seed.is_none();
    let setup_deadline = tokio::time::Instant::now() + Duration::from_secs(UPSTREAM_TIMEOUT_SECS);
    while !seeded {
        let remaining = setup_deadline.saturating_duration_since(tokio::time::Instant::now());
        if remaining.is_zero() {
            warn!("gemini live setupComplete timed out; continuing without history seed");
            break;
        }
        let frame = match tokio::time::timeout(remaining, up_rx.next()).await {
            Ok(Some(Ok(TgMsg::Text(text)))) => text.as_str().to_string(),
            Ok(Some(Ok(TgMsg::Binary(bytes)))) => match String::from_utf8(bytes.to_vec()) {
                Ok(text) => text,
                Err(_) => continue,
            },
            Ok(Some(Ok(TgMsg::Close(_)))) | Ok(Some(Err(_))) | Ok(None) => {
                send_error_frame(&mut client_tx, "Gemini Live closed during setup.").await;
                let _ = client_tx.close().await;
                return;
            }
            Ok(Some(Ok(_))) => continue,
            Err(_) => {
                warn!("gemini live setupComplete timed out; continuing without history seed");
                break;
            }
        };
        if client_tx.send(AxMsg::Text(frame.clone())).await.is_err() {
            let _ = client_tx.close().await;
            return;
        }
        if frame.contains("setupComplete") {
            if let Some(seed) = history_seed.take() {
                if up_tx.send(TgMsg::Text(seed.into())).await.is_err() {
                    send_error_frame(&mut client_tx, "Gemini Live closed while seeding history.")
                        .await;
                    let _ = client_tx.close().await;
                    return;
                }
            }
            seeded = true;
        }
    }
    info!("gemini live bridge open");
    loop {
        tokio::select! {
            from_client = client_rx.next() => {
                let frame = match from_client {
                    Some(Ok(AxMsg::Text(text))) => Some(text),
                    Some(Ok(AxMsg::Binary(bytes))) => String::from_utf8(bytes).ok(),
                    Some(Ok(AxMsg::Ping(_))) | Some(Ok(AxMsg::Pong(_))) => None,
                    Some(Ok(AxMsg::Close(_))) | Some(Err(_)) | None => break,
                };
                if let Some(text) = frame {
                    if let Some(allowed) = filter_client_frame(&text) {
                        if up_tx.send(TgMsg::Text(allowed.into())).await.is_err() {
                            break;
                        }
                    }
                }
            }
            from_upstream = up_rx.next() => {
                match from_upstream {
                    Some(Ok(TgMsg::Text(text))) => {
                        if client_tx.send(AxMsg::Text(text.as_str().to_string())).await.is_err() {
                            break;
                        }
                    }
                    Some(Ok(TgMsg::Binary(bytes))) => {
                        // Gemini sends JSON in binary frames; the browser reads text.
                        let out = match String::from_utf8(bytes.to_vec()) {
                            Ok(text) => AxMsg::Text(text),
                            Err(err) => AxMsg::Binary(err.into_bytes()),
                        };
                        if client_tx.send(out).await.is_err() {
                            break;
                        }
                    }
                    Some(Ok(TgMsg::Close(frame))) => {
                        let reason = frame
                            .map(|f| clip_chars(f.reason.as_str(), 200))
                            .unwrap_or_default();
                        let note = if reason.is_empty() {
                            "Gemini Live ended the call.".to_string()
                        } else {
                            format!("Gemini Live ended the call: {reason}")
                        };
                        send_error_frame(&mut client_tx, &note).await;
                        break;
                    }
                    Some(Ok(_)) => {}
                    Some(Err(_)) | None => break,
                }
            }
        }
    }
    let _ = up_tx.close().await;
    let _ = client_tx.close().await;
    info!("gemini live bridge closed");
}

// ---------------------------------------------------------------------------
// Text to speech (always raw 24 kHz signed 16-bit little-endian mono PCM)
// ---------------------------------------------------------------------------

#[derive(Deserialize)]
struct TtsBody {
    chat_id: Option<i64>,
    text: Option<String>,
    briefing_id: Option<i64>,
}

fn pcm_response(body: Body) -> Result<Response, ApiError> {
    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, "application/octet-stream")
        .header(header::CACHE_CONTROL, "no-store")
        .header("X-Audio-Format", "pcm_s16le_24000_mono")
        .body(body)
        .map_err(internal)
}

async fn coordinator_tts(
    headers: HeaderMap,
    State(state): State<WebState>,
    Json(body): Json<TtsBody>,
) -> Result<Response, ApiError> {
    let chat_id = chat(&headers, &state, body.chat_id).await?;
    let settings = require_enabled(&state).await?;
    let text = match body.briefing_id {
        Some(id) => {
            call_blocking(state.app_state.db.clone(), move |db| {
                db.get_coordinator_briefing(chat_id, id)
            })
            .await
            .map_err(internal)?
            .ok_or((StatusCode::NOT_FOUND, "Briefing not found.".to_string()))?
            .spoken_text
        }
        None => body.text.unwrap_or_default(),
    };
    let text = state
        .app_state
        .env_redactor
        .redact(&clip_chars(text.trim(), TTS_MAX_CHARS));
    if text.is_empty() {
        return Err((StatusCode::BAD_REQUEST, "There is nothing to speak.".into()));
    }
    let route = vc::resolve_tts_route(&settings);
    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(UPSTREAM_TIMEOUT_SECS))
        .build()
        .map_err(internal)?;
    match route.source.as_str() {
        vc::TTS_OPENAI | vc::TTS_LOCAL_OPENAI => {
            let local = route.source == vc::TTS_LOCAL_OPENAI;
            let base = if local {
                if route.local_url.is_empty() {
                    return Err((
                        StatusCode::SERVICE_UNAVAILABLE,
                        "Set the local TTS URL in Settings → Coordinator.".into(),
                    ));
                }
                route.local_url.trim_end_matches('/').to_string()
            } else {
                "https://api.openai.com/v1".to_string()
            };
            let mut request = client.post(format!("{base}/audio/speech")).json(&json!({
                "model": route.model,
                "voice": route.voice,
                "input": text,
                "response_format": "pcm",
            }));
            if !local {
                let key = provider_key(&state, "openai");
                if key.is_empty() {
                    return Err(missing_key_error("OpenAI"));
                }
                request = request.bearer_auth(key);
            }
            let resp = request.send().await.map_err(|_| {
                (
                    StatusCode::BAD_GATEWAY,
                    "The speech service could not be reached.".to_string(),
                )
            })?;
            if !resp.status().is_success() {
                warn!(status = resp.status().as_u16(), "coordinator tts rejected");
                return Err((
                    StatusCode::BAD_GATEWAY,
                    format!(
                        "The speech service refused the request (HTTP {}).",
                        resp.status().as_u16()
                    ),
                ));
            }
            pcm_response(Body::from_stream(resp.bytes_stream()))
        }
        vc::TTS_GEMINI => {
            let key = provider_key(&state, "google");
            if key.is_empty() {
                return Err(missing_key_error("Google (Gemini)"));
            }
            let model = route.model.trim_start_matches("models/");
            let resp = client
                .post(format!(
                    "https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
                ))
                .header("x-goog-api-key", key)
                .timeout(Duration::from_secs(60))
                .json(&json!({
                    "contents": [{ "parts": [{ "text": text }] }],
                    "generationConfig": {
                        "responseModalities": ["AUDIO"],
                        "speechConfig": {
                            "voiceConfig": { "prebuiltVoiceConfig": { "voiceName": route.voice } }
                        }
                    }
                }))
                .send()
                .await
                .map_err(|_| {
                    (
                        StatusCode::BAD_GATEWAY,
                        "The speech service could not be reached.".to_string(),
                    )
                })?;
            if !resp.status().is_success() {
                warn!(status = resp.status().as_u16(), "coordinator tts rejected");
                return Err((
                    StatusCode::BAD_GATEWAY,
                    format!(
                        "The speech service refused the request (HTTP {}).",
                        resp.status().as_u16()
                    ),
                ));
            }
            let value: Value = resp.json().await.map_err(internal)?;
            let data = value
                .pointer("/candidates/0/content/parts/0/inlineData/data")
                .and_then(Value::as_str)
                .ok_or((
                    StatusCode::BAD_GATEWAY,
                    "The speech service returned no audio.".to_string(),
                ))?;
            use base64::Engine as _;
            let pcm = base64::engine::general_purpose::STANDARD
                .decode(data)
                .map_err(internal)?;
            pcm_response(Body::from(pcm))
        }
        // The browser speaks it. 503 tells the client to fall back to speechSynthesis.
        _ => Err((StatusCode::SERVICE_UNAVAILABLE, "tts_source_browser".into())),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn client_frames_never_include_setup() {
        assert!(filter_client_frame(r#"{"setup":{"model":"x"}}"#).is_none());
        assert!(filter_client_frame(r#"{"realtimeInput":{},"setup":{}}"#).is_none());
        assert!(filter_client_frame("not json").is_none());
        assert!(filter_client_frame("{}").is_none());
        assert!(filter_client_frame("[1]").is_none());
        assert!(filter_client_frame(r#"{"realtimeInput":{"audio":{"data":"AA=="}}}"#).is_some());
        assert!(filter_client_frame(r#"{"clientContent":{"turnComplete":true}}"#).is_some());
        assert!(filter_client_frame(r#"{"toolResponse":{"functionResponses":[]}}"#).is_some());
        let huge = format!(
            r#"{{"realtimeInput":"{}"}}"#,
            "a".repeat(MAX_CLIENT_FRAME_BYTES)
        );
        assert!(filter_client_frame(&huge).is_none());
    }

    #[test]
    fn audio_uploads_are_allowlisted() {
        assert_eq!(
            audio_upload_kind("audio/webm;codecs=opus"),
            Some(("audio/webm", "webm"))
        );
        assert_eq!(audio_upload_kind("audio/mp4"), Some(("audio/mp4", "m4a")));
        assert!(audio_upload_kind("application/x-sh").is_none());
        assert!(audio_upload_kind("").is_none());
    }
}
