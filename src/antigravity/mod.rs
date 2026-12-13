//! Native in-process Antigravity agent engine (Cloud Code Assist + Google OAuth).
//!
//! No sidecar: Rust streams SSE from `cloudcode-pa.googleapis.com` and runs
//! Meido's `ToolRegistry` + hooks in-process while consuming Antigravity quota.

pub mod client;
pub mod config;
pub mod oauth;
mod runner;

pub use config::{
    apply_persona_antigravity_model_override, AntigravityModelEntry, AntigravitySettings,
    ANTIGRAVITY_MODELS, DEFAULT_ANTIGRAVITY_MODEL,
};
pub use oauth::AntigravityOAuth;
pub use runner::run_antigravity_engine;
