//! Cloud Code Assist SSE client for Antigravity turns.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use futures_util::StreamExt;
use serde_json::{json, Value};
use tokio::sync::mpsc::UnboundedSender;
use uuid::Uuid;

use crate::agent::{AgentEvent, AgentRequestContext};
use crate::claude::{ContentBlock, Message, MessageContent, ToolDefinition};
use crate::llm::sanitize_gemini_parameters;

const STREAM_URL: &str =
    "https://cloudcode-pa.googleapis.com/v1internal:streamGenerateContent?alt=sse";

#[derive(Debug, Clone)]
pub struct StreamedFunctionCall {
    pub name: String,
    pub args: Value,
    pub thought_signature: Option<String>,
}

#[derive(Debug, Clone, Default)]
pub struct StreamTurnResult {
    pub text: String,
    pub function_calls: Vec<StreamedFunctionCall>,
    /// Assistant content parts to echo back (including thoughtSignature).
    pub model_parts: Vec<Value>,
}

#[derive(Debug)]
pub enum StreamError {
    Quota(String),
    Unauthorized(String),
    Other(String),
}

impl std::fmt::Display for StreamError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Quota(m) => write!(f, "{m}"),
            Self::Unauthorized(m) => write!(f, "{m}"),
            Self::Other(m) => write!(f, "{m}"),
        }
    }
}

impl std::error::Error for StreamError {}

#[derive(Default)]
struct SseParser {
    pending: String,
    data_lines: Vec<String>,
}

impl SseParser {
    fn push_chunk(&mut self, chunk: &str) -> Vec<String> {
        self.pending.push_str(chunk);
        let mut events = Vec::new();
        while let Some(pos) = self.pending.find('\n') {
            let mut line = self.pending[..pos].to_string();
            self.pending = self.pending[pos + 1..].to_string();
            if line.ends_with('\r') {
                line.pop();
            }
            if let Some(event) = self.handle_line(&line) {
                events.push(event);
            }
        }
        events
    }

    fn finish(&mut self) -> Vec<String> {
        let mut events = Vec::new();
        if !self.pending.is_empty() {
            let mut line = std::mem::take(&mut self.pending);
            if line.ends_with('\r') {
                line.pop();
            }
            if let Some(event) = self.handle_line(&line) {
                events.push(event);
            }
        }
        if !self.data_lines.is_empty() {
            events.push(self.data_lines.join("\n"));
            self.data_lines.clear();
        }
        events
    }

    fn handle_line(&mut self, line: &str) -> Option<String> {
        if line.is_empty() {
            if self.data_lines.is_empty() {
                return None;
            }
            let data = self.data_lines.join("\n");
            self.data_lines.clear();
            return Some(data);
        }
        if let Some(rest) = line.strip_prefix("data:") {
            self.data_lines.push(rest.trim_start().to_string());
        }
        None
    }
}

pub fn tool_declarations(tools: &[ToolDefinition]) -> Vec<Value> {
    tools
        .iter()
        .filter(|t| {
            let n = t.name.as_str();
            n != "cursor_agent" && n != "cursor_agent_send" && n != "list_cursor_agent_runs"
        })
        .map(|t| {
            let mut parameters = sanitize_gemini_parameters(&t.input_schema);
            strip_auth_keys(&mut parameters);
            json!({
                "name": t.name,
                "description": t.description,
                "parameters": parameters,
            })
        })
        .collect()
}

fn strip_auth_keys(schema: &mut Value) {
    let Some(obj) = schema.as_object_mut() else {
        return;
    };
    if let Some(props) = obj.get_mut("properties").and_then(|p| p.as_object_mut()) {
        props.remove("__finally_a_value_bot_auth");
        props.remove("__meido_auth");
        let keys: Vec<String> = props.keys().cloned().collect();
        for k in keys {
            if let Some(child) = props.get_mut(&k) {
                strip_auth_keys(child);
            }
        }
    }
    obj.remove("$schema");
    obj.remove("additionalProperties");
}

pub fn build_stream_body(
    project_id: &str,
    model: &str,
    system_prompt: &str,
    contents: &[Value],
    tools: &[ToolDefinition],
) -> Value {
    let mut request = json!({
        "contents": contents,
        "generationConfig": {
            "maxOutputTokens": 8192,
            "temperature": 1.0,
        },
    });
    if !system_prompt.trim().is_empty() {
        request["systemInstruction"] = json!({
            "parts": [{ "text": system_prompt }]
        });
    }
    let decls = tool_declarations(tools);
    if !decls.is_empty() {
        request["tools"] = json!([{ "functionDeclarations": decls }]);
    }
    json!({
        "project": project_id,
        "model": model,
        "userAgent": "antigravity",
        "requestId": format!("agent-{}", Uuid::new_v4()),
        "request": request,
    })
}

/// Convert Meido chat messages into Gemini `contents`.
pub fn messages_to_contents(messages: &[Message]) -> Vec<Value> {
    let mut tool_id_to_name = std::collections::HashMap::new();
    for msg in messages {
        if msg.role == "assistant" {
            if let MessageContent::Blocks(blocks) = &msg.content {
                for block in blocks {
                    if let ContentBlock::ToolUse { id, name, .. } = block {
                        tool_id_to_name.insert(id.clone(), name.clone());
                    }
                }
            }
        }
    }

    let mut contents = Vec::new();
    for msg in messages {
        match msg.role.as_str() {
            "user" => match &msg.content {
                MessageContent::Text(t) => {
                    if !t.trim().is_empty() {
                        contents.push(json!({
                            "role": "user",
                            "parts": [{ "text": t }]
                        }));
                    }
                }
                MessageContent::Blocks(blocks) => {
                    let mut parts = Vec::new();
                    for block in blocks {
                        match block {
                            ContentBlock::Text { text } => {
                                if !text.trim().is_empty() {
                                    parts.push(json!({ "text": text }));
                                }
                            }
                            ContentBlock::ToolResult {
                                tool_use_id,
                                content,
                                is_error,
                            } => {
                                let name = tool_id_to_name
                                    .get(tool_use_id)
                                    .cloned()
                                    .unwrap_or_else(|| "tool".into());
                                let mut response = json!({ "result": content });
                                if is_error.unwrap_or(false) {
                                    response = json!({ "error": content });
                                }
                                parts.push(json!({
                                    "functionResponse": {
                                        "name": name,
                                        "response": response,
                                    }
                                }));
                            }
                            _ => {}
                        }
                    }
                    if !parts.is_empty() {
                        contents.push(json!({ "role": "user", "parts": parts }));
                    }
                }
            },
            "assistant" => match &msg.content {
                MessageContent::Text(t) => {
                    if !t.trim().is_empty() {
                        contents.push(json!({
                            "role": "model",
                            "parts": [{ "text": t }]
                        }));
                    }
                }
                MessageContent::Blocks(blocks) => {
                    let mut parts = Vec::new();
                    for block in blocks {
                        match block {
                            ContentBlock::Text { text } => {
                                if !text.trim().is_empty() {
                                    parts.push(json!({ "text": text }));
                                }
                            }
                            ContentBlock::ToolUse {
                                name,
                                input,
                                thought_signature,
                                ..
                            } => {
                                let mut part = json!({
                                    "functionCall": {
                                        "name": name,
                                        "args": input,
                                    }
                                });
                                if let Some(sig) = thought_signature {
                                    if !sig.trim().is_empty() {
                                        part["thoughtSignature"] = json!(sig);
                                    }
                                }
                                parts.push(part);
                            }
                            _ => {}
                        }
                    }
                    if !parts.is_empty() {
                        contents.push(json!({ "role": "model", "parts": parts }));
                    }
                }
            },
            _ => {}
        }
    }
    contents
}

pub fn parse_sse_event_payload(data: &str) -> Option<Value> {
    let trimmed = data.trim();
    if trimmed.is_empty() || trimmed == "[DONE]" {
        return None;
    }
    serde_json::from_str(trimmed).ok()
}

pub fn accumulate_stream_payload(
    v: &Value,
    result: &mut StreamTurnResult,
    event_tx: Option<&UnboundedSender<AgentEvent>>,
) {
    // Cloud Code Assist wraps Gemini response under `response` or top-level.
    let response = v.get("response").unwrap_or(v);
    let Some(candidates) = response.get("candidates").and_then(|c| c.as_array()) else {
        return;
    };
    let Some(candidate) = candidates.first() else {
        return;
    };
    let Some(content) = candidate.get("content") else {
        return;
    };
    let Some(parts) = content.get("parts").and_then(|p| p.as_array()) else {
        return;
    };
    for part in parts {
        result.model_parts.push(part.clone());
        if let Some(text) = part.get("text").and_then(|t| t.as_str()) {
            let is_thought = part
                .get("thought")
                .and_then(|t| t.as_bool())
                .unwrap_or(false);
            if is_thought {
                continue;
            }
            if !text.is_empty() {
                result.text.push_str(text);
                if let Some(tx) = event_tx {
                    let _ = tx.send(AgentEvent::TextDelta {
                        delta: text.to_string(),
                    });
                }
            }
        }
        if let Some(fc) = part.get("functionCall") {
            if let Some(name) = fc.get("name").and_then(|n| n.as_str()) {
                let args = fc.get("args").cloned().unwrap_or_else(|| json!({}));
                let thought_signature = part
                    .get("thoughtSignature")
                    .or_else(|| fc.get("thoughtSignature"))
                    .and_then(|ts| ts.as_str())
                    .map(str::to_string);
                result.function_calls.push(StreamedFunctionCall {
                    name: name.to_string(),
                    args,
                    thought_signature,
                });
            }
        }
    }
}

pub fn map_http_error(status: u16, body: &str) -> StreamError {
    let clipped = if body.len() > 400 {
        format!("{}…", &body[..400])
    } else {
        body.to_string()
    };
    if status == 429 {
        StreamError::Quota(format!(
            "Antigravity quota or rate limit reached (HTTP 429). Wait and retry, or check your Antigravity plan. Detail: {clipped}"
        ))
    } else if status == 401 || status == 403 {
        StreamError::Unauthorized(format!(
            "Antigravity authorization failed (HTTP {status}). Reconnect under Persona → Engine. Detail: {clipped}"
        ))
    } else {
        StreamError::Other(format!("Antigravity stream HTTP {status}: {clipped}"))
    }
}

pub async fn stream_generate_content(
    http: &reqwest::Client,
    access_token: &str,
    body: &Value,
    event_tx: Option<&UnboundedSender<AgentEvent>>,
    cancel: Option<&Arc<AtomicBool>>,
    _context: &AgentRequestContext<'_>,
) -> Result<StreamTurnResult, StreamError> {
    let resp = http
        .post(STREAM_URL)
        .bearer_auth(access_token)
        .header("Content-Type", "application/json")
        .header("User-Agent", "meido-antigravity/1.0")
        .json(body)
        .send()
        .await
        .map_err(|e| StreamError::Other(format!("Antigravity stream request failed: {e}")))?;

    let status = resp.status();
    if !status.is_success() {
        let body = resp.text().await.unwrap_or_default();
        return Err(map_http_error(status.as_u16(), &body));
    }

    let mut parser = SseParser::default();
    let mut result = StreamTurnResult::default();
    let mut stream = resp.bytes_stream();
    while let Some(chunk) = stream.next().await {
        if cancel.map(|c| c.load(Ordering::Relaxed)).unwrap_or(false) {
            return Ok(result);
        }
        let bytes = chunk.map_err(|e| StreamError::Other(format!("stream read error: {e}")))?;
        let text = String::from_utf8_lossy(&bytes);
        for event in parser.push_chunk(&text) {
            if let Some(v) = parse_sse_event_payload(&event) {
                if let Some(err) = v.get("error") {
                    let msg = err
                        .get("message")
                        .and_then(|m| m.as_str())
                        .unwrap_or("Antigravity stream error");
                    let code = err.get("code").and_then(|c| c.as_u64()).unwrap_or(0);
                    return Err(map_http_error(code as u16, msg));
                }
                accumulate_stream_payload(&v, &mut result, event_tx);
            }
        }
    }
    for event in parser.finish() {
        if let Some(v) = parse_sse_event_payload(&event) {
            accumulate_stream_payload(&v, &mut result, event_tx);
        }
    }
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::claude::ToolDefinition;

    #[test]
    fn build_stream_body_includes_project_and_tools() {
        let tools = vec![ToolDefinition::new(
            "bash",
            "Run a shell command",
            json!({
                "type": "object",
                "properties": {
                    "command": { "type": "string" },
                    "__meido_auth": { "type": "object" }
                },
                "required": ["command"],
                "additionalProperties": false,
                "$schema": "http://json-schema.org/draft-07/schema#"
            }),
        )];
        let body = build_stream_body(
            "proj-123",
            "gemini-2.5-pro",
            "You are helpful.",
            &[json!({"role":"user","parts":[{"text":"hi"}]})],
            &tools,
        );
        assert_eq!(body["project"], "proj-123");
        assert_eq!(body["model"], "gemini-2.5-pro");
        assert_eq!(body["userAgent"], "antigravity");
        let decls = &body["request"]["tools"][0]["functionDeclarations"];
        assert_eq!(decls[0]["name"], "bash");
        let props = &decls[0]["parameters"]["properties"];
        assert!(props.get("__meido_auth").is_none());
        assert!(props.get("command").is_some());
    }

    #[test]
    fn parse_sse_text_and_tool_call() {
        let mut result = StreamTurnResult::default();
        let payload = json!({
            "response": {
                "candidates": [{
                    "content": {
                        "parts": [
                            { "text": "Hello " },
                            {
                                "functionCall": { "name": "bash", "args": { "command": "ls" } },
                                "thoughtSignature": "sig-1"
                            }
                        ]
                    }
                }]
            }
        });
        accumulate_stream_payload(&payload, &mut result, None);
        assert_eq!(result.text, "Hello ");
        assert_eq!(result.function_calls.len(), 1);
        assert_eq!(result.function_calls[0].name, "bash");
        assert_eq!(
            result.function_calls[0].thought_signature.as_deref(),
            Some("sig-1")
        );
    }

    #[test]
    fn map_429_is_quota() {
        let err = map_http_error(429, "RESOURCE_EXHAUSTED");
        assert!(matches!(err, StreamError::Quota(_)));
        assert!(err.to_string().contains("quota"));
    }

    #[test]
    fn messages_to_contents_handles_tool_roundtrip() {
        let messages = vec![
            Message {
                role: "user".into(),
                content: MessageContent::Text("list files".into()),
            },
            Message {
                role: "assistant".into(),
                content: MessageContent::Blocks(vec![ContentBlock::ToolUse {
                    id: "t1".into(),
                    name: "bash".into(),
                    input: json!({"command": "ls"}),
                    thought_signature: Some("sig".into()),
                }]),
            },
            Message {
                role: "user".into(),
                content: MessageContent::Blocks(vec![ContentBlock::ToolResult {
                    tool_use_id: "t1".into(),
                    content: "a.txt".into(),
                    is_error: Some(false),
                }]),
            },
        ];
        let contents = messages_to_contents(&messages);
        assert_eq!(contents.len(), 3);
        assert_eq!(contents[1]["role"], "model");
        assert_eq!(contents[2]["parts"][0]["functionResponse"]["name"], "bash");
    }
}
