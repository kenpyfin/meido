//! Native Antigravity agent harness (Cloud Code Assist + Meido ToolRegistry).

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Instant;

use serde_json::json;
use tokio::sync::mpsc::UnboundedSender;
use tracing::info;
use uuid::Uuid;

use crate::agent::hook_turn_bridge::run_before_turn_hooks;
use crate::agent::{
    pipeline_finish_turn, AgentEvent, AgentProcessResult, AgentRequestContext, AgentRunPrep,
    AppState,
};
use crate::agent_history::{
    EvaluatorStepRecord, IterationRecord, PipelineFinishExtras, ToolCallRecord,
};
use crate::antigravity::client::{
    build_stream_body, messages_to_contents, stream_generate_content, StreamError,
};
use crate::antigravity::config::{
    apply_persona_antigravity_model_override, AntigravitySettings, DEFAULT_ANTIGRAVITY_MODEL,
};
use crate::claude::{ContentBlock, Message, MessageContent};
use crate::db::call_blocking;
use crate::tool_hook_dispatch::{
    dispatch_tool_with_hooks, run_post_tool_batch_hooks, ToolHookDispatchContext,
};

#[derive(Default)]
struct RunScratch {
    schedule_skill_activated: bool,
    modify_skill_activated: bool,
    discovery_streak_count: usize,
    legacy_edit_without_block_count: usize,
    force_stall_response: Option<String>,
    executed_tool_names: Vec<String>,
    executed_tool_inputs: Vec<(String, serde_json::Value)>,
    history_hook_events: Vec<String>,
    tool_call_records: Vec<ToolCallRecord>,
    cloud_calls: u32,
    history_iterations: Vec<IterationRecord>,
}

fn cancelled(cancel: Option<&Arc<AtomicBool>>) -> bool {
    cancel.map(|c| c.load(Ordering::Relaxed)).unwrap_or(false)
}

pub async fn run_antigravity_engine(
    state: &AppState,
    context: AgentRequestContext<'_>,
    prep: AgentRunPrep,
    event_tx: Option<&UnboundedSender<AgentEvent>>,
    cancel: Option<Arc<AtomicBool>>,
) -> anyhow::Result<AgentProcessResult> {
    let run_start = Instant::now();
    let global_settings = state
        .antigravity_settings
        .read()
        .map(|g| g.clone())
        .unwrap_or_else(|_| AntigravitySettings::from_env(&state.config));

    let chat_id = context.chat_id;
    let persona_id = context.persona_id;
    let persona_model = call_blocking(state.db.clone(), move |db| {
        Ok(db
            .get_persona(persona_id)?
            .filter(|p| p.chat_id == chat_id)
            .and_then(|p| p.antigravity_model))
    })
    .await
    .unwrap_or(None);

    let mut settings =
        apply_persona_antigravity_model_override(global_settings, persona_model.as_deref());
    if let Some(model) = context
        .model_override
        .as_ref()
        .and_then(|o| o.model_trimmed())
    {
        settings.default_model = model.to_string();
    }
    if settings.default_model.trim().is_empty() {
        settings.default_model = DEFAULT_ANTIGRAVITY_MODEL.to_string();
    }

    if !state.antigravity_oauth.is_connected().await {
        let notice = "Antigravity engine is selected but Google OAuth is not connected. Open Persona → Engine → Antigravity, sign in, then retry. This engine never falls back to a billed Gemini API key.".to_string();
        return finish_antigravity_turn(
            state,
            &context,
            &prep,
            event_tx,
            notice,
            "end_turn",
            RunScratch::default(),
            run_start,
            &settings.default_model,
        )
        .await;
    }

    let before_turn = run_before_turn_hooks(state, &context, &prep.run_key, event_tx).await?;
    let mut scratch = RunScratch::default();
    if let Some(summary) = before_turn.summary {
        scratch.history_hook_events.push(summary);
    }
    if let Some(reason) = before_turn.result.blocked_reason {
        return Ok(AgentProcessResult {
            response: format!("This run was blocked before execution: {reason}"),
        });
    }

    let max_iters = context
        .tool_iteration_cap
        .unwrap_or_else(|| state.runtime_toggles.max_tool_iterations())
        .min(state.runtime_toggles.max_tool_iterations())
        .clamp(1, 200);
    let tools = state.tools.definitions();
    let http = reqwest::Client::new();
    let mut contents = messages_to_contents(&prep.messages);
    let mut last_text = String::new();

    for iteration in 0..max_iters {
        if cancelled(cancel.as_ref()) {
            last_text = "Cancelled.".into();
            break;
        }
        if let Some(tx) = event_tx {
            let _ = tx.send(AgentEvent::Iteration { iteration });
        }

        let (access_token, project_id) = match state
            .antigravity_oauth
            .ensure_valid_access_token(state.env_redactor.as_ref())
            .await
        {
            Ok(pair) => pair,
            Err(e) => {
                let notice = format!("Antigravity auth error: {e}");
                return finish_antigravity_turn(
                    state,
                    &context,
                    &prep,
                    event_tx,
                    notice,
                    "end_turn",
                    scratch,
                    run_start,
                    &settings.default_model,
                )
                .await;
            }
        };

        let body = build_stream_body(
            &project_id,
            &settings.default_model,
            &prep.system_prompt,
            &contents,
            &tools,
        );
        scratch.cloud_calls += 1;

        let turn = match stream_generate_content(
            &http,
            &access_token,
            &body,
            event_tx,
            cancel.as_ref(),
            &context,
        )
        .await
        {
            Ok(t) => t,
            Err(StreamError::Unauthorized(msg)) => {
                // Force refresh once and retry.
                match state
                    .antigravity_oauth
                    .force_refresh(state.env_redactor.as_ref())
                    .await
                {
                    Ok((token, project)) => {
                        let body = build_stream_body(
                            &project,
                            &settings.default_model,
                            &prep.system_prompt,
                            &contents,
                            &tools,
                        );
                        scratch.cloud_calls += 1;
                        match stream_generate_content(
                            &http,
                            &token,
                            &body,
                            event_tx,
                            cancel.as_ref(),
                            &context,
                        )
                        .await
                        {
                            Ok(t) => t,
                            Err(e) => {
                                let notice =
                                    format!("Antigravity stream failed after refresh: {e}");
                                return finish_antigravity_turn(
                                    state,
                                    &context,
                                    &prep,
                                    event_tx,
                                    notice,
                                    "end_turn",
                                    scratch,
                                    run_start,
                                    &settings.default_model,
                                )
                                .await;
                            }
                        }
                    }
                    Err(e) => {
                        let notice = format!("{msg} (refresh failed: {e})");
                        return finish_antigravity_turn(
                            state,
                            &context,
                            &prep,
                            event_tx,
                            notice,
                            "end_turn",
                            scratch,
                            run_start,
                            &settings.default_model,
                        )
                        .await;
                    }
                }
            }
            Err(e) => {
                let notice = e.to_string();
                return finish_antigravity_turn(
                    state,
                    &context,
                    &prep,
                    event_tx,
                    notice,
                    "end_turn",
                    scratch,
                    run_start,
                    &settings.default_model,
                )
                .await;
            }
        };

        if !turn.text.trim().is_empty() {
            last_text = turn.text.clone();
        }

        if turn.function_calls.is_empty() {
            break;
        }

        // Echo model parts (preserve thoughtSignature) then append function responses.
        let model_parts = if turn.model_parts.is_empty() {
            turn.function_calls
                .iter()
                .map(|fc| {
                    let mut part = json!({
                        "functionCall": {
                            "name": fc.name,
                            "args": fc.args,
                        }
                    });
                    if let Some(sig) = &fc.thought_signature {
                        if !sig.trim().is_empty() {
                            part["thoughtSignature"] = json!(sig);
                        }
                    }
                    part
                })
                .collect::<Vec<_>>()
        } else {
            turn.model_parts.clone()
        };
        contents.push(json!({ "role": "model", "parts": model_parts }));

        let mut response_parts = Vec::new();
        let mut assistant_blocks = Vec::new();
        let mut result_blocks = Vec::new();
        let mut iter_tool_records = Vec::new();

        for fc in turn.function_calls {
            let tool_use_id = format!("ag_{}", Uuid::new_v4());
            assistant_blocks.push(ContentBlock::ToolUse {
                id: tool_use_id.clone(),
                name: fc.name.clone(),
                input: fc.args.clone(),
                thought_signature: fc.thought_signature.clone(),
            });

            if let Some(tx) = event_tx {
                let _ = tx.send(AgentEvent::ToolStart {
                    tool_use_id: tool_use_id.clone(),
                    name: fc.name.clone(),
                    input: fc.args.clone(),
                });
            }

            let mut dispatch_ctx = ToolHookDispatchContext {
                state,
                context: &context,
                run_key: &prep.run_key,
                event_tx,
                tool_auth: &prep.tool_auth,
                schedule_skill_activated: &mut scratch.schedule_skill_activated,
                modify_skill_activated: &mut scratch.modify_skill_activated,
                discovery_streak_count: &mut scratch.discovery_streak_count,
                legacy_edit_without_block_count: &mut scratch.legacy_edit_without_block_count,
                executed_tool_names: &mut scratch.executed_tool_names,
                executed_tool_inputs: &mut scratch.executed_tool_inputs,
                force_stall_response: &mut scratch.force_stall_response,
                history_hook_events: &mut scratch.history_hook_events,
            };
            let outcome = dispatch_tool_with_hooks(&mut dispatch_ctx, &fc.name, fc.args).await;
            if let Some(tx) = event_tx {
                let _ = tx.send(AgentEvent::ToolResult {
                    tool_use_id: tool_use_id.clone(),
                    name: fc.name.clone(),
                    is_error: outcome.result.is_error,
                    output: outcome.result.content.clone(),
                    duration_ms: outcome.record.duration_ms,
                    status_code: None,
                    bytes: outcome.result.content.len(),
                    error_type: outcome.result.error_type.clone(),
                });
            }
            scratch.tool_call_records.push(outcome.record.clone());
            iter_tool_records.push(outcome.record);

            let response = if outcome.result.is_error {
                json!({ "error": outcome.result.content })
            } else {
                json!({ "result": outcome.result.content })
            };
            response_parts.push(json!({
                "functionResponse": {
                    "name": fc.name,
                    "response": response,
                }
            }));
            result_blocks.push(ContentBlock::ToolResult {
                tool_use_id,
                content: outcome.result.content,
                is_error: Some(outcome.result.is_error),
            });
        }

        contents.push(json!({ "role": "user", "parts": response_parts }));

        scratch.history_iterations.push(IterationRecord {
            iteration: iteration + 1,
            stop_reason: "tool_use".into(),
            assistant_text_preview: if last_text.len() <= 200 {
                last_text.clone()
            } else {
                format!("{}...", &last_text[..last_text.floor_char_boundary(200)])
            },
            tool_calls: iter_tool_records,
            hook_events: scratch.history_hook_events.clone(),
            pte: None,
            model_tier: "antigravity".into(),
            provider: "antigravity".into(),
            model: settings.default_model.clone(),
            endpoint: "cloudcode-pa.googleapis.com".into(),
        });

        // Keep prep.messages aligned for finish path.
        let _ = (assistant_blocks, result_blocks);

        if scratch.force_stall_response.is_some() {
            break;
        }
        if cancelled(cancel.as_ref()) {
            last_text = "Cancelled.".into();
            break;
        }
    }

    let _ = run_post_tool_batch_hooks(
        state,
        &context,
        &prep.run_key,
        event_tx,
        scratch.discovery_streak_count,
        scratch.legacy_edit_without_block_count,
        scratch.force_stall_response.is_some(),
        &mut scratch.history_hook_events,
    )
    .await;

    let delivery = if let Some(stall) = scratch.force_stall_response.clone() {
        stall
    } else if last_text.trim().is_empty() {
        "Done.".to_string()
    } else {
        last_text
    };

    info!(
        model = %settings.default_model,
        cloud_calls = scratch.cloud_calls,
        tools = scratch.executed_tool_names.len(),
        "Antigravity engine finished"
    );

    finish_antigravity_turn(
        state,
        &context,
        &prep,
        event_tx,
        delivery,
        "end_turn",
        scratch,
        run_start,
        &settings.default_model,
    )
    .await
}

#[allow(clippy::too_many_arguments)]
async fn finish_antigravity_turn(
    state: &AppState,
    context: &AgentRequestContext<'_>,
    prep: &AgentRunPrep,
    event_tx: Option<&UnboundedSender<AgentEvent>>,
    final_text: String,
    stop_reason: &str,
    scratch: RunScratch,
    run_start: Instant,
    model: &str,
) -> anyhow::Result<AgentProcessResult> {
    let extras = PipelineFinishExtras {
        pipeline_stages: Vec::new(),
        cloud_calls: scratch.cloud_calls,
        agent_engine: "antigravity".into(),
    };
    let mut messages = prep.messages.clone();
    messages.push(Message {
        role: "assistant".into(),
        content: MessageContent::Text(final_text.clone()),
    });
    let mut pdqe_retries = 0usize;
    let mut pdqe_steps: Vec<EvaluatorStepRecord> = Vec::new();
    let history_iterations =
        if scratch.history_iterations.is_empty() && !scratch.tool_call_records.is_empty() {
            vec![IterationRecord {
                iteration: 1,
                stop_reason: "tool_use".into(),
                assistant_text_preview: if final_text.len() <= 200 {
                    final_text.clone()
                } else {
                    format!("{}...", &final_text[..final_text.floor_char_boundary(200)])
                },
                tool_calls: scratch.tool_call_records,
                hook_events: scratch.history_hook_events,
                pte: None,
                model_tier: "antigravity".into(),
                provider: "antigravity".into(),
                model: model.to_string(),
                endpoint: "cloudcode-pa.googleapis.com".into(),
            }]
        } else {
            scratch.history_iterations
        };
    let mut agent_history_basename: Option<String> = None;
    let mut final_text = final_text;
    let run_tool_names = scratch.executed_tool_names;
    loop {
        let mut iterations = history_iterations.clone();
        match pipeline_finish_turn(
            state,
            context,
            event_tx,
            &prep.run_key,
            context.chat_id,
            context.persona_id,
            stop_reason,
            final_text.clone(),
            &prep.system_prompt,
            &mut messages,
            prep.protected_message_count,
            &mut pdqe_retries,
            &mut pdqe_steps,
            &mut iterations,
            &prep.principles_content,
            prep.is_conversational,
            &run_tool_names,
            &mut agent_history_basename,
            !run_tool_names.is_empty(),
            &prep.user_msg_preview,
            run_start,
            &prep.initial_llm_snapshot_json,
            &prep.local_delegate_run_summary,
            Some(&extras),
        )
        .await?
        {
            Some(result) => return Ok(result),
            None => {
                if let Some(Message {
                    content: MessageContent::Text(t),
                    ..
                }) = messages.last()
                {
                    if t != &final_text {
                        final_text = t.clone();
                    }
                }
            }
        }
    }
}
