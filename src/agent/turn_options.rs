//! Per-turn model override and style/tone presets for on-demand composer selection.
//! These never mutate persona settings; they apply only for the current run.

use serde::{Deserialize, Serialize};

/// Optional model selection for one turn. Engine-specific fields are ignored when unused.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct TurnModelOverride {
    /// Classic / Cost routing provider id (e.g. `anthropic`, `openai`, `google`, `ollama`).
    #[serde(default)]
    pub provider: Option<String>,
    /// Model id for Classic, Cursor SDK, or Gemini ADK default model.
    #[serde(default)]
    pub model: Option<String>,
    /// Local provider base URL (Classic / Cost routing only).
    #[serde(default)]
    pub base_url: Option<String>,
    /// Cursor SDK model params as JSON array of `{id, value}` objects.
    #[serde(default)]
    pub model_params: Option<serde_json::Value>,
}

impl TurnModelOverride {
    pub fn model_trimmed(&self) -> Option<&str> {
        self.model
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
    }

    pub fn provider_trimmed(&self) -> Option<&str> {
        self.provider
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
    }

    pub fn base_url_trimmed(&self) -> Option<&str> {
        self.base_url
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
    }

    pub fn cursor_model_params_json(&self) -> Option<String> {
        let value = self.model_params.as_ref()?;
        if value.is_null() {
            return None;
        }
        if let Some(arr) = value.as_array() {
            if arr.is_empty() {
                return None;
            }
        }
        Some(value.to_string())
    }

    pub fn is_empty(&self) -> bool {
        self.model_trimmed().is_none()
            && self.provider_trimmed().is_none()
            && self.base_url_trimmed().is_none()
            && self.cursor_model_params_json().is_none()
    }
}

/// Curated reply style for one turn. Unknown values map to [`TurnStyle::Default`].
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TurnStyle {
    #[default]
    Default,
    Plan,
    Rewrite,
    Concise,
    Thorough,
}

impl TurnStyle {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Default => "default",
            Self::Plan => "plan",
            Self::Rewrite => "rewrite",
            Self::Concise => "concise",
            Self::Thorough => "thorough",
        }
    }

    pub fn parse(raw: Option<&str>) -> Self {
        match raw.map(str::trim).filter(|s| !s.is_empty()) {
            Some("plan") => Self::Plan,
            Some("rewrite") => Self::Rewrite,
            Some("concise") => Self::Concise,
            Some("thorough") => Self::Thorough,
            Some("default") | None => Self::Default,
            Some(_) => Self::Default,
        }
    }

    /// System-prompt directive for non-default styles. `Default` returns `None`.
    pub fn system_directive(self) -> Option<&'static str> {
        match self {
            Self::Default => None,
            Self::Plan => Some(
                "[turn_style]\n\
Style for this turn: Plan.\n\
Produce a clear, structured, actionable plan before making changes. \
Do not edit files or run mutating actions unless the user explicitly asks you to execute.\n\
[/turn_style]",
            ),
            Self::Rewrite => Some(
                "[turn_style]\n\
Style for this turn: Rewrite.\n\
Focus on rewriting or polishing the user's text while preserving meaning, intent, and language. \
Do not add unrelated tasks or answer as if the rewrite were a question about something else.\n\
[/turn_style]",
            ),
            Self::Concise => Some(
                "[turn_style]\n\
Style for this turn: Concise.\n\
Keep the response brief, direct, and free of filler. Prefer short paragraphs and bullets.\n\
[/turn_style]",
            ),
            Self::Thorough => Some(
                "[turn_style]\n\
Style for this turn: Thorough.\n\
Provide step-by-step reasoning, edge cases, and complete detail. Do not skip important caveats.\n\
[/turn_style]",
            ),
        }
    }
}

/// Append a turn-style directive to a system prompt when a non-default style is set.
pub fn append_turn_style_directive(system_prompt: &str, style: TurnStyle) -> String {
    match style.system_directive() {
        None => system_prompt.to_string(),
        Some(directive) => {
            if system_prompt.trim().is_empty() {
                directive.to_string()
            } else {
                format!("{}\n\n{}", system_prompt.trim_end(), directive)
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn turn_style_parse_known_and_unknown() {
        assert_eq!(TurnStyle::parse(Some("plan")), TurnStyle::Plan);
        assert_eq!(TurnStyle::parse(Some("REWRITE")), TurnStyle::Default);
        assert_eq!(TurnStyle::parse(Some("rewrite")), TurnStyle::Rewrite);
        assert_eq!(TurnStyle::parse(Some("concise")), TurnStyle::Concise);
        assert_eq!(TurnStyle::parse(Some("thorough")), TurnStyle::Thorough);
        assert_eq!(TurnStyle::parse(Some("default")), TurnStyle::Default);
        assert_eq!(TurnStyle::parse(Some("nope")), TurnStyle::Default);
        assert_eq!(TurnStyle::parse(None), TurnStyle::Default);
        assert_eq!(TurnStyle::parse(Some("  ")), TurnStyle::Default);
    }

    #[test]
    fn turn_style_directive_only_for_non_default() {
        assert!(TurnStyle::Default.system_directive().is_none());
        let plan = TurnStyle::Plan.system_directive().unwrap();
        assert!(plan.contains("[turn_style]"));
        assert!(plan.contains("Plan"));
        let out = append_turn_style_directive("base prompt", TurnStyle::Concise);
        assert!(out.starts_with("base prompt"));
        assert!(out.contains("Concise"));
        assert_eq!(
            append_turn_style_directive("base", TurnStyle::Default),
            "base"
        );
    }

    #[test]
    fn turn_model_override_empty_and_params() {
        let empty = TurnModelOverride::default();
        assert!(empty.is_empty());
        let with_model = TurnModelOverride {
            model: Some("gpt-4.1".into()),
            ..Default::default()
        };
        assert!(!with_model.is_empty());
        assert_eq!(with_model.model_trimmed(), Some("gpt-4.1"));
        let with_params = TurnModelOverride {
            model: Some("composer-1".into()),
            model_params: Some(serde_json::json!([{"id": "thinking", "value": "high"}])),
            ..Default::default()
        };
        assert!(with_params
            .cursor_model_params_json()
            .unwrap()
            .contains("thinking"));
        let empty_arr = TurnModelOverride {
            model_params: Some(serde_json::json!([])),
            ..Default::default()
        };
        assert!(empty_arr.cursor_model_params_json().is_none());
    }
}
