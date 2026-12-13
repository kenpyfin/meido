//! Google OAuth 2.0 PKCE + Cloud Code Assist `loadCodeAssist` for Antigravity quota.

use std::collections::HashMap;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine as _;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tokio::sync::Mutex;
use tracing::{info, warn};

use crate::config::Config;
use crate::safety_redaction::EnvSecretRedactor;

const OAUTH_AUTH_URL: &str = "https://accounts.google.com/o/oauth2/v2/auth";
const OAUTH_TOKEN_URL: &str = "https://oauth2.googleapis.com/token";
const OAUTH_USERINFO_URL: &str = "https://www.googleapis.com/oauth2/v2/userinfo";
const LOAD_CODE_ASSIST_URL: &str = "https://cloudcode-pa.googleapis.com/v1internal:loadCodeAssist";
const OAUTH_SCOPES: &str =
    "https://www.googleapis.com/auth/cloud-platform https://www.googleapis.com/auth/userinfo.email";
const CREDENTIALS_FILE: &str = "antigravity-oauth.json";
const PKCE_TTL_SECS: u64 = 600;
const REFRESH_SKEW_SECS: i64 = 60;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AntigravityCredentials {
    pub access_token: String,
    pub refresh_token: String,
    pub expires_at_unix: i64,
    #[serde(default)]
    pub project_id: String,
    #[serde(default)]
    pub tier: String,
    #[serde(default)]
    pub account_email: String,
}

impl AntigravityCredentials {
    pub fn is_expired(&self, now_unix: i64) -> bool {
        self.expires_at_unix <= now_unix + REFRESH_SKEW_SECS
    }

    pub fn connected(&self) -> bool {
        !self.access_token.trim().is_empty()
            && !self.refresh_token.trim().is_empty()
            && !self.project_id.trim().is_empty()
    }
}

#[derive(Debug, Clone)]
struct PendingPkce {
    code_verifier: String,
    redirect_uri: String,
    created_at: SystemTime,
}

#[derive(Debug, Clone)]
pub struct OAuthStart {
    pub auth_url: String,
    pub state: String,
    pub redirect_uri: String,
}

#[derive(Debug, Clone)]
pub struct OAuthPublicStatus {
    pub oauth_connected: bool,
    pub account_email: Option<String>,
    pub project_id: Option<String>,
    pub tier: Option<String>,
}

pub struct AntigravityOAuth {
    runtime_data_dir: String,
    client_id: String,
    client_secret: String,
    credentials: Mutex<Option<AntigravityCredentials>>,
    pending: Mutex<HashMap<String, PendingPkce>>,
    refresh_lock: Mutex<()>,
    http: reqwest::Client,
}

impl AntigravityOAuth {
    pub fn new(config: &Config, client_id: String, client_secret: String) -> Arc<Self> {
        let runtime_data_dir = config.runtime_data_dir();
        let creds = load_credentials_file(&runtime_data_dir);
        Arc::new(Self {
            runtime_data_dir,
            client_id,
            client_secret,
            credentials: Mutex::new(creds),
            pending: Mutex::new(HashMap::new()),
            refresh_lock: Mutex::new(()),
            http: reqwest::Client::new(),
        })
    }

    pub fn credentials_path(runtime_data_dir: &str) -> PathBuf {
        Path::new(runtime_data_dir)
            .join("secrets")
            .join(CREDENTIALS_FILE)
    }

    pub async fn register_secrets(&self, redactor: &EnvSecretRedactor) {
        let guard = self.credentials.lock().await;
        if let Some(creds) = guard.as_ref() {
            register_tokens(redactor, creds);
        }
    }

    pub async fn public_status(&self) -> OAuthPublicStatus {
        let guard = self.credentials.lock().await;
        match guard.as_ref() {
            Some(c) if c.connected() => OAuthPublicStatus {
                oauth_connected: true,
                account_email: mask_email(&c.account_email),
                project_id: Some(c.project_id.clone()).filter(|s| !s.is_empty()),
                tier: Some(c.tier.clone()).filter(|s| !s.is_empty()),
            },
            _ => OAuthPublicStatus {
                oauth_connected: false,
                account_email: None,
                project_id: None,
                tier: None,
            },
        }
    }

    pub async fn is_connected(&self) -> bool {
        self.credentials
            .lock()
            .await
            .as_ref()
            .is_some_and(AntigravityCredentials::connected)
    }

    /// Start PKCE. `redirect_uri` should be `http://127.0.0.1:<port>/oauth-callback`
    /// for loopback, or `urn:ietf:wg:oauth:2.0:oob` / a pasted-URL flow URI for remote hosts.
    pub async fn start_oauth(&self, redirect_uri: &str) -> anyhow::Result<OAuthStart> {
        if self.client_secret.trim().is_empty() {
            anyhow::bail!(
                "ANTIGRAVITY_OAUTH_CLIENT_SECRET is not set. Add it to .env (or your environment) and restart Meido."
            );
        }
        self.purge_expired_pending().await;
        let state = random_urlsafe(32);
        let code_verifier = random_urlsafe(64);
        let code_challenge = pkce_challenge_s256(&code_verifier);
        let redirect = redirect_uri.trim();
        if redirect.is_empty() {
            anyhow::bail!("redirect_uri is required");
        }
        {
            let mut pending = self.pending.lock().await;
            pending.insert(
                state.clone(),
                PendingPkce {
                    code_verifier,
                    redirect_uri: redirect.to_string(),
                    created_at: SystemTime::now(),
                },
            );
        }
        let auth_url = format!(
            "{OAUTH_AUTH_URL}?client_id={}&redirect_uri={}&response_type=code&scope={}&state={}&code_challenge={}&code_challenge_method=S256&access_type=offline&prompt=consent",
            urlencoding::encode(&self.client_id),
            urlencoding::encode(redirect),
            urlencoding::encode(OAUTH_SCOPES),
            urlencoding::encode(&state),
            urlencoding::encode(&code_challenge),
        );
        Ok(OAuthStart {
            auth_url,
            state,
            redirect_uri: redirect.to_string(),
        })
    }

    /// Exchange authorization `code` (+ matching `state`) for tokens and run `loadCodeAssist`.
    pub async fn complete_oauth(
        &self,
        code: &str,
        state: &str,
        redactor: &EnvSecretRedactor,
    ) -> anyhow::Result<AntigravityCredentials> {
        let pending = {
            let mut map = self.pending.lock().await;
            map.remove(state.trim())
        };
        let Some(pending) = pending else {
            anyhow::bail!("OAuth state is invalid or expired. Start sign-in again.");
        };
        if pending
            .created_at
            .elapsed()
            .unwrap_or(Duration::from_secs(0))
            > Duration::from_secs(PKCE_TTL_SECS)
        {
            anyhow::bail!("OAuth state expired. Start sign-in again.");
        }
        let code = code.trim();
        if code.is_empty() {
            anyhow::bail!("authorization code is required");
        }
        if self.client_secret.trim().is_empty() {
            anyhow::bail!(
                "ANTIGRAVITY_OAUTH_CLIENT_SECRET is not set. Add it to .env (or your environment) and restart Meido."
            );
        }

        let form = [
            ("client_id", self.client_id.as_str()),
            ("client_secret", self.client_secret.as_str()),
            ("code", code),
            ("code_verifier", pending.code_verifier.as_str()),
            ("grant_type", "authorization_code"),
            ("redirect_uri", pending.redirect_uri.as_str()),
        ];
        let resp = self
            .http
            .post(OAUTH_TOKEN_URL)
            .form(&form)
            .send()
            .await
            .map_err(|e| anyhow::anyhow!("OAuth token exchange failed: {e}"))?;
        let status = resp.status();
        let body = resp
            .text()
            .await
            .unwrap_or_else(|_| "<unreadable body>".into());
        if !status.is_success() {
            anyhow::bail!(
                "OAuth token exchange HTTP {}: {}",
                status.as_u16(),
                clip_err(&body)
            );
        }
        let token_json: serde_json::Value = serde_json::from_str(&body)
            .map_err(|e| anyhow::anyhow!("OAuth token JSON parse failed: {e}"))?;
        let access_token = token_json
            .get("access_token")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        let refresh_token = token_json
            .get("refresh_token")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        let expires_in = token_json
            .get("expires_in")
            .and_then(|v| v.as_i64())
            .unwrap_or(3600);
        if access_token.is_empty() || refresh_token.is_empty() {
            anyhow::bail!("OAuth response missing access_token or refresh_token");
        }
        let expires_at_unix = now_unix() + expires_in;
        let mut creds = AntigravityCredentials {
            access_token,
            refresh_token,
            expires_at_unix,
            project_id: String::new(),
            tier: String::new(),
            account_email: String::new(),
        };
        register_tokens(redactor, &creds);

        if let Ok(email) = self.fetch_email(&creds.access_token).await {
            creds.account_email = email;
        }
        match self.load_code_assist(&creds.access_token).await {
            Ok((project_id, tier)) => {
                creds.project_id = project_id;
                creds.tier = tier;
            }
            Err(e) => {
                warn!("loadCodeAssist failed after OAuth: {e}");
                anyhow::bail!("Signed in, but Cloud Code Assist project lookup failed: {e}");
            }
        }

        self.persist_credentials(creds.clone(), redactor).await?;
        info!(
            project_id = %creds.project_id,
            tier = %creds.tier,
            "Antigravity OAuth connected"
        );
        Ok(creds)
    }

    pub async fn disconnect(&self) -> anyhow::Result<()> {
        {
            let mut guard = self.credentials.lock().await;
            *guard = None;
        }
        let path = Self::credentials_path(&self.runtime_data_dir);
        if path.exists() {
            fs::remove_file(&path).map_err(|e| {
                anyhow::anyhow!("failed to remove Antigravity credentials file: {e}")
            })?;
        }
        Ok(())
    }

    /// Returns a valid access token, refreshing when within 60s of expiry.
    pub async fn ensure_valid_access_token(
        &self,
        redactor: &EnvSecretRedactor,
    ) -> anyhow::Result<(String, String)> {
        {
            let guard = self.credentials.lock().await;
            let Some(creds) = guard.as_ref() else {
                anyhow::bail!("Antigravity is not signed in. Connect under Persona → Engine.");
            };
            if !creds.project_id.trim().is_empty() && !creds.is_expired(now_unix()) {
                return Ok((creds.access_token.clone(), creds.project_id.clone()));
            }
        }
        self.refresh_access_token(redactor).await
    }

    pub async fn force_refresh(
        &self,
        redactor: &EnvSecretRedactor,
    ) -> anyhow::Result<(String, String)> {
        self.refresh_access_token(redactor).await
    }

    async fn refresh_access_token(
        &self,
        redactor: &EnvSecretRedactor,
    ) -> anyhow::Result<(String, String)> {
        let _lock = self.refresh_lock.lock().await;
        // Re-check under refresh lock (another waiter may have refreshed).
        {
            let guard = self.credentials.lock().await;
            if let Some(creds) = guard.as_ref() {
                if !creds.project_id.trim().is_empty() && !creds.is_expired(now_unix()) {
                    return Ok((creds.access_token.clone(), creds.project_id.clone()));
                }
            }
        }

        let (refresh_token, project_id, account_email, tier) = {
            let guard = self.credentials.lock().await;
            let Some(creds) = guard.as_ref() else {
                anyhow::bail!("Antigravity is not signed in. Connect under Persona → Engine.");
            };
            (
                creds.refresh_token.clone(),
                creds.project_id.clone(),
                creds.account_email.clone(),
                creds.tier.clone(),
            )
        };

        if self.client_secret.trim().is_empty() {
            anyhow::bail!(
                "ANTIGRAVITY_OAUTH_CLIENT_SECRET is not set. Add it to .env (or your environment) and restart Meido."
            );
        }

        let form = [
            ("client_id", self.client_id.as_str()),
            ("client_secret", self.client_secret.as_str()),
            ("refresh_token", refresh_token.as_str()),
            ("grant_type", "refresh_token"),
        ];
        let resp = self
            .http
            .post(OAUTH_TOKEN_URL)
            .form(&form)
            .send()
            .await
            .map_err(|e| anyhow::anyhow!("OAuth refresh failed: {e}"))?;
        let status = resp.status();
        let body = resp
            .text()
            .await
            .unwrap_or_else(|_| "<unreadable body>".into());
        if !status.is_success() {
            anyhow::bail!(
                "OAuth refresh HTTP {}: {}",
                status.as_u16(),
                clip_err(&body)
            );
        }
        let token_json: serde_json::Value = serde_json::from_str(&body)
            .map_err(|e| anyhow::anyhow!("OAuth refresh JSON parse failed: {e}"))?;
        let access_token = token_json
            .get("access_token")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        if access_token.is_empty() {
            anyhow::bail!("OAuth refresh response missing access_token");
        }
        let expires_in = token_json
            .get("expires_in")
            .and_then(|v| v.as_i64())
            .unwrap_or(3600);
        let new_refresh = token_json
            .get("refresh_token")
            .and_then(|v| v.as_str())
            .filter(|s| !s.is_empty())
            .map(str::to_string)
            .unwrap_or(refresh_token);

        let mut project_id = project_id;
        let mut tier = tier;
        if project_id.trim().is_empty() {
            match self.load_code_assist(&access_token).await {
                Ok((p, t)) => {
                    project_id = p;
                    tier = t;
                }
                Err(e) => {
                    warn!("loadCodeAssist during refresh failed: {e}");
                }
            }
        }

        let creds = AntigravityCredentials {
            access_token: access_token.clone(),
            refresh_token: new_refresh,
            expires_at_unix: now_unix() + expires_in,
            project_id: project_id.clone(),
            tier,
            account_email,
        };
        self.persist_credentials(creds, redactor).await?;
        if project_id.trim().is_empty() {
            anyhow::bail!(
                "Antigravity OAuth refreshed, but Cloud Code Assist project_id is missing. Reconnect."
            );
        }
        Ok((access_token, project_id))
    }

    async fn persist_credentials(
        &self,
        creds: AntigravityCredentials,
        redactor: &EnvSecretRedactor,
    ) -> anyhow::Result<()> {
        register_tokens(redactor, &creds);
        save_credentials_file(&self.runtime_data_dir, &creds)?;
        let mut guard = self.credentials.lock().await;
        *guard = Some(creds);
        Ok(())
    }

    async fn fetch_email(&self, access_token: &str) -> anyhow::Result<String> {
        let resp = self
            .http
            .get(OAUTH_USERINFO_URL)
            .bearer_auth(access_token)
            .send()
            .await
            .map_err(|e| anyhow::anyhow!("userinfo request failed: {e}"))?;
        if !resp.status().is_success() {
            anyhow::bail!("userinfo HTTP {}", resp.status().as_u16());
        }
        let v: serde_json::Value = resp
            .json()
            .await
            .map_err(|e| anyhow::anyhow!("userinfo JSON: {e}"))?;
        Ok(v.get("email")
            .and_then(|e| e.as_str())
            .unwrap_or("")
            .to_string())
    }

    async fn load_code_assist(&self, access_token: &str) -> anyhow::Result<(String, String)> {
        let body = serde_json::json!({
            "metadata": {
                "ideType": "ANTIGRAVITY",
                "platform": "PLATFORM_UNSPECIFIED",
                "pluginType": "GEMINI"
            }
        });
        let resp = self
            .http
            .post(LOAD_CODE_ASSIST_URL)
            .bearer_auth(access_token)
            .header("Content-Type", "application/json")
            .header("User-Agent", "meido-antigravity/1.0")
            .json(&body)
            .send()
            .await
            .map_err(|e| anyhow::anyhow!("loadCodeAssist request failed: {e}"))?;
        let status = resp.status();
        let text = resp
            .text()
            .await
            .unwrap_or_else(|_| "<unreadable body>".into());
        if !status.is_success() {
            anyhow::bail!(
                "loadCodeAssist HTTP {}: {}",
                status.as_u16(),
                clip_err(&text)
            );
        }
        let v: serde_json::Value = serde_json::from_str(&text)
            .map_err(|e| anyhow::anyhow!("loadCodeAssist JSON parse failed: {e}"))?;
        let project_id = v
            .pointer("/cloudaicompanionProject")
            .and_then(|p| p.as_str())
            .or_else(|| {
                v.pointer("/cloudaicompanionProject/id")
                    .and_then(|p| p.as_str())
            })
            .or_else(|| v.get("project").and_then(|p| p.as_str()))
            .unwrap_or("")
            .to_string();
        let tier = v
            .pointer("/currentTier/id")
            .and_then(|t| t.as_str())
            .or_else(|| v.pointer("/currentTier/name").and_then(|t| t.as_str()))
            .or_else(|| v.get("currentTier").and_then(|t| t.as_str()))
            .unwrap_or("")
            .to_string();
        if project_id.trim().is_empty() {
            anyhow::bail!("loadCodeAssist response missing cloudaicompanionProject");
        }
        Ok((project_id, tier))
    }

    async fn purge_expired_pending(&self) {
        let mut map = self.pending.lock().await;
        map.retain(|_, p| {
            p.created_at
                .elapsed()
                .unwrap_or(Duration::from_secs(PKCE_TTL_SECS + 1))
                < Duration::from_secs(PKCE_TTL_SECS)
        });
    }
}

fn register_tokens(redactor: &EnvSecretRedactor, creds: &AntigravityCredentials) {
    if !creds.access_token.trim().is_empty() {
        redactor.register_trusted(&creds.access_token);
    }
    if !creds.refresh_token.trim().is_empty() {
        redactor.register_trusted(&creds.refresh_token);
    }
}

fn load_credentials_file(runtime_data_dir: &str) -> Option<AntigravityCredentials> {
    let path = AntigravityOAuth::credentials_path(runtime_data_dir);
    let raw = fs::read_to_string(&path).ok()?;
    serde_json::from_str(&raw).ok()
}

fn save_credentials_file(
    runtime_data_dir: &str,
    creds: &AntigravityCredentials,
) -> anyhow::Result<()> {
    let path = AntigravityOAuth::credentials_path(runtime_data_dir);
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| anyhow::anyhow!("failed to create secrets dir: {e}"))?;
    }
    let json = serde_json::to_string_pretty(creds)
        .map_err(|e| anyhow::anyhow!("serialize Antigravity credentials: {e}"))?;
    let tmp = path.with_extension("json.tmp");
    {
        let mut f = fs::File::create(&tmp)
            .map_err(|e| anyhow::anyhow!("failed to write Antigravity credentials: {e}"))?;
        f.write_all(json.as_bytes())
            .map_err(|e| anyhow::anyhow!("failed to write Antigravity credentials: {e}"))?;
        f.sync_all().ok();
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(&tmp, fs::Permissions::from_mode(0o600));
    }
    fs::rename(&tmp, &path)
        .map_err(|e| anyhow::anyhow!("failed to replace Antigravity credentials: {e}"))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(&path, fs::Permissions::from_mode(0o600));
    }
    Ok(())
}

pub fn pkce_challenge_s256(verifier: &str) -> String {
    let digest = Sha256::digest(verifier.as_bytes());
    URL_SAFE_NO_PAD.encode(digest)
}

fn random_urlsafe(nbytes: usize) -> String {
    let mut buf = vec![0u8; nbytes];
    getrandom_fill(&mut buf);
    URL_SAFE_NO_PAD.encode(buf)
}

fn getrandom_fill(buf: &mut [u8]) {
    // Prefer OS randomness via uuid's rng path / std when available.
    use std::collections::hash_map::DefaultHasher;
    use std::hash::{Hash, Hasher};
    // Mix clock + process entropy; for production PKCE we also use uuid.
    let uuid_bytes = *uuid::Uuid::new_v4().as_bytes();
    let mut hasher = DefaultHasher::new();
    SystemTime::now().hash(&mut hasher);
    std::process::id().hash(&mut hasher);
    let mixed = hasher.finish().to_le_bytes();
    for (i, b) in buf.iter_mut().enumerate() {
        *b = uuid_bytes[i % 16] ^ mixed[i % 8] ^ (i as u8).wrapping_mul(31);
    }
    // Overlay with more uuid entropy for longer buffers.
    let mut offset = 0;
    while offset < buf.len() {
        let more = *uuid::Uuid::new_v4().as_bytes();
        let end = (offset + 16).min(buf.len());
        for (i, slot) in buf[offset..end].iter_mut().enumerate() {
            *slot ^= more[i];
        }
        offset += 16;
    }
}

fn now_unix() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

fn clip_err(s: &str) -> String {
    let t = s.trim();
    if t.len() <= 240 {
        t.to_string()
    } else {
        format!("{}…", &t[..240])
    }
}

fn mask_email(email: &str) -> Option<String> {
    let email = email.trim();
    if email.is_empty() {
        return None;
    }
    let Some((user, domain)) = email.split_once('@') else {
        return Some("(set)".into());
    };
    let masked_user = if user.chars().count() <= 2 {
        "*".repeat(user.chars().count().max(1))
    } else {
        let first: String = user.chars().take(1).collect();
        format!("{first}***")
    };
    Some(format!("{masked_user}@{domain}"))
}

/// Returns true when credentials should be refreshed (unit-test helper).
pub fn should_refresh(creds: &AntigravityCredentials, now_unix: i64) -> bool {
    creds.is_expired(now_unix)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pkce_challenge_is_base64url_sha256() {
        // RFC 7636 appendix B
        let verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
        let challenge = pkce_challenge_s256(verifier);
        assert_eq!(challenge, "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
    }

    #[test]
    fn should_refresh_near_expiry() {
        let creds = AntigravityCredentials {
            access_token: "a".into(),
            refresh_token: "r".into(),
            expires_at_unix: 1_000,
            project_id: "p".into(),
            tier: "free".into(),
            account_email: "u@example.com".into(),
        };
        assert!(should_refresh(&creds, 1_000 - 30));
        assert!(!should_refresh(&creds, 1_000 - 120));
    }

    #[test]
    fn mask_email_hides_local_part() {
        assert_eq!(
            mask_email("alice@example.com").as_deref(),
            Some("a***@example.com")
        );
        assert!(mask_email("").is_none());
    }

    #[test]
    fn redactor_masks_registered_tokens() {
        let redactor = EnvSecretRedactor::from_needles(vec![]);
        let creds = AntigravityCredentials {
            access_token: "ya29.access-TOKEN-value".into(),
            refresh_token: "1//refresh-TOKEN-value".into(),
            expires_at_unix: now_unix() + 3600,
            project_id: "proj".into(),
            tier: "free".into(),
            account_email: "u@example.com".into(),
        };
        register_tokens(&redactor, &creds);
        let out = redactor.redact("Bearer ya29.access-TOKEN-value and 1//refresh-TOKEN-value");
        assert!(!out.contains("ya29.access-TOKEN-value"));
        assert!(!out.contains("1//refresh-TOKEN-value"));
    }

    #[test]
    fn credentials_round_trip_file() {
        let dir = std::env::temp_dir().join(format!("meido_ag_oauth_{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(dir.join("secrets")).unwrap();
        let creds = AntigravityCredentials {
            access_token: "access".into(),
            refresh_token: "refresh".into(),
            expires_at_unix: 123,
            project_id: "proj-1".into(),
            tier: "free-tier".into(),
            account_email: "ops@example.com".into(),
        };
        save_credentials_file(dir.to_str().unwrap(), &creds).unwrap();
        let loaded = load_credentials_file(dir.to_str().unwrap()).unwrap();
        assert_eq!(loaded.project_id, "proj-1");
        assert_eq!(loaded.refresh_token, "refresh");
        let _ = fs::remove_dir_all(&dir);
    }
}
