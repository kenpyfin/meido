//! Interactive Canvas mini-apps for the web Canvas Rail.

use std::sync::Arc;

use async_trait::async_trait;
use serde_json::json;

use crate::claude::ToolDefinition;
use crate::db::Database;
use crate::db::{call_blocking, PersonaCanvas};

use super::{auth_context_from_input, schema_object, Tool, ToolResult};

pub struct CanvasAppTool {
    db: Arc<Database>,
}

impl CanvasAppTool {
    pub fn new(db: Arc<Database>) -> Self {
        Self { db }
    }
}

fn canvas_to_tool_json(canvas: &PersonaCanvas) -> serde_json::Value {
    let state =
        serde_json::from_str::<serde_json::Value>(&canvas.state_json).unwrap_or_else(|_| json!({}));
    json!({
        "id": canvas.id,
        "session_id": canvas.session_id,
        "title": canvas.title,
        "kind": canvas.kind,
        "html": canvas.html,
        "state_json": state,
        "pinned": canvas.pinned,
        "version": canvas.version,
        "created_at": canvas.created_at,
        "updated_at": canvas.updated_at,
    })
}

fn require_string<'a>(input: &'a serde_json::Value, key: &str) -> Result<&'a str, ToolResult> {
    match input.get(key).and_then(|v| v.as_str()) {
        Some(s) if !s.trim().is_empty() => Ok(s),
        _ => Err(ToolResult::error(format!("Missing or empty '{key}'"))),
    }
}

#[async_trait]
impl Tool for CanvasAppTool {
    fn name(&self) -> &str {
        "canvas_app"
    }

    fn definition(&self) -> ToolDefinition {
        ToolDefinition::new(
            "canvas_app",
            "Create or update an interactive HTML mini-app in the web Canvas Rail beside the chat. Use for dashboards, comparison tables, forms, checklists, calculators, and visualizers when the user benefits from clicking/filtering instead of reading long text. Mini-apps run sandboxed with no network; use the injected window.meido bridge and local helpers (charts/tables/theme) — never external CDN scripts. Actions: create, update, patch_state, list, get, delete.",
            schema_object(
                json!({
                    "action": {
                        "type": "string",
                        "description": "create | update | patch_state | list | get | delete"
                    },
                    "canvas_id": {
                        "type": "string",
                        "description": "Required for update, patch_state, get, delete"
                    },
                    "title": {
                        "type": "string",
                        "description": "Short title shown in the Canvas Rail switcher"
                    },
                    "kind": {
                        "type": "string",
                        "description": "Optional label (default html), e.g. dashboard, form, table"
                    },
                    "html": {
                        "type": "string",
                        "description": "Self-contained HTML/CSS/JS body or document for create/update. Prefer vanilla HTML + window.meido + local helpers."
                    },
                    "state_json": {
                        "description": "JSON object/array persisted for the mini-app (create/update/patch_state)"
                    }
                }),
                &["action"],
            ),
        )
    }

    async fn execute(&self, input: serde_json::Value) -> ToolResult {
        let auth = match auth_context_from_input(&input) {
            Some(a) => a,
            None => {
                return ToolResult::error("Missing auth context (__meido_auth)".into())
                    .with_error_type("auth_required");
            }
        };
        if auth.caller_persona_id <= 0 {
            return ToolResult::error("canvas_app requires a persona context".into());
        }

        let action = match require_string(&input, "action") {
            Ok(s) => s.trim().to_ascii_lowercase(),
            Err(e) => return e,
        };
        let chat_id = auth.caller_chat_id;
        let persona_id = auth.caller_persona_id;
        let session_id = auth.chat_session_id();

        match action.as_str() {
            "list" => {
                let session_for_db = session_id.clone();
                match call_blocking(self.db.clone(), move |db| {
                    db.list_persona_canvases(chat_id, persona_id, session_for_db.as_deref())
                })
                .await
                {
                    Ok(items) => {
                        let list: Vec<_> = items.iter().map(canvas_to_tool_json).collect();
                        ToolResult::success(
                            serde_json::to_string_pretty(&json!({
                                "ok": true,
                                "count": list.len(),
                                "canvases": list,
                            }))
                            .unwrap_or_else(|_| "{\"ok\":true,\"canvases\":[]}".into()),
                        )
                    }
                    Err(e) => ToolResult::error(format!("Failed to list canvases: {e}")),
                }
            }
            "get" => {
                let canvas_id = match require_string(&input, "canvas_id") {
                    Ok(s) => s.trim().to_string(),
                    Err(e) => return e,
                };
                match call_blocking(self.db.clone(), move |db| {
                    db.get_persona_canvas(chat_id, persona_id, &canvas_id)
                })
                .await
                {
                    Ok(Some(canvas)) => ToolResult::success(
                        serde_json::to_string_pretty(&json!({
                            "ok": true,
                            "canvas": canvas_to_tool_json(&canvas),
                        }))
                        .unwrap_or_else(|_| "{\"ok\":true}".into()),
                    ),
                    Ok(None) => ToolResult::error("canvas not found".into()),
                    Err(e) => ToolResult::error(format!("Failed to get canvas: {e}")),
                }
            }
            "create" => {
                let html = match require_string(&input, "html") {
                    Ok(s) => s.to_string(),
                    Err(e) => return e,
                };
                let title = input
                    .get("title")
                    .and_then(|v| v.as_str())
                    .unwrap_or("Untitled canvas");
                let kind = input.get("kind").and_then(|v| v.as_str()).unwrap_or("html");
                let state_json = match input.get("state_json") {
                    Some(v) if !v.is_null() => {
                        serde_json::to_string(v).unwrap_or_else(|_| "{}".to_string())
                    }
                    _ => "{}".to_string(),
                };
                let session_for_db = session_id.clone();
                let title = title.to_string();
                let kind = kind.to_string();
                match call_blocking(self.db.clone(), move |db| {
                    db.create_persona_canvas(
                        chat_id,
                        persona_id,
                        session_for_db.as_deref(),
                        &title,
                        &kind,
                        &html,
                        &state_json,
                    )
                })
                .await
                {
                    Ok(canvas) => ToolResult::success(format!(
                        "Created canvas `{}` (id={}, version={}). It appears in the Canvas Rail. Tell the user briefly what they can do in it.",
                        canvas.title, canvas.id, canvas.version
                    )),
                    Err(e) => ToolResult::error(format!("Failed to create canvas: {e}")),
                }
            }
            "update" => {
                let canvas_id = match require_string(&input, "canvas_id") {
                    Ok(s) => s.trim().to_string(),
                    Err(e) => return e,
                };
                let html = match require_string(&input, "html") {
                    Ok(s) => s.to_string(),
                    Err(e) => return e,
                };
                let title = input
                    .get("title")
                    .and_then(|v| v.as_str())
                    .map(str::to_string);
                let kind = input
                    .get("kind")
                    .and_then(|v| v.as_str())
                    .map(str::to_string);
                let state_json = match input.get("state_json") {
                    Some(v) if !v.is_null() => {
                        Some(serde_json::to_string(v).unwrap_or_else(|_| "{}".to_string()))
                    }
                    _ => None,
                };
                match call_blocking(self.db.clone(), move |db| {
                    db.update_persona_canvas_html(
                        chat_id,
                        persona_id,
                        &canvas_id,
                        &html,
                        title.as_deref(),
                        kind.as_deref(),
                        state_json.as_deref(),
                    )
                })
                .await
                {
                    Ok(canvas) => ToolResult::success(format!(
                        "Updated canvas `{}` (id={}, version={}).",
                        canvas.title, canvas.id, canvas.version
                    )),
                    Err(e) => ToolResult::error(format!("Failed to update canvas: {e}")),
                }
            }
            "patch_state" => {
                let canvas_id = match require_string(&input, "canvas_id") {
                    Ok(s) => s.trim().to_string(),
                    Err(e) => return e,
                };
                let state_json = match input.get("state_json") {
                    Some(v) if !v.is_null() => {
                        serde_json::to_string(v).unwrap_or_else(|_| "{}".to_string())
                    }
                    _ => {
                        return ToolResult::error("Missing 'state_json' for patch_state".into());
                    }
                };
                match call_blocking(self.db.clone(), move |db| {
                    db.patch_persona_canvas_state(chat_id, persona_id, &canvas_id, &state_json)
                })
                .await
                {
                    Ok(canvas) => ToolResult::success(format!(
                        "Patched state for canvas `{}` (id={}). version unchanged at {}.",
                        canvas.title, canvas.id, canvas.version
                    )),
                    Err(e) => ToolResult::error(format!("Failed to patch canvas state: {e}")),
                }
            }
            "delete" => {
                let canvas_id = match require_string(&input, "canvas_id") {
                    Ok(s) => s.trim().to_string(),
                    Err(e) => return e,
                };
                let canvas_id_for_msg = canvas_id.clone();
                match call_blocking(self.db.clone(), move |db| {
                    db.delete_persona_canvas(chat_id, persona_id, &canvas_id)
                })
                .await
                {
                    Ok(true) => {
                        ToolResult::success(format!("Deleted canvas `{canvas_id_for_msg}`."))
                    }
                    Ok(false) => ToolResult::error("canvas not found".into()),
                    Err(e) => ToolResult::error(format!("Failed to delete canvas: {e}")),
                }
            }
            other => ToolResult::error(format!(
                "Unknown action '{other}'. Use create, update, patch_state, list, get, or delete."
            )),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn auth_input(chat_id: i64, persona_id: i64, session_id: Option<&str>) -> serde_json::Value {
        let mut auth = json!({
            "caller_channel": "web",
            "caller_chat_id": chat_id,
            "caller_persona_id": persona_id,
            "control_chat_ids": [],
            "is_scheduled_task": false
        });
        if let Some(sid) = session_id {
            auth["session_id"] = json!(sid);
        }
        json!({ "__meido_auth": auth })
    }

    fn test_db() -> (Arc<Database>, std::path::PathBuf) {
        let dir = std::env::temp_dir().join(format!("meido_canvas_{}", uuid::Uuid::new_v4()));
        let db = Arc::new(Database::new(dir.to_str().unwrap()).unwrap());
        (db, dir)
    }

    #[tokio::test]
    async fn test_canvas_app_create_list_get_update_patch_delete() {
        let (db, dir) = test_db();
        db.upsert_chat(9, None, "web").unwrap();
        let pid = db.get_or_create_default_persona(9).unwrap();
        let tool = CanvasAppTool::new(db.clone());

        let mut create = auth_input(9, pid, None);
        create["action"] = json!("create");
        create["title"] = json!("Scorer");
        create["html"] = json!("<button id='go'>Go</button>");
        create["state_json"] = json!({"score": 1});
        let result = tool.execute(create).await;
        assert!(!result.is_error, "{}", result.content);

        let mut list = auth_input(9, pid, None);
        list["action"] = json!("list");
        let listed = tool.execute(list).await;
        assert!(!listed.is_error, "{}", listed.content);
        assert!(listed.content.contains("Scorer"));

        let canvases = db.list_persona_canvases(9, pid, None).unwrap();
        assert_eq!(canvases.len(), 1);
        let id = canvases[0].id.clone();

        let mut get = auth_input(9, pid, None);
        get["action"] = json!("get");
        get["canvas_id"] = json!(id);
        let got = tool.execute(get).await;
        assert!(!got.is_error, "{}", got.content);
        assert!(got.content.contains("Scorer"));

        let mut update = auth_input(9, pid, None);
        update["action"] = json!("update");
        update["canvas_id"] = json!(id);
        update["html"] = json!("<button id='go'>Updated</button>");
        update["title"] = json!("Scorer v2");
        let updated = tool.execute(update).await;
        assert!(!updated.is_error, "{}", updated.content);

        let after_update = db.get_persona_canvas(9, pid, &id).unwrap().unwrap();
        assert_eq!(after_update.title, "Scorer v2");
        assert_eq!(after_update.version, 2);

        let mut patch = auth_input(9, pid, None);
        patch["action"] = json!("patch_state");
        patch["canvas_id"] = json!(id);
        patch["state_json"] = json!({"score": 9});
        let patched = tool.execute(patch).await;
        assert!(!patched.is_error, "{}", patched.content);
        let after_patch = db.get_persona_canvas(9, pid, &id).unwrap().unwrap();
        assert_eq!(after_patch.version, 2);
        assert!(after_patch.state_json.contains("9"));

        let mut other_session = auth_input(9, pid, Some("sess-a"));
        other_session["action"] = json!("create");
        other_session["title"] = json!("Session only");
        other_session["html"] = json!("<p>hi</p>");
        let session_create = tool.execute(other_session).await;
        assert!(!session_create.is_error, "{}", session_create.content);
        assert_eq!(db.list_persona_canvases(9, pid, None).unwrap().len(), 1);
        assert_eq!(
            db.list_persona_canvases(9, pid, Some("sess-a"))
                .unwrap()
                .len(),
            1
        );

        let mut delete = auth_input(9, pid, None);
        delete["action"] = json!("delete");
        delete["canvas_id"] = json!(id);
        let deleted = tool.execute(delete).await;
        assert!(!deleted.is_error, "{}", deleted.content);
        assert!(db.get_persona_canvas(9, pid, &id).unwrap().is_none());

        let _ = std::fs::remove_dir_all(dir);
    }

    #[tokio::test]
    async fn test_canvas_app_requires_auth() {
        let (db, dir) = test_db();
        let tool = CanvasAppTool::new(db);
        let result = tool
            .execute(json!({
                "action": "list"
            }))
            .await;
        assert!(result.is_error);
        let _ = std::fs::remove_dir_all(dir);
    }
}
