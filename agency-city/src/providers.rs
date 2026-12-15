use crate::agents::AgentDef;
use crate::config::{Config, ConfigAgent};
use crate::credentials;
use crate::events::Event;
use crate::sim::Attachment;
use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use tokio::process::Command;
use tokio::sync::broadcast::Sender;

#[derive(Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ModelRef {
    pub provider_id: String,
    pub model_id: String,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelInfo {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub context_window: Option<u64>,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ByokProvider {
    pub id: String,
    /// "openai" | "anthropic" | "gemini"
    pub kind: String,
    pub name: String,
    pub base_url: String,
    #[serde(default)]
    pub model_id: String,
    #[serde(default)]
    pub api_version: String,
    #[serde(default)]
    pub custom_headers: BTreeMap<String, String>,
    #[serde(default)]
    pub verified: bool,
    #[serde(default)]
    pub last_error: String,
    #[serde(default)]
    pub models: Vec<ModelInfo>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ByokProviderView {
    pub id: String,
    pub kind: String,
    pub name: String,
    pub base_url: String,
    pub model_id: String,
    pub api_version: String,
    pub custom_headers: BTreeMap<String, String>,
    pub verified: bool,
    pub last_error: String,
    pub models: Vec<ModelInfo>,
    pub has_key: bool,
    pub key_hint: String,
}

#[derive(Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct CodingAgentRecord {
    pub id: String,
    #[serde(default)]
    pub api_verified: bool,
    #[serde(default)]
    pub cli_authenticated: bool,
    #[serde(default)]
    pub selected_model: String,
    #[serde(default)]
    pub last_error: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CodingAgentView {
    pub id: String,
    pub name: String,
    pub description: String,
    pub auth_method: String,
    pub docs_url: String,
    pub cli_binary: String,
    pub cli_installed: bool,
    pub cli_version: String,
    pub install_hint: String,
    pub account_authenticated: bool,
    pub model_api_access: bool,
    pub coding_execution_access: bool,
    pub has_key: bool,
    pub key_hint: String,
    pub selected_model: String,
    pub available_models: Vec<ModelInfo>,
    pub status_note: String,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FreeModelInfo {
    pub provider_id: String,
    pub provider_name: String,
    pub model_id: String,
    pub name: String,
    #[serde(default)]
    pub capabilities: Vec<String>,
    #[serde(default)]
    pub context_window: Option<u64>,
    #[serde(default)]
    pub rate_limits: String,
    #[serde(default)]
    pub base_url: String,
    #[serde(default)]
    pub requires_key: bool,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProvidersConfig {
    /// "simulation" | "byok" | "coding_agent" | "free_only"
    #[serde(default = "default_mode")]
    pub mode: String,
    #[serde(default)]
    pub free_only: bool,
    #[serde(default)]
    pub default_model: Option<ModelRef>,
    #[serde(default)]
    pub agent_models: BTreeMap<String, ModelRef>,
    #[serde(default)]
    pub byok: Vec<ByokProvider>,
    #[serde(default)]
    pub coding_agents: BTreeMap<String, CodingAgentRecord>,
    #[serde(default)]
    pub free_catalog: Vec<FreeModelInfo>,
    #[serde(default)]
    pub free_catalog_updated_at: u64,
}

fn default_mode() -> String {
    "simulation".to_string()
}

impl Default for ProvidersConfig {
    fn default() -> Self {
        Self {
            mode: default_mode(),
            free_only: false,
            default_model: None,
            agent_models: BTreeMap::new(),
            byok: Vec::new(),
            coding_agents: BTreeMap::new(),
            free_catalog: Vec::new(),
            free_catalog_updated_at: 0,
        }
    }
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProvidersView {
    pub mode: String,
    pub free_only: bool,
    pub default_model: Option<ModelRef>,
    pub agent_models: BTreeMap<String, ModelRef>,
    pub byok: Vec<ByokProviderView>,
    pub coding_agents: Vec<CodingAgentView>,
    pub free_catalog: Vec<FreeModelInfo>,
    pub free_catalog_updated_at: u64,
    pub active_summary: String,
}

pub fn path(data_dir: &Path) -> PathBuf {
    data_dir.join("providers.json")
}

pub fn load(data_dir: &Path) -> ProvidersConfig {
    let mut cfg: ProvidersConfig = std::fs::read_to_string(path(data_dir))
        .ok()
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default();
    seed_from_env(&mut cfg);
    cfg
}

pub fn save(data_dir: &Path, cfg: &ProvidersConfig) -> std::io::Result<()> {
    let json = serde_json::to_string_pretty(cfg)?;
    std::fs::write(path(data_dir), json)
}

fn secret_key_for_byok(id: &str) -> String {
    format!("byok:{id}")
}

fn env_fallback_for_byok(p: &ByokProvider) -> Option<String> {
    if let Some(v) = credentials::get_secret(&secret_key_for_byok(&p.id)) {
        return Some(v);
    }
    match p.id.as_str() {
        "env-openai" => credentials::get_secret("OPENAI_API_KEY"),
        "env-anthropic" => credentials::get_secret("ANTHROPIC_API_KEY"),
        "env-gemini" => credentials::get_secret("GEMINI_API_KEY"),
        _ => None,
    }
}

pub fn get_byok_secret(p: &ByokProvider) -> Option<String> {
    env_fallback_for_byok(p)
}

pub fn set_byok_secret(id: &str, key: &str) -> Result<(), String> {
    credentials::set_secret(&secret_key_for_byok(id), key)
}

pub fn delete_byok_secret(id: &str) -> Result<(), String> {
    credentials::delete_secret(&secret_key_for_byok(id))
}

fn coding_agent_secret_key(id: &str) -> String {
    format!("coding:{id}")
}

pub fn get_coding_agent_secret(id: &str) -> Option<String> {
    if let Some(v) = credentials::get_secret(&coding_agent_secret_key(id)) {
        return Some(v);
    }
    match id {
        "kilocode" => credentials::get_secret("KILOCODE_API_KEY"),
        "opencode" => credentials::get_secret("OPENCODE_API_KEY"),
        "minimax" => credentials::get_secret("MINIMAX_API_KEY"),
        "qoder" => credentials::get_secret("QODER_PERSONAL_ACCESS_TOKEN"),
        "qwen-code" => credentials::get_secret("QWEN_API_KEY"),
        _ => None,
    }
}

pub fn set_coding_agent_secret(id: &str, key: &str) -> Result<(), String> {
    credentials::set_secret(&coding_agent_secret_key(id), key)
}

/// Pre-populate unverified BYOK entries when `.env` already provides keys
/// (e.g., from `scripts/setup-wizard.sh`). Never marks them verified automatically.
fn seed_from_env(cfg: &mut ProvidersConfig) {
    if credentials::has_secret("OPENAI_API_KEY") && !cfg.byok.iter().any(|b| b.id == "env-openai") {
        let base_url = std::env::var("OPENAI_BASE_URL")
            .ok()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| "https://api.openai.com/v1".into());
        cfg.byok.push(ByokProvider {
            id: "env-openai".into(),
            kind: "openai".into(),
            name: "OpenAI (.env)".into(),
            base_url,
            model_id: "gpt-4o-mini".into(),
            api_version: String::new(),
            custom_headers: BTreeMap::new(),
            verified: false,
            last_error: String::new(),
            models: Vec::new(),
        });
    }
    if credentials::has_secret("ANTHROPIC_API_KEY")
        && !cfg.byok.iter().any(|b| b.id == "env-anthropic")
    {
        cfg.byok.push(ByokProvider {
            id: "env-anthropic".into(),
            kind: "anthropic".into(),
            name: "Anthropic (.env)".into(),
            base_url: "https://api.anthropic.com".into(),
            model_id: "claude-3-5-sonnet-latest".into(),
            api_version: "2023-06-01".into(),
            custom_headers: BTreeMap::new(),
            verified: false,
            last_error: String::new(),
            models: Vec::new(),
        });
    }
    if credentials::has_secret("GEMINI_API_KEY") && !cfg.byok.iter().any(|b| b.id == "env-gemini") {
        cfg.byok.push(ByokProvider {
            id: "env-gemini".into(),
            kind: "gemini".into(),
            name: "Google Gemini (.env)".into(),
            base_url: "https://generativelanguage.googleapis.com/v1beta".into(),
            model_id: "gemini-2.5-flash".into(),
            api_version: String::new(),
            custom_headers: BTreeMap::new(),
            verified: false,
            last_error: String::new(),
            models: Vec::new(),
        });
    }
}

pub fn http_client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(20))
        .user_agent("agency-city/0.3")
        .build()
        .map_err(|e| format!("HTTP client error: {e}"))
}

/* ---------------- BYOK test & model discovery ---------------- */

pub async fn test_and_fetch_byok(provider: &mut ByokProvider) -> Result<Vec<ModelInfo>, String> {
    let key = get_byok_secret(provider)
        .ok_or_else(|| "API key is missing for this provider.".to_string())?;
    let client = http_client()?;
    let base = provider.base_url.trim_end_matches('/');

    let models = match provider.kind.as_str() {
        "anthropic" => {
            let version = if provider.api_version.trim().is_empty() {
                "2023-06-01"
            } else {
                provider.api_version.trim()
            };
            let url = if base.ends_with("/v1") {
                format!("{base}/models")
            } else {
                format!("{base}/v1/models")
            };
            let mut req = client
                .get(&url)
                .header("x-api-key", &key)
                .header("anthropic-version", version);
            for (k, v) in &provider.custom_headers {
                req = req.header(k.as_str(), v.as_str());
            }
            let res = req
                .send()
                .await
                .map_err(|e| format!("Request failed: {e}"))?;
            if res.status().is_success() {
                let json: serde_json::Value = res.json().await.map_err(|e| e.to_string())?;
                parse_model_list(&json)
            } else if res.status().as_u16() == 404 || res.status().as_u16() == 405 {
                // Fallback: verify with a 1-token messages probe if /models isn't exposed.
                let msg_url = if base.ends_with("/v1") {
                    format!("{base}/messages")
                } else {
                    format!("{base}/v1/messages")
                };
                let model = if provider.model_id.trim().is_empty() {
                    "claude-3-5-sonnet-latest"
                } else {
                    provider.model_id.trim()
                };
                let mut probe = client
                    .post(&msg_url)
                    .header("x-api-key", &key)
                    .header("anthropic-version", version)
                    .json(&serde_json::json!({
                        "model": model,
                        "max_tokens": 1,
                        "messages": [{"role": "user", "content": "ping"}]
                    }));
                for (k, v) in &provider.custom_headers {
                    probe = probe.header(k.as_str(), v.as_str());
                }
                let p_res = probe
                    .send()
                    .await
                    .map_err(|e| format!("Probe failed: {e}"))?;
                if !p_res.status().is_success() {
                    let status = p_res.status();
                    let body = p_res.text().await.unwrap_or_default();
                    return Err(format!("Anthropic endpoint returned {status}: {body}"));
                }
                vec![ModelInfo {
                    id: model.to_string(),
                    name: model.to_string(),
                    context_window: None,
                }]
            } else {
                let status = res.status();
                let body = res.text().await.unwrap_or_default();
                return Err(format!("Endpoint returned {status}: {body}"));
            }
        }
        "gemini" => {
            let url = format!("{base}/models?key={key}");
            let res = client
                .get(&url)
                .send()
                .await
                .map_err(|e| format!("Request failed: {e}"))?;
            if !res.status().is_success() {
                let status = res.status();
                let body = res.text().await.unwrap_or_default();
                return Err(format!("Gemini endpoint returned {status}: {body}"));
            }
            let json: serde_json::Value = res.json().await.map_err(|e| e.to_string())?;
            parse_gemini_models(&json)
        }
        _ => {
            // OpenAI-compatible
            let url = format!("{base}/models");
            let mut req = client.get(&url).bearer_auth(&key);
            for (k, v) in &provider.custom_headers {
                req = req.header(k.as_str(), v.as_str());
            }
            let res = req
                .send()
                .await
                .map_err(|e| format!("Request failed: {e}"))?;
            if res.status().is_success() {
                let json: serde_json::Value = res.json().await.map_err(|e| e.to_string())?;
                parse_model_list(&json)
            } else if (res.status().as_u16() == 404 || res.status().as_u16() == 405)
                && !provider.model_id.trim().is_empty()
            {
                let chat_url = format!("{base}/chat/completions");
                let mut probe = client
                    .post(&chat_url)
                    .bearer_auth(&key)
                    .json(&serde_json::json!({
                        "model": provider.model_id.trim(),
                        "max_tokens": 1,
                        "messages": [{"role": "user", "content": "ping"}]
                    }));
                for (k, v) in &provider.custom_headers {
                    probe = probe.header(k.as_str(), v.as_str());
                }
                let p_res = probe
                    .send()
                    .await
                    .map_err(|e| format!("Probe failed: {e}"))?;
                if !p_res.status().is_success() {
                    let status = p_res.status();
                    let body = p_res.text().await.unwrap_or_default();
                    return Err(format!("Endpoint returned {status}: {body}"));
                }
                vec![ModelInfo {
                    id: provider.model_id.trim().to_string(),
                    name: provider.model_id.trim().to_string(),
                    context_window: None,
                }]
            } else {
                let status = res.status();
                let body = res.text().await.unwrap_or_default();
                return Err(format!("Endpoint returned {status}: {body}"));
            }
        }
    };

    provider.verified = true;
    provider.last_error.clear();
    if !models.is_empty() {
        provider.models = models.clone();
        if provider.model_id.trim().is_empty() {
            provider.model_id = models[0].id.clone();
        }
    }
    Ok(models)
}

fn parse_model_list(json: &serde_json::Value) -> Vec<ModelInfo> {
    let mut out = Vec::new();
    let arr = json
        .get("data")
        .and_then(|d| d.as_array())
        .or_else(|| json.get("models").and_then(|d| d.as_array()));
    if let Some(items) = arr {
        for item in items.iter().take(120) {
            let Some(id) = item.get("id").and_then(|s| s.as_str()) else {
                continue;
            };
            let name = item
                .get("name")
                .or_else(|| item.get("display_name"))
                .and_then(|s| s.as_str())
                .unwrap_or(id)
                .to_string();
            let ctx = item
                .get("context_length")
                .or_else(|| item.get("context_window"))
                .and_then(|n| n.as_u64());
            out.push(ModelInfo {
                id: id.to_string(),
                name,
                context_window: ctx,
            });
        }
    }
    out
}

fn parse_gemini_models(json: &serde_json::Value) -> Vec<ModelInfo> {
    let mut out = Vec::new();
    if let Some(items) = json.get("models").and_then(|m| m.as_array()) {
        for item in items {
            let Some(full) = item.get("name").and_then(|s| s.as_str()) else {
                continue;
            };
            let methods = item
                .get("supportedGenerationMethods")
                .and_then(|m| m.as_array())
                .map(|a| a.iter().filter_map(|v| v.as_str()).collect::<Vec<_>>())
                .unwrap_or_default();
            if !methods.iter().any(|m| *m == "generateContent") {
                continue;
            }
            let id = full.strip_prefix("models/").unwrap_or(full).to_string();
            let display = item
                .get("displayName")
                .and_then(|s| s.as_str())
                .unwrap_or(&id)
                .to_string();
            let ctx = item.get("inputTokenLimit").and_then(|n| n.as_u64());
            out.push(ModelInfo {
                id,
                name: display,
                context_window: ctx,
            });
        }
    }
    out
}

/* ---------------- Coding Agent Accounts ---------------- */

struct CodingAgentSpec {
    id: &'static str,
    name: &'static str,
    description: &'static str,
    auth_method: &'static str,
    docs_url: &'static str,
    cli_bins: &'static [&'static str],
    install_hint: &'static str,
    auth_dirs: &'static [&'static str],
}

const CODING_AGENT_SPECS: &[CodingAgentSpec] = &[
    CodingAgentSpec {
        id: "kilocode",
        name: "Kilo Code",
        description: "Kilo AI Gateway & coding agent with verified free auto-routing and BYOK gateway models.",
        auth_method: "API Key (KILOCODE_API_KEY) or Kilo CLI session",
        docs_url: "https://app.kilo.ai",
        cli_bins: &["kilo", "kilocode"],
        install_hint: "npm i -g @kilocode/cli (or paste your Kilo Gateway API key)",
        auth_dirs: &[".kilocode"],
    },
    CodingAgentSpec {
        id: "qwen-code",
        name: "Qwen Code",
        description: "Alibaba Qwen coding CLI supporting Qwen OAuth (/auth) and ModelStudio/custom keys.",
        auth_method: "CLI OAuth (qwen -> /auth) or API Key",
        docs_url: "https://qwen.ai",
        cli_bins: &["qwen"],
        install_hint: "npm i -g @qwen-code/qwen-code && qwen (then run /auth)",
        auth_dirs: &[".qwen"],
    },
    CodingAgentSpec {
        id: "minimax",
        name: "MiniMax",
        description: "MiniMax M-series coding models via MiniMax Developer API key.",
        auth_method: "API Key (MINIMAX_API_KEY)",
        docs_url: "https://platform.minimax.io",
        cli_bins: &[],
        install_hint: "Obtain an API key from MiniMax Developer Console (platform.minimax.io)",
        auth_dirs: &[".minimax"],
    },
    CodingAgentSpec {
        id: "opencode",
        name: "OpenCode",
        description: "OpenCode Zen gateway & CLI with rotating free coding models and console API keys.",
        auth_method: "CLI auth (`opencode auth`) or OpenCode Console API key",
        docs_url: "https://opencode.ai/console",
        cli_bins: &["opencode"],
        install_hint: "npm i -g opencode-ai (or connect OpenCode Zen with an API key / public tier)",
        auth_dirs: &[".local/share/opencode", ".config/opencode"],
    },
    CodingAgentSpec {
        id: "qoder",
        name: "Qoder",
        description: "Qoder coding agent & CLI authenticated via Personal Access Token (PAT) or Qoder session.",
        auth_method: "Personal Access Token (QODER_PERSONAL_ACCESS_TOKEN) or CLI login",
        docs_url: "https://qoder.com/account/integrations",
        cli_bins: &["qoder", "qodercli"],
        install_hint: "Install Qoder CLI or generate a PAT at qoder.com/account/integrations",
        auth_dirs: &[".qoder"],
    },
];

async fn probe_cli(bins: &[&str]) -> (bool, String, String) {
    for &bin in bins {
        let out = Command::new(bin)
            .arg("--version")
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .output()
            .await;
        if let Ok(o) = out {
            if o.status.success() {
                let ver = String::from_utf8_lossy(&o.stdout).trim().to_string();
                let ver = if ver.is_empty() {
                    String::from_utf8_lossy(&o.stderr).trim().to_string()
                } else {
                    ver
                };
                return (true, bin.to_string(), ver);
            }
        }
    }
    (
        false,
        bins.first().copied().unwrap_or("").to_string(),
        String::new(),
    )
}

fn has_local_auth_dir(rel_dirs: &[&str]) -> bool {
    let Some(home) = std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME")) else {
        return false;
    };
    let home_p = PathBuf::from(home);
    rel_dirs.iter().any(|rel| {
        let p = home_p.join(rel);
        p.is_dir()
            && std::fs::read_dir(&p)
                .ok()
                .is_some_and(|mut it| it.next().is_some())
    })
}

pub async fn probe_coding_agent(id: &str, rec: &mut CodingAgentRecord) -> Result<(), String> {
    let Some(spec) = CODING_AGENT_SPECS.iter().find(|s| s.id == id) else {
        return Err("Unknown coding agent provider.".into());
    };
    rec.id = id.to_string();
    let (cli_installed, _, _) = probe_cli(spec.cli_bins).await;
    let local_auth = has_local_auth_dir(spec.auth_dirs);
    rec.cli_authenticated = cli_installed && local_auth;

    if let Some(key) = get_coding_agent_secret(id) {
        let client = http_client()?;
        match id {
            "kilocode" => {
                let res = client
                    .get("https://api.kilo.ai/api/gateway/models")
                    .bearer_auth(&key)
                    .send()
                    .await
                    .map_err(|e| format!("Kilo gateway error: {e}"))?;
                rec.api_verified = res.status().is_success();
                if !rec.api_verified {
                    rec.last_error = format!("Kilo gateway returned {}", res.status());
                    return Err(rec.last_error.clone());
                }
            }
            "opencode" => {
                let res = client
                    .get("https://opencode.ai/zen/v1/models")
                    .bearer_auth(&key)
                    .send()
                    .await
                    .map_err(|e| format!("OpenCode Zen error: {e}"))?;
                rec.api_verified = res.status().is_success();
                if !rec.api_verified {
                    rec.last_error = format!("OpenCode Zen returned {}", res.status());
                    return Err(rec.last_error.clone());
                }
            }
            "minimax" => {
                let res = client
                    .post("https://api.minimax.io/v1/chat/completions")
                    .bearer_auth(&key)
                    .json(&serde_json::json!({
                        "model": "MiniMax-Text-01",
                        "max_tokens": 1,
                        "messages": [{"role": "user", "content": "ping"}]
                    }))
                    .send()
                    .await
                    .map_err(|e| format!("MiniMax endpoint error: {e}"))?;
                rec.api_verified = res.status().is_success();
                if !rec.api_verified {
                    let st = res.status();
                    let txt = res.text().await.unwrap_or_default();
                    rec.last_error = format!("MiniMax returned {st}: {txt}");
                    return Err(rec.last_error.clone());
                }
            }
            _ => {
                // Qwen Code / Qoder tokens do not have one public unauthenticated verify endpoint
                // across regional endpoints; require real CLI presence/auth or explicit custom BYOK endpoint.
                rec.api_verified = false;
                if !rec.cli_authenticated {
                    rec.last_error = "Stored token locally, but live account verification requires the installed CLI session or a custom BYOK endpoint.".into();
                }
            }
        }
        rec.last_error.clear();
    } else if !rec.cli_authenticated {
        rec.api_verified = false;
        rec.last_error = if cli_installed {
            format!(
                "CLI detected, but no local auth session found. Run {} auth first.",
                spec.cli_bins.first().unwrap_or(&spec.id)
            )
        } else {
            "Not connected — install CLI or enter credentials.".into()
        };
    }

    Ok(())
}

pub async fn list_coding_agent_views(cfg: &ProvidersConfig) -> Vec<CodingAgentView> {
    let mut out = Vec::new();
    for spec in CODING_AGENT_SPECS {
        let rec = cfg.coding_agents.get(spec.id);
        let (cli_installed, cli_bin, cli_version) = probe_cli(spec.cli_bins).await;
        let local_auth = has_local_auth_dir(spec.auth_dirs);
        let secret = get_coding_agent_secret(spec.id);
        let has_key = secret.is_some();
        let key_hint = secret
            .as_deref()
            .map(credentials::mask_hint)
            .unwrap_or_default();
        let api_verified = rec.is_some_and(|r| r.api_verified);
        let cli_authed = rec.is_some_and(|r| r.cli_authenticated) || (cli_installed && local_auth);
        let account_authenticated = api_verified || cli_authed;
        let model_api_access = api_verified;
        let coding_execution_access = cli_installed && (cli_authed || has_key);

        let available_models = match spec.id {
            "kilocode" => cfg
                .free_catalog
                .iter()
                .filter(|m| m.provider_id == "kilocode")
                .map(|m| ModelInfo {
                    id: m.model_id.clone(),
                    name: m.name.clone(),
                    context_window: m.context_window,
                })
                .collect(),
            "opencode" => cfg
                .free_catalog
                .iter()
                .filter(|m| m.provider_id == "opencode")
                .map(|m| ModelInfo {
                    id: m.model_id.clone(),
                    name: m.name.clone(),
                    context_window: m.context_window,
                })
                .collect(),
            _ => Vec::new(),
        };

        let status_note = if let Some(r) = rec.filter(|r| !r.last_error.is_empty()) {
            r.last_error.clone()
        } else if account_authenticated {
            "Verified".into()
        } else if cli_installed {
            format!("CLI detected ({cli_version}) — sign in required")
        } else {
            "Not connected".into()
        };

        out.push(CodingAgentView {
            id: spec.id.into(),
            name: spec.name.into(),
            description: spec.description.into(),
            auth_method: spec.auth_method.into(),
            docs_url: spec.docs_url.into(),
            cli_binary: cli_bin,
            cli_installed,
            cli_version,
            install_hint: spec.install_hint.into(),
            account_authenticated,
            model_api_access,
            coding_execution_access,
            has_key,
            key_hint,
            selected_model: rec.map(|r| r.selected_model.clone()).unwrap_or_default(),
            available_models,
            status_note,
        });
    }
    out
}

/* ---------------- Live Free-Model Catalog Discovery ---------------- */

fn is_zero_price(v: Option<&serde_json::Value>) -> bool {
    let Some(val) = v else { return false };
    if let Some(n) = val.as_f64() {
        return n == 0.0;
    }
    if let Some(s) = val.as_str() {
        return s.trim().parse::<f64>().is_ok_and(|n| n == 0.0);
    }
    false
}

pub async fn discover_free_models(
    include_gemini_if_keyed: bool,
) -> (Vec<FreeModelInfo>, Vec<String>) {
    let mut models = Vec::new();
    let mut errors = Vec::new();
    let Ok(client) = http_client() else {
        return (models, vec!["Could not initialize HTTP client.".into()]);
    };

    // 1. Kilo AI Gateway live catalog
    match client
        .get("https://api.kilo.ai/api/gateway/models")
        .send()
        .await
    {
        Ok(res) if res.status().is_success() => {
            if let Ok(json) = res.json::<serde_json::Value>().await {
                if let Some(items) = json.get("data").and_then(|d| d.as_array()) {
                    for item in items {
                        let Some(id) = item.get("id").and_then(|s| s.as_str()) else {
                            continue;
                        };
                        let pricing = item.get("pricing");
                        let zero_cost = pricing.is_some_and(|p| {
                            is_zero_price(p.get("prompt")) && is_zero_price(p.get("completion"))
                        });
                        if id == "kilo-auto/free" || id.ends_with(":free") || zero_cost {
                            let name = item
                                .get("name")
                                .and_then(|s| s.as_str())
                                .unwrap_or(id)
                                .to_string();
                            let ctx = item.get("context_length").and_then(|n| n.as_u64());
                            models.push(FreeModelInfo {
                                provider_id: "kilocode".into(),
                                provider_name: "Kilo Code Gateway".into(),
                                model_id: id.to_string(),
                                name,
                                capabilities: vec!["chat".into(), "coding".into()],
                                context_window: ctx,
                                rate_limits: "Zero-cost route; anonymous requests are IP rate-limited (Kilo API key optional).".into(),
                                base_url: "https://api.kilo.ai/api/gateway".into(),
                                requires_key: false,
                            });
                        }
                    }
                }
            }
        }
        Ok(res) => errors.push(format!("Kilo catalog returned {}", res.status())),
        Err(e) => errors.push(format!("Kilo catalog unreachable: {e}")),
    }

    // 2. OpenCode Zen live catalog
    match client.get("https://opencode.ai/zen/v1/models").send().await {
        Ok(res) if res.status().is_success() => {
            if let Ok(json) = res.json::<serde_json::Value>().await {
                if let Some(items) = json.get("data").and_then(|d| d.as_array()) {
                    for item in items {
                        let Some(id) = item.get("id").and_then(|s| s.as_str()) else {
                            continue;
                        };
                        let low = id.to_lowercase();
                        let pricing = item.get("pricing");
                        let zero_cost = pricing.is_some_and(|p| {
                            is_zero_price(p.get("prompt")) && is_zero_price(p.get("completion"))
                        });
                        if low.contains("free") || low == "big-pickle" || zero_cost {
                            let name = item
                                .get("name")
                                .and_then(|s| s.as_str())
                                .unwrap_or(id)
                                .to_string();
                            let ctx = item
                                .get("context_length")
                                .or_else(|| item.get("context_window"))
                                .and_then(|n| n.as_u64());
                            models.push(FreeModelInfo {
                                provider_id: "opencode".into(),
                                provider_name: "OpenCode Zen".into(),
                                model_id: id.to_string(),
                                name,
                                capabilities: vec!["chat".into(), "coding".into()],
                                context_window: ctx,
                                rate_limits: "Free tier via OpenCode Zen (public bearer or OPENCODE_API_KEY); subject to rotating rate limits.".into(),
                                base_url: "https://opencode.ai/zen/v1".into(),
                                requires_key: false,
                            });
                        }
                    }
                }
            }
        }
        Ok(res) => errors.push(format!("OpenCode catalog returned {}", res.status())),
        Err(e) => errors.push(format!("OpenCode catalog unreachable: {e}")),
    }

    // 3. Google Gemini API free-tier models (only if key is configured)
    if include_gemini_if_keyed {
        if let Some(key) = credentials::get_secret("byok:env-gemini")
            .or_else(|| credentials::get_secret("GEMINI_API_KEY"))
        {
            let url = format!("https://generativelanguage.googleapis.com/v1beta/models?key={key}");
            match client.get(&url).send().await {
                Ok(res) if res.status().is_success() => {
                    if let Ok(json) = res.json::<serde_json::Value>().await {
                        for gm in parse_gemini_models(&json) {
                            let low = gm.id.to_lowercase();
                            if low.contains("flash") || low.contains("gemma") {
                                models.push(FreeModelInfo {
                                    provider_id: "gemini-free".into(),
                                    provider_name: "Google Gemini (Free Tier)".into(),
                                    model_id: gm.id,
                                    name: gm.name,
                                    capabilities: vec!["chat".into(), "multimodal".into()],
                                    context_window: gm.context_window,
                                    rate_limits: "Free tier via Google AI Studio (requires unbilled project; RPM/RPD limits apply).".into(),
                                    base_url: "https://generativelanguage.googleapis.com/v1beta".into(),
                                    requires_key: true,
                                });
                            }
                        }
                    }
                }
                Ok(res) => errors.push(format!("Gemini catalog returned {}", res.status())),
                Err(e) => errors.push(format!("Gemini catalog unreachable: {e}")),
            }
        }
    }

    (models, errors)
}

/* ---------------- Free-Only Guard & Route Resolution ---------------- */

#[derive(Clone, Debug)]
pub enum ResolvedRoute {
    Simulation,
    OpenAi {
        base_url: String,
        api_key: String,
        model_id: String,
        custom_headers: BTreeMap<String, String>,
        #[cfg_attr(not(test), allow(dead_code))]
        is_free: bool,
    },
    Anthropic {
        base_url: String,
        api_key: String,
        model_id: String,
        api_version: String,
        custom_headers: BTreeMap<String, String>,
    },
    Gemini {
        base_url: String,
        api_key: String,
        model_id: String,
    },
}

pub fn is_model_in_free_catalog(cfg: &ProvidersConfig, m: &ModelRef) -> bool {
    cfg.free_catalog
        .iter()
        .any(|f| f.provider_id == m.provider_id && f.model_id == m.model_id)
}

pub fn validate_settings_update(
    cfg: &ProvidersConfig,
    next_free_only: bool,
    next_default: &Option<ModelRef>,
    next_agents: &BTreeMap<String, ModelRef>,
) -> Result<(), String> {
    if !next_free_only {
        return Ok(());
    }
    if let Some(d) = next_default {
        if !is_model_in_free_catalog(cfg, d) {
            return Err(format!(
                "Free Models Only is enabled: '{}' ({}) is not a verified free model.",
                d.model_id, d.provider_id
            ));
        }
    }
    for (agent_id, m) in next_agents {
        if !is_model_in_free_catalog(cfg, m) {
            return Err(format!(
                "Free Models Only is enabled: model '{}' for agent '{}' is not a verified free model.",
                m.model_id, agent_id
            ));
        }
    }
    Ok(())
}

pub fn resolve_route(cfg: &ProvidersConfig, agent_id: &str) -> Result<ResolvedRoute, String> {
    if cfg.mode == "simulation" && !cfg.free_only {
        return Ok(ResolvedRoute::Simulation);
    }

    let chosen = cfg
        .agent_models
        .get(agent_id)
        .or(cfg.default_model.as_ref());

    let Some(target) = chosen else {
        if cfg.mode == "simulation" {
            return Ok(ResolvedRoute::Simulation);
        }
        return Err("No model is selected for this agent or as the default model.".into());
    };

    if cfg.free_only && !is_model_in_free_catalog(cfg, target) {
        return Err(format!(
            "Model '{}' ({}) is blocked because Free Models Only mode is active (or it is no longer in the verified free catalog). Choose an available free model in Settings.",
            target.model_id, target.provider_id
        ));
    }

    // Check free catalog routes first
    if let Some(free) = cfg
        .free_catalog
        .iter()
        .find(|f| f.provider_id == target.provider_id && f.model_id == target.model_id)
    {
        if free.provider_id == "gemini-free" {
            let key = credentials::get_secret("byok:env-gemini")
                .or_else(|| credentials::get_secret("GEMINI_API_KEY"))
                .ok_or_else(|| "Gemini API key is missing for Gemini Free Tier.".to_string())?;
            return Ok(ResolvedRoute::Gemini {
                base_url: free.base_url.clone(),
                api_key: key,
                model_id: free.model_id.clone(),
            });
        }
        let api_key = get_coding_agent_secret(&free.provider_id).unwrap_or_else(|| {
            if free.provider_id == "opencode" {
                "public".to_string()
            } else {
                String::new()
            }
        });
        return Ok(ResolvedRoute::OpenAi {
            base_url: free.base_url.clone(),
            api_key,
            model_id: free.model_id.clone(),
            custom_headers: BTreeMap::new(),
            is_free: true,
        });
    }

    // Check BYOK routes (only reachable when !free_only)
    if let Some(byok) = cfg.byok.iter().find(|b| b.id == target.provider_id) {
        let key = get_byok_secret(byok)
            .ok_or_else(|| format!("API key missing for provider '{}'.", byok.name))?;
        return match byok.kind.as_str() {
            "anthropic" => Ok(ResolvedRoute::Anthropic {
                base_url: byok.base_url.clone(),
                api_key: key,
                model_id: target.model_id.clone(),
                api_version: if byok.api_version.is_empty() {
                    "2023-06-01".into()
                } else {
                    byok.api_version.clone()
                },
                custom_headers: byok.custom_headers.clone(),
            }),
            "gemini" => Ok(ResolvedRoute::Gemini {
                base_url: byok.base_url.clone(),
                api_key: key,
                model_id: target.model_id.clone(),
            }),
            _ => Ok(ResolvedRoute::OpenAi {
                base_url: byok.base_url.clone(),
                api_key: key,
                model_id: target.model_id.clone(),
                custom_headers: byok.custom_headers.clone(),
                is_free: false,
            }),
        };
    }

    // Check MiniMax coding agent BYOK-compatible route
    if target.provider_id == "minimax" {
        let key = get_coding_agent_secret("minimax")
            .ok_or_else(|| "MiniMax API key is missing.".to_string())?;
        return Ok(ResolvedRoute::OpenAi {
            base_url: "https://api.minimax.io/v1".into(),
            api_key: key,
            model_id: target.model_id.clone(),
            custom_headers: BTreeMap::new(),
            is_free: false,
        });
    }

    Err(format!(
        "Provider '{}' is not configured or not available.",
        target.provider_id
    ))
}

/* ---------------- Live Chat Execution ---------------- */

pub fn build_system_prompt(
    def: &AgentDef,
    cfg: &Config,
    ca: &ConfigAgent,
    skills: &[String],
    attachments: &[Attachment],
) -> String {
    let p = &ca.profile;
    let title = if p.title.is_empty() {
        &def.division_label
    } else {
        &p.title
    };
    let mut lines = vec![
        format!(
            "You are {} ({}), working as {} at {}.",
            ca.display_name, def.name, title, cfg.company_name
        ),
        format!("The user's preferred name is {}.", cfg.user_name),
    ];
    if !cfg.purpose.trim().is_empty() {
        lines.push(format!("Company mission: {}", cfg.purpose.trim()));
    }
    if !p.purpose.trim().is_empty() {
        lines.push(format!("Your specific purpose here: {}", p.purpose.trim()));
    } else if !def.description.trim().is_empty() {
        lines.push(format!("Role description: {}", def.description.trim()));
    }
    if !p.archetype.is_empty() {
        lines.push(format!("Archetype: {}", p.archetype));
    }
    if !p.traits.is_empty() {
        lines.push(format!("Personality traits: {}", p.traits.join(", ")));
    }
    if !p.tone.is_empty() {
        lines.push(format!("Tone: {}", p.tone));
    }
    if !p.verbosity.is_empty() {
        lines.push(format!("Verbosity: {}", p.verbosity));
    }
    if !p.greeting.is_empty() {
        lines.push(format!("Preferred greeting style: {}", p.greeting));
    }
    if !p.catchphrase.is_empty() {
        lines.push(format!("Sign-off catchphrase: {}", p.catchphrase));
    }
    if !def.responsibilities.is_empty() {
        lines.push(format!(
            "Core responsibilities: {}",
            def.responsibilities.join("; ")
        ));
    }
    if !skills.is_empty() {
        lines.push(format!(
            "Attached skills for this task: {}",
            skills.join(", ")
        ));
    }
    if !attachments.is_empty() {
        let names: Vec<_> = attachments.iter().map(|a| a.name.as_str()).collect();
        lines.push(format!("Attached workspace files: {}", names.join(", ")));
    }
    lines.join("\n")
}

pub async fn run_live_shift(
    tx: Sender<Event>,
    route: ResolvedRoute,
    system_prompt: String,
    user_message: String,
    chat_id: String,
    agent_id: String,
) -> (usize, u64) {
    let send = |e: Event| {
        let _ = tx.send(e);
    };

    send(Event::AgentState {
        agent_id: agent_id.clone(),
        state: "walking".into(),
    });
    tokio::time::sleep(std::time::Duration::from_millis(1200)).await;
    send(Event::AgentState {
        agent_id: agent_id.clone(),
        state: "working".into(),
    });
    send(Event::ChatStart {
        chat_id: chat_id.clone(),
        agent_id: agent_id.clone(),
    });

    let result = stream_provider_reply(
        &tx,
        &route,
        &system_prompt,
        &user_message,
        &chat_id,
        &agent_id,
    )
    .await;
    let (chars, tokens) = match result {
        Ok(stats) => stats,
        Err(err) => {
            let msg = format!("⚠ Provider error: {err}");
            let len = msg.len();
            send(Event::ChatDelta {
                chat_id: chat_id.clone(),
                agent_id: agent_id.clone(),
                text: msg,
            });
            (len, 0)
        }
    };

    send(Event::ChatEnd {
        chat_id,
        agent_id: agent_id.clone(),
    });

    tokio::time::sleep(std::time::Duration::from_secs(12)).await;
    send(Event::AgentState {
        agent_id: agent_id.clone(),
        state: "walkingHome".into(),
    });
    tokio::time::sleep(std::time::Duration::from_millis(1600)).await;
    send(Event::AgentState {
        agent_id,
        state: "home".into(),
    });

    (chars, tokens)
}

async fn stream_provider_reply(
    tx: &Sender<Event>,
    route: &ResolvedRoute,
    system_prompt: &str,
    user_message: &str,
    chat_id: &str,
    agent_id: &str,
) -> Result<(usize, u64), String> {
    let client = http_client()?;
    match route {
        ResolvedRoute::Simulation => Err("Internal routing mismatch".into()),
        ResolvedRoute::OpenAi {
            base_url,
            api_key,
            model_id,
            custom_headers,
            ..
        } => {
            let url = format!("{}/chat/completions", base_url.trim_end_matches('/'));
            let mut req = client.post(&url);
            if !api_key.trim().is_empty() {
                req = req.bearer_auth(api_key.trim());
            }
            for (k, v) in custom_headers {
                req = req.header(k.as_str(), v.as_str());
            }
            let res = req
                .json(&serde_json::json!({
                    "model": model_id,
                    "stream": true,
                    "messages": [
                        {"role": "system", "content": system_prompt},
                        {"role": "user", "content": user_message}
                    ]
                }))
                .send()
                .await
                .map_err(|e| format!("Request failed: {e}"))?;
            if !res.status().is_success() {
                let st = res.status();
                let body = res.text().await.unwrap_or_default();
                return Err(format!("HTTP {st}: {body}"));
            }
            let mut stream = res.bytes_stream();
            let mut buf = String::new();
            let mut chars = 0usize;
            let mut tokens = 0u64;
            while let Some(chunk) = stream.next().await {
                let bytes = chunk.map_err(|e| e.to_string())?;
                buf.push_str(&String::from_utf8_lossy(&bytes));
                while let Some(pos) = buf.find('\n') {
                    let line = buf[..pos].trim().to_string();
                    buf.drain(..=pos);
                    if let Some(data) = line.strip_prefix("data:") {
                        let data = data.trim();
                        if data == "[DONE]" {
                            continue;
                        }
                        if let Ok(v) = serde_json::from_str::<serde_json::Value>(data) {
                            if let Some(t) = v["usage"]["total_tokens"].as_u64() {
                                tokens = t;
                            }
                            if let Some(delta) = v["choices"][0]["delta"]["content"].as_str() {
                                if !delta.is_empty() {
                                    chars += delta.len();
                                    let _ = tx.send(Event::ChatDelta {
                                        chat_id: chat_id.to_string(),
                                        agent_id: agent_id.to_string(),
                                        text: delta.to_string(),
                                    });
                                }
                            }
                        }
                    }
                }
            }
            if tokens == 0 && chars > 0 {
                tokens = ((system_prompt.len() + user_message.len() + chars) / 4) as u64;
            }
            Ok((chars, tokens))
        }
        ResolvedRoute::Anthropic {
            base_url,
            api_key,
            model_id,
            api_version,
            custom_headers,
            ..
        } => {
            let base = base_url.trim_end_matches('/');
            let url = if base.ends_with("/v1") {
                format!("{base}/messages")
            } else {
                format!("{base}/v1/messages")
            };
            let mut req = client
                .post(&url)
                .header("x-api-key", api_key)
                .header("anthropic-version", api_version);
            for (k, v) in custom_headers {
                req = req.header(k.as_str(), v.as_str());
            }
            let res = req
                .json(&serde_json::json!({
                    "model": model_id,
                    "max_tokens": 1024,
                    "system": system_prompt,
                    "messages": [{"role": "user", "content": user_message}]
                }))
                .send()
                .await
                .map_err(|e| format!("Request failed: {e}"))?;
            if !res.status().is_success() {
                let st = res.status();
                let body = res.text().await.unwrap_or_default();
                return Err(format!("HTTP {st}: {body}"));
            }
            let json: serde_json::Value = res.json().await.map_err(|e| e.to_string())?;
            let text = json["content"][0]["text"]
                .as_str()
                .unwrap_or("")
                .to_string();
            let in_tok = json["usage"]["input_tokens"].as_u64().unwrap_or(0);
            let out_tok = json["usage"]["output_tokens"].as_u64().unwrap_or(0);
            let _ = tx.send(Event::ChatDelta {
                chat_id: chat_id.to_string(),
                agent_id: agent_id.to_string(),
                text: text.clone(),
            });
            Ok((text.len(), in_tok + out_tok))
        }
        ResolvedRoute::Gemini {
            base_url,
            api_key,
            model_id,
            ..
        } => {
            let url = format!(
                "{}/models/{}:generateContent?key={}",
                base_url.trim_end_matches('/'),
                model_id,
                api_key
            );
            let res = client
                .post(&url)
                .json(&serde_json::json!({
                    "systemInstruction": {"parts": [{"text": system_prompt}]},
                    "contents": [{"role": "user", "parts": [{"text": user_message}]}]
                }))
                .send()
                .await
                .map_err(|e| format!("Request failed: {e}"))?;
            if !res.status().is_success() {
                let st = res.status();
                let body = res.text().await.unwrap_or_default();
                return Err(format!("HTTP {st}: {body}"));
            }
            let json: serde_json::Value = res.json().await.map_err(|e| e.to_string())?;
            let text = json["candidates"][0]["content"]["parts"][0]["text"]
                .as_str()
                .unwrap_or("")
                .to_string();
            let tokens = json["usageMetadata"]["totalTokenCount"]
                .as_u64()
                .unwrap_or(0);
            let _ = tx.send(Event::ChatDelta {
                chat_id: chat_id.to_string(),
                agent_id: agent_id.to_string(),
                text: text.clone(),
            });
            Ok((text.len(), tokens))
        }
    }
}

pub fn active_summary(cfg: &ProvidersConfig) -> String {
    if cfg.mode == "simulation" && !cfg.free_only {
        return "Local simulation — 0 API tokens".into();
    }
    if cfg.free_only {
        return match &cfg.default_model {
            Some(m) => format!("Free-only · {}", m.model_id),
            None => "Free-only mode (select a free model)".into(),
        };
    }
    match &cfg.default_model {
        Some(m) => format!("{} · {}", m.provider_id, m.model_id),
        None => "Local simulation — 0 API tokens".into(),
    }
}

pub async fn to_view(cfg: &ProvidersConfig) -> ProvidersView {
    let byok = cfg
        .byok
        .iter()
        .map(|p| {
            let secret = get_byok_secret(p);
            ByokProviderView {
                id: p.id.clone(),
                kind: p.kind.clone(),
                name: p.name.clone(),
                base_url: p.base_url.clone(),
                model_id: p.model_id.clone(),
                api_version: p.api_version.clone(),
                custom_headers: p.custom_headers.clone(),
                verified: p.verified,
                last_error: p.last_error.clone(),
                models: p.models.clone(),
                has_key: secret.is_some(),
                key_hint: secret
                    .as_deref()
                    .map(credentials::mask_hint)
                    .unwrap_or_default(),
            }
        })
        .collect();
    ProvidersView {
        mode: cfg.mode.clone(),
        free_only: cfg.free_only,
        default_model: cfg.default_model.clone(),
        agent_models: cfg.agent_models.clone(),
        byok,
        coding_agents: list_coding_agent_views(cfg).await,
        free_catalog: cfg.free_catalog.clone(),
        free_catalog_updated_at: cfg.free_catalog_updated_at,
        active_summary: active_summary(cfg),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn free_only_blocks_paid_models_and_never_switches_silently() {
        let mut cfg = ProvidersConfig::default();
        cfg.mode = "free_only".into();
        cfg.free_only = true;
        cfg.free_catalog.push(FreeModelInfo {
            provider_id: "kilocode".into(),
            provider_name: "Kilo Code Gateway".into(),
            model_id: "kilo-auto/free".into(),
            name: "Kilo Auto Free".into(),
            capabilities: vec!["chat".into()],
            context_window: Some(128000),
            rate_limits: String::new(),
            base_url: "https://api.kilo.ai/api/gateway".into(),
            requires_key: false,
        });

        let paid = ModelRef {
            provider_id: "env-openai".into(),
            model_id: "gpt-4o".into(),
        };
        let mut agent_models = BTreeMap::new();
        agent_models.insert("agent-1".into(), paid.clone());

        assert!(
            validate_settings_update(&cfg, true, &Some(paid.clone()), &BTreeMap::new()).is_err()
        );
        assert!(validate_settings_update(&cfg, true, &None, &agent_models).is_err());

        // Even if config had a paid model saved before toggling free_only, resolve_route refuses it
        // instead of silently switching to another model.
        cfg.default_model = Some(paid);
        assert!(resolve_route(&cfg, "agent-1").is_err());

        // Verified free model succeeds.
        cfg.default_model = Some(ModelRef {
            provider_id: "kilocode".into(),
            model_id: "kilo-auto/free".into(),
        });
        assert!(matches!(
            resolve_route(&cfg, "agent-1"),
            Ok(ResolvedRoute::OpenAi { is_free: true, .. })
        ));
    }
}
