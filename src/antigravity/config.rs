//! Antigravity engine settings (default model, OAuth client overrides).

use crate::config::Config;
use crate::db::Database;
use crate::error::FinallyAValueBotError;

pub const APP_SETTING_ANTIGRAVITY_DEFAULT_MODEL: &str = "ANTIGRAVITY_DEFAULT_MODEL";
pub const APP_SETTING_ANTIGRAVITY_MAX_ITERATIONS: &str = "ANTIGRAVITY_MAX_ITERATIONS";

pub const DEFAULT_ANTIGRAVITY_MODEL: &str = "gemini-2.5-pro";
pub const DEFAULT_MAX_AGENT_ITERATIONS: usize = 40;

/// Public Gemini CLI / Cloud Code installed-app OAuth client ID (overridable via env).
/// Set `ANTIGRAVITY_OAUTH_CLIENT_SECRET` in `.env` or the environment.
pub const DEFAULT_OAUTH_CLIENT_ID: &str =
    "681255809395-oo8ft2oprdrnp9e3aqf6av3hmdib135j.apps.googleusercontent.com";

#[derive(Debug, Clone, Copy)]
pub struct AntigravityModelEntry {
    pub id: &'static str,
    pub display_name: &'static str,
}

/// Curated Antigravity / Cloud Code Assist model catalog.
pub const ANTIGRAVITY_MODELS: &[AntigravityModelEntry] = &[
    AntigravityModelEntry {
        id: "gemini-2.5-pro",
        display_name: "Gemini 2.5 Pro",
    },
    AntigravityModelEntry {
        id: "gemini-2.5-flash",
        display_name: "Gemini 2.5 Flash",
    },
    AntigravityModelEntry {
        id: "gemini-3-pro-preview",
        display_name: "Gemini 3 Pro (preview)",
    },
    AntigravityModelEntry {
        id: "gemini-3-flash-preview",
        display_name: "Gemini 3 Flash (preview)",
    },
    AntigravityModelEntry {
        id: "claude-sonnet-4-5",
        display_name: "Claude Sonnet 4.5 (Antigravity)",
    },
    AntigravityModelEntry {
        id: "claude-opus-4-5",
        display_name: "Claude Opus 4.5 (Antigravity)",
    },
];

#[derive(Debug, Clone)]
pub struct AntigravitySettings {
    pub default_model: String,
    pub max_iterations: usize,
    pub oauth_client_id: String,
    pub oauth_client_secret: String,
}

impl AntigravitySettings {
    pub fn from_env(config: &Config) -> Self {
        let _ = config;
        let client_id = std::env::var("ANTIGRAVITY_OAUTH_CLIENT_ID")
            .ok()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| DEFAULT_OAUTH_CLIENT_ID.to_string());
        let client_secret = std::env::var("ANTIGRAVITY_OAUTH_CLIENT_SECRET")
            .ok()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_default();
        Self {
            default_model: DEFAULT_ANTIGRAVITY_MODEL.to_string(),
            max_iterations: DEFAULT_MAX_AGENT_ITERATIONS,
            oauth_client_id: client_id,
            oauth_client_secret: client_secret,
        }
    }

    pub fn engine_ready(&self, oauth_connected: bool) -> bool {
        oauth_connected && !self.default_model.trim().is_empty()
    }
}

pub fn apply_persona_antigravity_model_override(
    mut settings: AntigravitySettings,
    model: Option<&str>,
) -> AntigravitySettings {
    if let Some(m) = model.map(str::trim).filter(|s| !s.is_empty()) {
        settings.default_model = m.to_string();
    }
    settings
}

pub fn load_from_db(
    db: &Database,
    config: &Config,
) -> Result<AntigravitySettings, FinallyAValueBotError> {
    let mut settings = AntigravitySettings::from_env(config);
    let rows = db.list_app_settings()?;
    for s in rows {
        if s.key
            .eq_ignore_ascii_case(APP_SETTING_ANTIGRAVITY_DEFAULT_MODEL)
        {
            let v = s.value.trim();
            if !v.is_empty() {
                settings.default_model = v.to_string();
            }
        } else if s
            .key
            .eq_ignore_ascii_case(APP_SETTING_ANTIGRAVITY_MAX_ITERATIONS)
        {
            if let Ok(n) = s.value.trim().parse::<usize>() {
                if n > 0 {
                    settings.max_iterations = n.min(200);
                }
            }
        }
    }
    Ok(settings)
}

pub fn persist_default_model(db: &Database, model: &str) -> Result<(), FinallyAValueBotError> {
    let v = model.trim();
    if v.is_empty() {
        return Err(FinallyAValueBotError::Config(
            "ANTIGRAVITY_DEFAULT_MODEL must not be empty".into(),
        ));
    }
    db.set_app_setting(APP_SETTING_ANTIGRAVITY_DEFAULT_MODEL, v)
}

pub fn persist_max_iterations(db: &Database, max: usize) -> Result<(), FinallyAValueBotError> {
    if max == 0 {
        return Err(FinallyAValueBotError::Config(
            "ANTIGRAVITY_MAX_ITERATIONS must be >= 1".into(),
        ));
    }
    db.set_app_setting(
        APP_SETTING_ANTIGRAVITY_MAX_ITERATIONS,
        &max.min(200).to_string(),
    )
}

pub fn catalog_models_json() -> Vec<serde_json::Value> {
    ANTIGRAVITY_MODELS
        .iter()
        .map(|m| {
            serde_json::json!({
                "id": m.id,
                "display_name": m.display_name,
            })
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn apply_persona_override_replaces_model() {
        let base = AntigravitySettings {
            default_model: "gemini-2.5-pro".into(),
            max_iterations: 40,
            oauth_client_id: "id".into(),
            oauth_client_secret: "secret".into(),
        };
        let next = apply_persona_antigravity_model_override(base, Some("gemini-2.5-flash"));
        assert_eq!(next.default_model, "gemini-2.5-flash");
    }

    #[test]
    fn catalog_includes_default() {
        assert!(ANTIGRAVITY_MODELS
            .iter()
            .any(|m| m.id == DEFAULT_ANTIGRAVITY_MODEL));
    }
}
