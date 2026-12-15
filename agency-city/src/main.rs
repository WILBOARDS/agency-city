mod agents;
mod browser;
mod composio;
mod config;
mod credentials;
mod events;
mod git;
mod github;
mod loops;
mod personality;
mod providers;
mod sim;
mod terminal;
mod usage;
mod workspace;

use axum::{
    extract::{
        ws::{Message, WebSocket, WebSocketUpgrade},
        Path as AxumPath, Query, State,
    },
    http::{header, StatusCode},
    response::{IntoResponse, Response},
    routing::{delete, get, patch, post},
    Json, Router,
};
use config::Config;
use events::Event;
use serde::{Deserialize, Serialize};
use std::{
    net::SocketAddr,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc,
    },
};
use tokio::sync::{broadcast, RwLock};

#[derive(Clone)]
struct AppState {
    catalog: Arc<Vec<agents::AgentDef>>,
    config: Arc<RwLock<Option<Config>>>,
    providers: Arc<RwLock<providers::ProvidersConfig>>,
    loops: Arc<RwLock<Vec<loops::LoopTask>>>,
    usage: Arc<RwLock<usage::Usage>>,
    tx: broadcast::Sender<Event>,
    data_dir: PathBuf,
    agency_path: PathBuf,
    counter: Arc<AtomicU64>,
}

fn truncate(s: &str, max: usize) -> String {
    if s.chars().count() <= max {
        s.to_string()
    } else {
        s.chars().take(max).collect::<String>() + "\u{2026}"
    }
}

fn now() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct StateResp {
    onboarded: bool,
    config: Option<Config>,
    agency_path: String,
    workspace_root: String,
    git_available: bool,
    git_reason: String,
    local_ips: Vec<String>,
    provider_summary: String,
    free_only: bool,
    github_client_id_configured: bool,
}

async fn api_state(State(st): State<AppState>) -> Json<StateResp> {
    let cfg = st.config.read().await.clone();
    let prov = st.providers.read().await.clone();
    let root = workspace::resolve_root(
        cfg.as_ref()
            .map(|c| c.workspace_path.as_str())
            .unwrap_or(""),
    );
    let configured = cfg.as_ref().map(|c| c.git_path.clone()).unwrap_or_default();
    let (bin, git_reason) = match git::resolve(&configured).await {
        Some((bin, version)) => (bin, version),
        None => (
            String::new(),
            "git was not found on PATH or in the usual install folders".to_string(),
        ),
    };
    Json(StateResp {
        onboarded: cfg.is_some(),
        agency_path: st.agency_path.display().to_string(),
        workspace_root: workspace::display_path(&root),
        git_available: !bin.is_empty(),
        git_reason,
        local_ips: browser::local_ips(),
        provider_summary: providers::active_summary(&prov),
        free_only: prov.free_only,
        github_client_id_configured: !github::client_id_from_env().is_empty(),
        config: cfg,
    })
}

async fn api_agents(State(st): State<AppState>) -> Json<Vec<agents::AgentDef>> {
    Json((*st.catalog).clone())
}

/* ---------------- crew ---------------- */

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct CrewMember {
    id: String,
    display_name: String,
    emoji: String,
    color: String,
    division: String,
    division_label: String,
    title: String,
    archetype: String,
    traits: Vec<String>,
    tone: String,
    verbosity: String,
    greeting: String,
    catchphrase: String,
    purpose: String,
    role: String,
    description: String,
    vibe: String,
}

async fn api_crew(State(st): State<AppState>) -> Json<Vec<CrewMember>> {
    let cfg = st.config.read().await.clone();
    let Some(cfg) = cfg else {
        return Json(Vec::new());
    };
    let out = cfg
        .agents
        .iter()
        .map(|a| {
            let def = agents::find(&st.catalog, &a.id);
            CrewMember {
                id: a.id.clone(),
                display_name: if a.display_name.is_empty() {
                    personality::default_name_for(&a.id)
                } else {
                    a.display_name.clone()
                },
                emoji: a.emoji.clone(),
                color: a.color.clone(),
                division: a.division.clone(),
                division_label: a.division_label.clone(),
                title: a.profile.title.clone(),
                archetype: a.profile.archetype.clone(),
                traits: a.profile.traits.clone(),
                tone: a.profile.tone.clone(),
                verbosity: a.profile.verbosity.clone(),
                greeting: a.profile.greeting.clone(),
                catchphrase: a.profile.catchphrase.clone(),
                purpose: a.profile.purpose.clone(),
                role: def.map(|d| d.name.clone()).unwrap_or_default(),
                description: def.map(|d| d.description.clone()).unwrap_or_default(),
                vibe: def.map(|d| d.vibe.clone()).unwrap_or_default(),
            }
        })
        .collect();
    Json(out)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct CatalogResp {
    names: Vec<&'static str>,
    traits: Vec<&'static str>,
    archetypes: Vec<&'static str>,
    tones: Vec<&'static str>,
    verbosity: Vec<&'static str>,
}

async fn api_names() -> Json<CatalogResp> {
    Json(CatalogResp {
        names: personality::NAMES.to_vec(),
        traits: personality::TRAITS.to_vec(),
        archetypes: personality::ARCHETYPES.to_vec(),
        tones: personality::TONES.to_vec(),
        verbosity: personality::VERBOSITY.to_vec(),
    })
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ProfileReq {
    id: String,
    #[serde(default)]
    display_name: Option<String>,
    #[serde(default)]
    emoji: Option<String>,
    #[serde(default)]
    color: Option<String>,
    #[serde(default)]
    profile: Option<personality::Profile>,
}

async fn api_agent_profile(State(st): State<AppState>, Json(req): Json<ProfileReq>) -> Response {
    let mut guard = st.config.write().await;
    let Some(cfg) = guard.as_mut() else {
        return (StatusCode::CONFLICT, "Finish onboarding first.").into_response();
    };
    let Some(agent) = cfg.agents.iter_mut().find(|a| a.id == req.id) else {
        return (StatusCode::NOT_FOUND, "That agent is not on the roster.").into_response();
    };
    if let Some(n) = req.display_name {
        let n = n.trim().to_string();
        if !n.is_empty() {
            agent.display_name = n;
        }
    }
    if let Some(e) = req.emoji {
        let e = e.trim().to_string();
        if !e.is_empty() {
            agent.emoji = e;
        }
    }
    if let Some(c) = req.color {
        let c = c.trim().to_string();
        if c.starts_with('#') && c.len() == 7 {
            agent.color = c;
        }
    }
    if let Some(p) = req.profile {
        agent.profile = p;
    }
    let snapshot = cfg.clone();
    drop(guard);
    if let Err(e) = config::save(&st.data_dir, &snapshot) {
        return (
            StatusCode::INTERNAL_SERVER_ERROR,
            format!("Could not save config: {e}"),
        )
            .into_response();
    }
    StatusCode::OK.into_response()
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SettingsReq {
    #[serde(default)]
    workspace_path: Option<String>,
    #[serde(default)]
    git_path: Option<String>,
    #[serde(default)]
    skills_path: Option<String>,
    // Everything onboarding configured is editable here too.
    #[serde(default)]
    company_name: Option<String>,
    #[serde(default)]
    user_name: Option<String>,
    #[serde(default)]
    purpose: Option<String>,
    #[serde(default)]
    agents: Option<Vec<OnboardingAgent>>,
    #[serde(default)]
    extensions: Option<Vec<config::Extension>>,
}

async fn api_settings(State(st): State<AppState>, Json(req): Json<SettingsReq>) -> Response {
    let mut guard = st.config.write().await;
    let Some(cfg) = guard.as_mut() else {
        return (StatusCode::CONFLICT, "Finish onboarding first.").into_response();
    };
    if let Some(p) = req.workspace_path {
        let p = p.trim().to_string();
        if !p.is_empty() {
            let _ = std::fs::create_dir_all(&p);
            cfg.workspace_path = p;
        }
    }
    if let Some(p) = req.git_path {
        cfg.git_path = p.trim().to_string();
    }
    if let Some(p) = req.skills_path {
        cfg.skills_path = p.trim().to_string();
    }
    if let Some(n) = req.company_name {
        let n = n.trim().to_string();
        if n.is_empty() {
            return (StatusCode::BAD_REQUEST, "Company name cannot be empty.").into_response();
        }
        cfg.company_name = n;
    }
    if let Some(n) = req.user_name {
        let n = n.trim().to_string();
        if n.is_empty() {
            return (StatusCode::BAD_REQUEST, "Preferred name cannot be empty.").into_response();
        }
        cfg.user_name = n;
    }
    if let Some(p) = req.purpose {
        cfg.purpose = p.trim().to_string();
    }
    if let Some(exts) = req.extensions {
        cfg.extensions = exts
            .into_iter()
            .filter(|e| !e.name.trim().is_empty())
            .collect();
    }
    if let Some(roster) = req.agents {
        if roster.is_empty() {
            return (
                StatusCode::BAD_REQUEST,
                "Keep at least one agent on the roster.",
            )
                .into_response();
        }
        match build_staff(&st.catalog, Some(&cfg.agents), roster) {
            Ok(staff) => cfg.agents = staff,
            Err(e) => return (StatusCode::BAD_REQUEST, e).into_response(),
        }
    }
    let snapshot = cfg.clone();
    drop(guard);
    if let Err(e) = config::save(&st.data_dir, &snapshot) {
        return (
            StatusCode::INTERNAL_SERVER_ERROR,
            format!("Could not save config: {e}"),
        )
            .into_response();
    }
    StatusCode::OK.into_response()
}

/* ---------------- skills ---------------- */

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Skill {
    name: String,
    kind: String,
    source: String,
    description: String,
    installed: bool,
    auth_method: String,
    status: String,
}

fn skill_from_dir(dir: &Path, kind: &str, source: &str) -> Option<Skill> {
    let skill_file = dir.join("SKILL.md");
    let readme = dir.join("README.md");
    let file = if skill_file.exists() {
        skill_file
    } else if readme.exists() {
        readme
    } else {
        return None;
    };
    let raw = std::fs::read_to_string(&file).ok()?;
    let mut description = String::new();
    for line in raw.lines().take(40) {
        let l = line.trim();
        if let Some(rest) = l.strip_prefix("description:") {
            description = rest.trim().trim_matches('"').to_string();
            break;
        }
        if let Some(rest) = l.strip_prefix("# ") {
            description = rest.trim().to_string();
            break;
        }
    }
    if description.is_empty() {
        description = raw
            .lines()
            .find(|l| !l.trim().is_empty())
            .unwrap_or("")
            .trim()
            .to_string();
    }
    Some(Skill {
        name: dir.file_name()?.to_string_lossy().to_string(),
        kind: kind.to_string(),
        source: source.to_string(),
        description: truncate(&description, 140),
        installed: true,
        auth_method: "Local SKILL.md".into(),
        status: "available".into(),
    })
}

async fn probe_cli_binary(bin: &str) -> bool {
    tokio::process::Command::new(bin)
        .arg("--version")
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .status()
        .await
        .is_ok_and(|s| s.success())
}

async fn api_skills(State(st): State<AppState>) -> Json<Vec<Skill>> {
    let cfg = st.config.read().await.clone();
    let root = workspace::resolve_root(
        cfg.as_ref()
            .map(|c| c.workspace_path.as_str())
            .unwrap_or(""),
    );
    let mut roots: Vec<(PathBuf, String, String)> = Vec::new();
    if let Some(c) = &cfg {
        if !c.skills_path.trim().is_empty() {
            roots.push((
                PathBuf::from(c.skills_path.trim()),
                "skill".into(),
                "custom".into(),
            ));
        }
    }
    roots.push((root.join("skills"), "skill".into(), "work site".into()));
    roots.push((root.join(".skills"), "skill".into(), "work site".into()));
    if let Some(home) = std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME")) {
        roots.push((
            PathBuf::from(home.clone()).join(".minimax").join("skills"),
            "skill".into(),
            "MiniMax Code".into(),
        ));
        roots.push((
            PathBuf::from(home).join(".claude").join("skills"),
            "skill".into(),
            "Claude Code".into(),
        ));
    }
    roots.push((
        st.agency_path.join("integrations"),
        "integration".into(),
        "agency".into(),
    ));

    let mut out: Vec<Skill> = Vec::new();
    for (dir, kind, source) in roots {
        if !dir.is_dir() {
            continue;
        }
        let Ok(entries) = std::fs::read_dir(&dir) else {
            continue;
        };
        let mut items: Vec<_> = entries.flatten().collect();
        items.sort_by_key(|e| e.file_name());
        for e in items {
            let path = e.path();
            let skill = if path.is_dir() {
                skill_from_dir(&path, &kind, &source)
            } else if path.extension().is_some_and(|x| x == "md") {
                let Some(stem) = path.file_stem() else {
                    continue;
                };
                let name = stem.to_string_lossy().to_string();
                // A folder's own README is not a tool.
                if name.eq_ignore_ascii_case("readme") {
                    continue;
                }
                let Ok(raw) = std::fs::read_to_string(&path) else {
                    continue;
                };
                let description = raw
                    .lines()
                    .find(|l| !l.trim().is_empty() && !l.starts_with('#'))
                    .unwrap_or("")
                    .trim()
                    .to_string();
                Some(Skill {
                    name,
                    kind: kind.clone(),
                    source: source.clone(),
                    description: truncate(&description, 140),
                    installed: true,
                    auth_method: "Local integration".into(),
                    status: "available".into(),
                })
            } else {
                None
            };
            if let Some(mut s) = skill {
                // An integration folder that speaks MCP is an MCP server.
                if s.kind == "integration" {
                    let n = s.name.to_lowercase();
                    if n.contains("mcp") {
                        s.kind = "mcp".into();
                        s.auth_method = "Local MCP config".into();
                    } else {
                        s.kind = "plugin".into();
                    }
                }
                if !out.iter().any(|x| x.name == s.name && x.kind == s.kind) {
                    out.push(s);
                }
            }
        }
    }

    // Probe real installed Agent CLIs.
    let cli_catalog: &[(&str, &str, &str, &str)] = &[
        (
            "Codex CLI",
            "codex",
            "OpenAI Codex coding-agent CLI",
            "OpenAI API key or ChatGPT CLI login",
        ),
        (
            "Claude Code",
            "claude",
            "Anthropic Claude Code CLI",
            "Anthropic OAuth / API key",
        ),
        (
            "Qwen Code",
            "qwen",
            "Alibaba Qwen Code CLI",
            "Qwen OAuth (/auth) or API key",
        ),
        (
            "Gemini CLI",
            "gemini",
            "Google Gemini CLI",
            "Google OAuth or GEMINI_API_KEY",
        ),
        (
            "Cursor Agent",
            "cursor",
            "Cursor editor / CLI",
            "Cursor account login",
        ),
        (
            "GitHub Copilot CLI",
            "gh",
            "GitHub CLI / Copilot",
            "GitHub OAuth (gh auth login)",
        ),
        (
            "OpenCode CLI",
            "opencode",
            "OpenCode coding CLI & Zen gateway",
            "opencode auth or OPENCODE_API_KEY",
        ),
        (
            "Windsurf",
            "windsurf",
            "Windsurf AI IDE CLI",
            "Codeium / Windsurf account",
        ),
        (
            "Aider",
            "aider",
            "Aider terminal pair-programming CLI",
            "OpenAI / Anthropic / OpenRouter key",
        ),
    ];
    for &(label, bin, desc, auth) in cli_catalog {
        let found = probe_cli_binary(bin).await;
        if let Some(existing) = out
            .iter_mut()
            .find(|x| x.kind == "plugin" && x.name.eq_ignore_ascii_case(bin))
        {
            existing.installed = found;
            existing.auth_method = auth.into();
            existing.status = if found {
                "installed".into()
            } else {
                "not installed".into()
            };
        } else {
            out.push(Skill {
                name: label.into(),
                kind: "plugin".into(),
                source: "local CLI".into(),
                description: desc.into(),
                installed: found,
                auth_method: auth.into(),
                status: if found {
                    "installed".into()
                } else {
                    "not installed".into()
                },
            });
        }
    }

    // Merge verified Composio toolkits & MCP servers (never fabricated).
    let comp = composio::load_cache(&st.data_dir);
    if comp.connected && composio::stored_key().is_some() {
        for item in comp.items {
            let kind = if item.kind == "mcp" { "mcp" } else { "skill" };
            out.push(Skill {
                name: item.name,
                kind: kind.into(),
                source: "Composio".into(),
                description: truncate(&item.description, 140),
                installed: true,
                auth_method: "Composio API key".into(),
                status: "verified".into(),
            });
        }
    }

    out.sort_by(|a, b| {
        a.kind
            .cmp(&b.kind)
            .then(b.installed.cmp(&a.installed))
            .then(a.name.cmp(&b.name))
    });
    Json(out)
}

/// Import a folder of skills. The folder is scanned for SKILL.md bundles and
/// remembered as the agency's extra skills folder.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ScanReq {
    path: String,
    #[serde(default)]
    remember: bool,
}

async fn api_skills_scan(State(st): State<AppState>, Json(req): Json<ScanReq>) -> Response {
    let raw = req.path.trim().to_string();
    if raw.is_empty() {
        return (StatusCode::BAD_REQUEST, "Give me a folder to scan.").into_response();
    }
    let dir = PathBuf::from(&raw);
    if !dir.is_dir() {
        return (StatusCode::BAD_REQUEST, "That folder does not exist.").into_response();
    }
    let mut found: Vec<Skill> = Vec::new();
    if let Ok(entries) = std::fs::read_dir(&dir) {
        let mut items: Vec<_> = entries.flatten().collect();
        items.sort_by_key(|e| e.file_name());
        for e in items {
            let path = e.path();
            if !path.is_dir() {
                continue;
            }
            if let Some(s) = skill_from_dir(&path, "skill", "imported") {
                if !found.iter().any(|x| x.name == s.name) {
                    found.push(s);
                }
            }
        }
    }
    if req.remember {
        let mut guard = st.config.write().await;
        if let Some(cfg) = guard.as_mut() {
            cfg.skills_path = raw.clone();
            let snapshot = cfg.clone();
            drop(guard);
            let _ = config::save(&st.data_dir, &snapshot);
        }
    }
    Json(found).into_response()
}

/* ---------------- usage ---------------- */

async fn api_usage(State(st): State<AppState>) -> Json<usage::Usage> {
    Json(st.usage.read().await.clone())
}

/* ---------------- loops ---------------- */

/// A loop plus a human countdown for the next fire.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct LoopView {
    #[serde(flatten)]
    task: loops::LoopTask,
    next_in: String,
}

fn loop_view(t: &loops::LoopTask) -> LoopView {
    LoopView {
        next_in: loops::countdown(t.next_run),
        task: t.clone(),
    }
}

async fn api_loops(State(st): State<AppState>) -> Json<Vec<LoopView>> {
    let list = st.loops.read().await.clone();
    Json(list.iter().map(loop_view).collect())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct LoopReq {
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    prompt: Option<String>,
    #[serde(default)]
    agent_ids: Option<Vec<String>>,
    #[serde(default)]
    interval_sec: Option<u64>,
}

async fn api_loop_create(State(st): State<AppState>, Json(req): Json<LoopReq>) -> Response {
    let cfg = st.config.read().await.clone();
    let Some(cfg) = cfg else {
        return (StatusCode::CONFLICT, "Finish onboarding first.").into_response();
    };
    let prompt = req.prompt.unwrap_or_default().trim().to_string();
    if prompt.is_empty() {
        return (StatusCode::BAD_REQUEST, "A loop needs a prompt.").into_response();
    }
    let agent_ids: Vec<String> = req
        .agent_ids
        .unwrap_or_default()
        .into_iter()
        .filter(|id| cfg.agents.iter().any(|a| &a.id == id))
        .collect();
    if agent_ids.is_empty() {
        return (
            StatusCode::BAD_REQUEST,
            "Pick at least one agent for the loop.",
        )
            .into_response();
    }
    let interval = req.interval_sec.unwrap_or(300).max(10);
    let id = format!(
        "loop-{}-{}",
        now(),
        st.counter.fetch_add(1, Ordering::Relaxed)
    );
    let task = loops::LoopTask {
        id: id.clone(),
        name: req
            .name
            .unwrap_or_else(|| truncate(&prompt, 40))
            .trim()
            .to_string(),
        prompt,
        agent_ids,
        interval_sec: interval,
        next_run: now() + interval,
        enabled: true,
        last_run: None,
        runs: 0,
        created_at: now(),
    };
    {
        let mut list = st.loops.write().await;
        list.push(task.clone());
        let _ = loops::save(&st.data_dir, &list);
    }
    Json(loop_view(&task)).into_response()
}

async fn api_loop_update(
    State(st): State<AppState>,
    AxumPath(id): AxumPath<String>,
    Json(req): Json<LoopReq>,
) -> Response {
    let mut list = st.loops.write().await;
    let Some(task) = list.iter_mut().find(|t| t.id == id) else {
        return (StatusCode::NOT_FOUND, "No such loop.").into_response();
    };
    if let Some(n) = req.name {
        let n = n.trim().to_string();
        if !n.is_empty() {
            task.name = n;
        }
    }
    if let Some(p) = req.prompt {
        let p = p.trim().to_string();
        if !p.is_empty() {
            task.prompt = p;
        }
    }
    if let Some(a) = req.agent_ids {
        if !a.is_empty() {
            task.agent_ids = a;
        }
    }
    if let Some(i) = req.interval_sec {
        let i = i.max(10);
        task.interval_sec = i;
        task.next_run = now() + i;
    }
    let snapshot = loop_view(task);
    let _ = loops::save(&st.data_dir, &list);
    Json(snapshot).into_response()
}

async fn api_loop_delete(State(st): State<AppState>, AxumPath(id): AxumPath<String>) -> Response {
    let mut list = st.loops.write().await;
    let before = list.len();
    list.retain(|t| t.id != id);
    if list.len() == before {
        return (StatusCode::NOT_FOUND, "No such loop.").into_response();
    }
    let _ = loops::save(&st.data_dir, &list);
    StatusCode::OK.into_response()
}

async fn api_loop_run_now(State(st): State<AppState>, AxumPath(id): AxumPath<String>) -> Response {
    let task = {
        let list = st.loops.read().await;
        list.iter().find(|t| t.id == id).cloned()
    };
    let Some(task) = task else {
        return (StatusCode::NOT_FOUND, "No such loop.").into_response();
    };
    fire_loop(&st, &task).await;
    StatusCode::OK.into_response()
}

/* ---------------- workspace files ---------------- */

#[derive(Deserialize)]
struct TreeQuery {
    #[serde(default)]
    path: Option<String>,
    #[serde(default)]
    depth: Option<usize>,
}

async fn api_files_tree(
    State(st): State<AppState>,
    Query(q): Query<TreeQuery>,
) -> Json<Vec<workspace::FileNode>> {
    let cfg = st.config.read().await.clone();
    let root = workspace::resolve_root(
        cfg.as_ref()
            .map(|c| c.workspace_path.as_str())
            .unwrap_or(""),
    );
    Json(workspace::tree(
        &root,
        q.path.as_deref().unwrap_or(""),
        q.depth.unwrap_or(3).clamp(1, 8),
    ))
}

#[derive(Deserialize)]
struct ReadQuery {
    #[serde(default)]
    path: Option<String>,
}

async fn api_files_read(State(st): State<AppState>, Query(q): Query<ReadQuery>) -> Response {
    let cfg = st.config.read().await.clone();
    let root = workspace::resolve_root(
        cfg.as_ref()
            .map(|c| c.workspace_path.as_str())
            .unwrap_or(""),
    );
    let rel = q.path.clone().unwrap_or_default();
    match workspace::read(&root, &rel, 400_000) {
        Ok(text) => {
            st.usage.write().await.count_file_read();
            Json(serde_json::json!({ "path": rel, "content": text })).into_response()
        }
        Err(e) => (StatusCode::BAD_REQUEST, e).into_response(),
    }
}

/* ---------------- terminal ---------------- */

#[derive(Deserialize)]
struct TerminalReq {
    command: String,
}

async fn api_terminal(State(st): State<AppState>, Json(req): Json<TerminalReq>) -> Response {
    let cfg = st.config.read().await.clone();
    let root = workspace::resolve_root(
        cfg.as_ref()
            .map(|c| c.workspace_path.as_str())
            .unwrap_or(""),
    );
    let command = req.command.trim().to_string();
    if command.is_empty() {
        return (StatusCode::BAD_REQUEST, "Nothing to run.").into_response();
    }
    st.usage.write().await.count_terminal();
    let session = format!("term-{}", st.counter.fetch_add(1, Ordering::Relaxed));
    let tx = st.tx.clone();
    let sid = session.clone();
    tokio::spawn(async move {
        terminal::run(tx, root, sid, command).await;
    });
    Json(serde_json::json!({ "sessionId": session })).into_response()
}

/* ---------------- git ---------------- */

async fn api_git_status(State(st): State<AppState>) -> Json<git::GitStatus> {
    let cfg = st.config.read().await.clone();
    let root = workspace::resolve_root(
        cfg.as_ref()
            .map(|c| c.workspace_path.as_str())
            .unwrap_or(""),
    );
    let configured = cfg.as_ref().map(|c| c.git_path.clone()).unwrap_or_default();
    let bin = match git::resolve(&configured).await {
        Some((bin, _)) => bin,
        None => {
            return Json(git::GitStatus {
                available: false,
                reason: "git was not found on PATH or in the usual install folders".to_string(),
                version: String::new(),
                in_repo: false,
                branch: String::new(),
                ahead: 0,
                behind: 0,
                files: Vec::new(),
            })
        }
    };
    Json(git::status(&bin, &root).await)
}

/// Turn the work site into a git repository. Called from the Git panel.
async fn api_git_init(State(st): State<AppState>) -> Response {
    let cfg = st.config.read().await.clone();
    let root = workspace::resolve_root(
        cfg.as_ref()
            .map(|c| c.workspace_path.as_str())
            .unwrap_or(""),
    );
    let configured = cfg.as_ref().map(|c| c.git_path.clone()).unwrap_or_default();
    let bin = match git::resolve(&configured).await {
        Some((bin, _)) => bin,
        None => return (StatusCode::BAD_REQUEST, "git was not found on PATH").into_response(),
    };
    match git::init(&bin, &root).await {
        Ok(message) => Json(serde_json::json!({ "ok": true, "message": message })).into_response(),
        Err(e) => (StatusCode::BAD_REQUEST, e).into_response(),
    }
}

#[derive(Deserialize)]
struct DiffQuery {
    #[serde(default)]
    path: Option<String>,
}

async fn api_git_diff(State(st): State<AppState>, Query(q): Query<DiffQuery>) -> Response {
    let cfg = st.config.read().await.clone();
    let root = workspace::resolve_root(
        cfg.as_ref()
            .map(|c| c.workspace_path.as_str())
            .unwrap_or(""),
    );
    let configured = cfg.as_ref().map(|c| c.git_path.clone()).unwrap_or_default();
    let bin = match git::resolve(&configured).await {
        Some((bin, _)) => bin,
        None => return (StatusCode::BAD_REQUEST, "git was not found on PATH").into_response(),
    };
    let path = q.path.unwrap_or_default();
    if path.is_empty() {
        return (StatusCode::BAD_REQUEST, "Which file?").into_response();
    }
    match git::diff(&bin, &root, &path).await {
        Ok(text) => Json(serde_json::json!({ "path": path, "diff": text })).into_response(),
        Err(e) => (StatusCode::BAD_REQUEST, e).into_response(),
    }
}

/* ---------------- browser ---------------- */

#[derive(Deserialize)]
struct BrowserQuery {
    #[serde(default)]
    url: Option<String>,
}

async fn api_browser(State(st): State<AppState>, Query(q): Query<BrowserQuery>) -> Response {
    let url = q.url.unwrap_or_default();
    match browser::fetch(&url).await {
        Ok(page) => {
            st.usage.write().await.count_browser();
            Json(page).into_response()
        }
        Err(e) => (StatusCode::BAD_REQUEST, e).into_response(),
    }
}

/* ---------------- upload ---------------- */

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct UploadReq {
    name: String,
    content_base64: String,
}

fn b64_decode(s: &str) -> Vec<u8> {
    const TBL: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut rev = [255u8; 256];
    for (i, &c) in TBL.iter().enumerate() {
        rev[c as usize] = i as u8;
    }
    let bytes: Vec<u8> = s
        .bytes()
        .filter(|b| !b.is_ascii_whitespace() && *b != b'=')
        .collect();
    let mut out = Vec::with_capacity(bytes.len() * 3 / 4);
    let mut acc: u32 = 0;
    let mut bits = 0u32;
    for b in bytes {
        let v = rev[b as usize];
        if v == 255 {
            continue;
        }
        acc = (acc << 6) | v as u32;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push(((acc >> bits) & 0xFF) as u8);
        }
    }
    out
}

async fn api_upload(State(st): State<AppState>, Json(req): Json<UploadReq>) -> Response {
    let cfg = st.config.read().await.clone();
    let root = workspace::resolve_root(
        cfg.as_ref()
            .map(|c| c.workspace_path.as_str())
            .unwrap_or(""),
    );
    let safe: String = req
        .name
        .chars()
        .filter(|c| c.is_alphanumeric() || *c == '.' || *c == '-' || *c == '_')
        .collect();
    if safe.is_empty() {
        return (StatusCode::BAD_REQUEST, "That file name is not usable.").into_response();
    }
    let dir = root.join(".agency").join("uploads");
    if std::fs::create_dir_all(&dir).is_err() {
        return (
            StatusCode::INTERNAL_SERVER_ERROR,
            "Could not make the uploads folder.",
        )
            .into_response();
    }
    let target = dir.join(&safe);
    let bytes = b64_decode(&req.content_base64);
    if std::fs::write(&target, &bytes).is_err() {
        return (
            StatusCode::INTERNAL_SERVER_ERROR,
            "Could not write the file.",
        )
            .into_response();
    }
    let rel = format!(".agency/uploads/{}", safe);
    Json(serde_json::json!({
        "path": rel,
        "name": safe,
        "size": bytes.len(),
        "kind": "text",
    }))
    .into_response()
}

/* ---------------- onboarding & recommendations ---------------- */

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RecommendReq {
    #[serde(default)]
    company_name: String,
    #[serde(default)]
    description: String,
}

async fn api_agents_recommend(
    State(st): State<AppState>,
    Json(req): Json<RecommendReq>,
) -> Json<Vec<agents::Recommendation>> {
    Json(agents::recommend(
        &st.catalog,
        &req.company_name,
        &req.description,
    ))
}

#[derive(Deserialize)]
struct OnboardingAgent {
    id: String,
    #[serde(rename = "displayName")]
    display_name: String,
    emoji: String,
    #[serde(default)]
    color: Option<String>,
    #[serde(default)]
    role: Option<String>,
    #[serde(default)]
    profile: Option<personality::Profile>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct OnboardingReq {
    company_name: String,
    user_name: String,
    #[serde(default)]
    purpose: String,
    #[serde(default)]
    category: String,
    #[serde(default)]
    workspace_path: String,
    #[serde(default)]
    provider: String,
    #[serde(default)]
    agents: Vec<OnboardingAgent>,
    /// Skills, plugins and MCP servers the user chose to bring along.
    #[serde(default)]
    extensions: Vec<config::Extension>,
    #[serde(default)]
    github: Option<config::GitHubLink>,
    #[serde(default)]
    composio: Option<config::ComposioLink>,
}

/// Build the crew from requested agent ids, keeping saved personalities for
/// agents that were already on the roster and filling defaults for new ones.
fn build_staff(
    catalog: &[agents::AgentDef],
    previous_agents: Option<&[config::ConfigAgent]>,
    req_agents: Vec<OnboardingAgent>,
) -> Result<Vec<config::ConfigAgent>, String> {
    let mut staff = Vec::new();
    for a in req_agents {
        let Some(def) = agents::find(catalog, &a.id) else {
            return Err(format!("Unknown agent id: {}", a.id));
        };
        let mut profile = previous_agents
            .and_then(|prev| prev.iter().find(|x| x.id == def.id))
            .map(|x| x.profile.clone())
            .unwrap_or_default();
        if let Some(p) = a.profile {
            profile = p;
        }
        if profile.title.trim().is_empty() && !def.default_title.is_empty() {
            profile.title = def.default_title.clone();
        }
        if profile.traits.is_empty() && !def.default_traits.is_empty() {
            profile.traits = def.default_traits.clone();
        }
        if profile.purpose.trim().is_empty() && !def.description.is_empty() {
            profile.purpose = def.description.clone();
        }
        let color = a
            .color
            .filter(|c| c.starts_with('#') && c.len() == 7)
            .unwrap_or_else(|| def.division_color.clone());
        // Team role: explicit choice wins, else keep the saved one, else subagent.
        let role = a
            .role
            .filter(|r| r == "advisor" || r == "subagent")
            .or_else(|| {
                previous_agents
                    .and_then(|prev| prev.iter().find(|x| x.id == def.id))
                    .map(|x| x.role.clone())
                    .filter(|r| r == "advisor" || r == "subagent")
            })
            .unwrap_or_else(|| "subagent".to_string());
        staff.push(config::ConfigAgent {
            id: def.id.clone(),
            display_name: if a.display_name.trim().is_empty() {
                def.name.clone()
            } else {
                a.display_name.trim().to_string()
            },
            emoji: if a.emoji.trim().is_empty() {
                def.emoji.clone()
            } else {
                a.emoji.trim().to_string()
            },
            color,
            division: def.division.clone(),
            division_label: def.division_label.clone(),
            role,
            profile,
        });
    }
    Ok(staff)
}

async fn api_onboarding(State(st): State<AppState>, Json(req): Json<OnboardingReq>) -> Response {
    if req.company_name.trim().is_empty() || req.user_name.trim().is_empty() {
        return (
            StatusCode::BAD_REQUEST,
            "Company and user name are required.",
        )
            .into_response();
    }
    if req.agents.is_empty() {
        return (StatusCode::BAD_REQUEST, "Pick at least one agent.").into_response();
    }
    // Re-running onboarding preserves previous personalities unless updated here.
    let previous = st.config.read().await.clone();
    let staff = match build_staff(
        &st.catalog,
        previous.as_ref().map(|c| c.agents.as_slice()),
        req.agents,
    ) {
        Ok(s) => s,
        Err(e) => return (StatusCode::BAD_REQUEST, e).into_response(),
    };
    let prov_summary = providers::active_summary(&*st.providers.read().await);
    let comp_cache = composio::load_cache(&st.data_dir);
    let composio_link = req.composio.unwrap_or(config::ComposioLink {
        connected: comp_cache.connected && composio::stored_key().is_some(),
        key_hint: comp_cache.key_hint,
        toolkit_count: comp_cache.items.len(),
    });
    let github_link = req.github.unwrap_or_else(|| {
        previous
            .as_ref()
            .map(|p| p.github.clone())
            .unwrap_or_default()
    });
    let cfg = Config {
        company_name: req.company_name.trim().to_string(),
        user_name: req.user_name.trim().to_string(),
        purpose: req.purpose.trim().to_string(),
        category: req.category.trim().to_string(),
        workspace_path: {
            let p = req.workspace_path.trim().to_string();
            let p = if p.is_empty() {
                "workspace".to_string()
            } else {
                p
            };
            let _ = std::fs::create_dir_all(&p);
            p
        },
        provider: if req.provider.is_empty() {
            prov_summary
        } else {
            req.provider
        },
        extensions: req
            .extensions
            .into_iter()
            .filter(|e| !e.name.trim().is_empty())
            .collect(),
        agency_path: st.agency_path.display().to_string(),
        agents: staff,
        git_path: previous
            .as_ref()
            .map(|p| p.git_path.clone())
            .unwrap_or_default(),
        skills_path: previous
            .as_ref()
            .map(|p| p.skills_path.clone())
            .unwrap_or_default(),
        github: github_link,
        composio: composio_link,
    };
    if let Err(e) = config::save(&st.data_dir, &cfg) {
        return (
            StatusCode::INTERNAL_SERVER_ERROR,
            format!("Could not save config: {e}"),
        )
            .into_response();
    }
    *st.config.write().await = Some(cfg);
    StatusCode::OK.into_response()
}

/* ---------------- workspace validation & folder browser ---------------- */

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ValidateFolderReq {
    path: String,
    #[serde(default)]
    create_if_missing: bool,
}

async fn api_workspace_validate(Json(req): Json<ValidateFolderReq>) -> Response {
    match workspace::validate_folder(&req.path, req.create_if_missing) {
        Ok(v) => Json(v).into_response(),
        Err(e) => (StatusCode::BAD_REQUEST, e).into_response(),
    }
}

#[derive(Deserialize)]
struct DirListQuery {
    #[serde(default)]
    path: Option<String>,
}

async fn api_workspace_dirs(Query(q): Query<DirListQuery>) -> Response {
    match workspace::list_dirs(q.path.as_deref().unwrap_or("")) {
        Ok(listing) => Json(listing).into_response(),
        Err(e) => (StatusCode::BAD_REQUEST, e).into_response(),
    }
}

/* ---------------- providers & free models ---------------- */

async fn api_providers_get(State(st): State<AppState>) -> Json<providers::ProvidersView> {
    let cfg = st.providers.read().await.clone();
    Json(providers::to_view(&cfg).await)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct UpsertByokReq {
    #[serde(default)]
    id: String,
    kind: String,
    name: String,
    base_url: String,
    #[serde(default)]
    api_key: Option<String>,
    #[serde(default)]
    model_id: String,
    #[serde(default)]
    api_version: String,
    #[serde(default)]
    custom_headers: std::collections::BTreeMap<String, String>,
}

async fn api_providers_byok_upsert(
    State(st): State<AppState>,
    Json(req): Json<UpsertByokReq>,
) -> Response {
    if req.name.trim().is_empty() || req.base_url.trim().is_empty() {
        return (
            StatusCode::BAD_REQUEST,
            "Provider name and base URL are required.",
        )
            .into_response();
    }
    let id = if req.id.trim().is_empty() {
        format!("byok-{}", st.counter.fetch_add(1, Ordering::Relaxed))
    } else {
        req.id.trim().to_string()
    };
    if let Some(key) = req.api_key.as_ref().filter(|k| !k.trim().is_empty()) {
        if let Err(e) = providers::set_byok_secret(&id, key) {
            return (StatusCode::INTERNAL_SERVER_ERROR, e).into_response();
        }
    }
    let mut guard = st.providers.write().await;
    if let Some(existing) = guard.byok.iter_mut().find(|b| b.id == id) {
        existing.kind = req.kind;
        existing.name = req.name.trim().to_string();
        existing.base_url = req.base_url.trim().to_string();
        existing.model_id = req.model_id.trim().to_string();
        existing.api_version = req.api_version.trim().to_string();
        existing.custom_headers = req.custom_headers;
        existing.verified = false;
        existing.last_error.clear();
    } else {
        guard.byok.push(providers::ByokProvider {
            id: id.clone(),
            kind: req.kind,
            name: req.name.trim().to_string(),
            base_url: req.base_url.trim().to_string(),
            model_id: req.model_id.trim().to_string(),
            api_version: req.api_version.trim().to_string(),
            custom_headers: req.custom_headers,
            verified: false,
            last_error: String::new(),
            models: Vec::new(),
        });
    }
    let snapshot = guard.clone();
    drop(guard);
    let _ = providers::save(&st.data_dir, &snapshot);
    Json(serde_json::json!({ "id": id, "providers": providers::to_view(&snapshot).await }))
        .into_response()
}

async fn api_providers_byok_delete(
    State(st): State<AppState>,
    AxumPath(id): AxumPath<String>,
) -> Response {
    let _ = providers::delete_byok_secret(&id);
    let mut guard = st.providers.write().await;
    guard.byok.retain(|b| b.id != id);
    if guard
        .default_model
        .as_ref()
        .is_some_and(|m| m.provider_id == id)
    {
        guard.default_model = None;
    }
    guard.agent_models.retain(|_, m| m.provider_id != id);
    let snapshot = guard.clone();
    drop(guard);
    let _ = providers::save(&st.data_dir, &snapshot);
    Json(providers::to_view(&snapshot).await).into_response()
}

async fn api_providers_byok_test(
    State(st): State<AppState>,
    AxumPath(id): AxumPath<String>,
) -> Response {
    let mut target = {
        let guard = st.providers.read().await;
        let Some(p) = guard.byok.iter().find(|b| b.id == id) else {
            return (StatusCode::NOT_FOUND, "Provider not found.").into_response();
        };
        p.clone()
    };
    let result = providers::test_and_fetch_byok(&mut target).await;
    let mut guard = st.providers.write().await;
    if let Some(p) = guard.byok.iter_mut().find(|b| b.id == id) {
        if let Err(ref err) = result {
            target.verified = false;
            target.last_error = err.clone();
        }
        *p = target.clone();
    }
    let snapshot = guard.clone();
    drop(guard);
    let _ = providers::save(&st.data_dir, &snapshot);
    match result {
        Ok(models) => Json(serde_json::json!({
            "ok": true,
            "models": models,
            "providers": providers::to_view(&snapshot).await
        }))
        .into_response(),
        Err(e) => (StatusCode::BAD_REQUEST, e).into_response(),
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CodingAgentConnectReq {
    #[serde(default)]
    api_key: String,
    #[serde(default)]
    selected_model: String,
}

async fn api_providers_coding_agent_connect(
    State(st): State<AppState>,
    AxumPath(id): AxumPath<String>,
    Json(req): Json<CodingAgentConnectReq>,
) -> Response {
    if !req.api_key.trim().is_empty() {
        if let Err(e) = providers::set_coding_agent_secret(&id, req.api_key.trim()) {
            return (StatusCode::INTERNAL_SERVER_ERROR, e).into_response();
        }
    }
    let mut rec = {
        let guard = st.providers.read().await;
        guard.coding_agents.get(&id).cloned().unwrap_or_default()
    };
    if !req.selected_model.trim().is_empty() {
        rec.selected_model = req.selected_model.trim().to_string();
    }
    let res = providers::probe_coding_agent(&id, &mut rec).await;
    let mut guard = st.providers.write().await;
    guard.coding_agents.insert(id.clone(), rec);
    let snapshot = guard.clone();
    drop(guard);
    let _ = providers::save(&st.data_dir, &snapshot);
    match res {
        Ok(()) => Json(providers::to_view(&snapshot).await).into_response(),
        Err(e) => (StatusCode::BAD_REQUEST, e).into_response(),
    }
}

#[derive(Deserialize)]
struct FreeQuery {
    #[serde(default)]
    refresh: Option<String>,
    #[serde(default)]
    gemini: Option<String>,
}

fn truthy_param(v: &Option<String>, default: bool) -> bool {
    match v
        .as_deref()
        .map(|s| s.trim().to_ascii_lowercase())
        .as_deref()
    {
        Some("1" | "true" | "yes" | "on") => true,
        Some("0" | "false" | "no" | "off") => false,
        _ => default,
    }
}

async fn api_providers_free_models(
    State(st): State<AppState>,
    Query(q): Query<FreeQuery>,
) -> Response {
    let should_refresh =
        truthy_param(&q.refresh, false) || st.providers.read().await.free_catalog.is_empty();
    let mut errors = Vec::new();
    if should_refresh {
        let (models, errs) = providers::discover_free_models(truthy_param(&q.gemini, true)).await;
        errors = errs;
        let mut guard = st.providers.write().await;
        if !models.is_empty() {
            guard.free_catalog = models;
            guard.free_catalog_updated_at = now();
        }
        let snapshot = guard.clone();
        drop(guard);
        let _ = providers::save(&st.data_dir, &snapshot);
    }
    let snapshot = st.providers.read().await.clone();
    Json(serde_json::json!({
        "models": snapshot.free_catalog,
        "updatedAt": snapshot.free_catalog_updated_at,
        "errors": errors
    }))
    .into_response()
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ProviderSettingsReq {
    #[serde(default)]
    mode: Option<String>,
    #[serde(default)]
    free_only: Option<bool>,
    #[serde(default)]
    default_model: Option<Option<providers::ModelRef>>,
    #[serde(default)]
    agent_models: Option<std::collections::BTreeMap<String, providers::ModelRef>>,
}

async fn api_providers_settings(
    State(st): State<AppState>,
    Json(req): Json<ProviderSettingsReq>,
) -> Response {
    let mut guard = st.providers.write().await;
    let next_free_only = req.free_only.unwrap_or(guard.free_only);
    let next_default = req
        .default_model
        .unwrap_or_else(|| guard.default_model.clone());
    let next_agents = req
        .agent_models
        .unwrap_or_else(|| guard.agent_models.clone());

    if let Err(e) =
        providers::validate_settings_update(&guard, next_free_only, &next_default, &next_agents)
    {
        return (StatusCode::FORBIDDEN, e).into_response();
    }

    if let Some(m) = req.mode {
        guard.mode = m;
    } else if next_free_only {
        guard.mode = "free_only".into();
    }
    guard.free_only = next_free_only;
    guard.default_model = next_default;
    guard.agent_models = next_agents;

    let snapshot = guard.clone();
    drop(guard);
    let _ = providers::save(&st.data_dir, &snapshot);

    // Keep config.provider summary in sync if onboarded.
    if let Some(cfg) = st.config.write().await.as_mut() {
        cfg.provider = providers::active_summary(&snapshot);
        let _ = config::save(&st.data_dir, cfg);
    }

    Json(providers::to_view(&snapshot).await).into_response()
}

/* ---------------- github ---------------- */

async fn api_github_status(State(st): State<AppState>) -> Response {
    let cfg = st.config.read().await.clone();
    let mut link = cfg.as_ref().map(|c| c.github.clone()).unwrap_or_default();
    if let Some(tok) = github::stored_token() {
        match github::verify_token(&tok).await {
            Ok(user) => {
                link.connected = true;
                link.username = user.login.clone();
                return Json(serde_json::json!({
                    "connected": true,
                    "user": user,
                    "link": link,
                    "clientIdConfigured": !github::client_id_from_env().is_empty(),
                }))
                .into_response();
            }
            Err(e) => {
                return Json(serde_json::json!({
                    "connected": false,
                    "error": e,
                    "link": link,
                    "clientIdConfigured": !github::client_id_from_env().is_empty(),
                }))
                .into_response();
            }
        }
    }
    Json(serde_json::json!({
        "connected": false,
        "link": link,
        "clientIdConfigured": !github::client_id_from_env().is_empty(),
    }))
    .into_response()
}

#[derive(Deserialize)]
struct GitHubPatReq {
    token: String,
}

async fn api_github_pat(State(st): State<AppState>, Json(req): Json<GitHubPatReq>) -> Response {
    match github::verify_token(&req.token).await {
        Ok(user) => {
            if let Err(e) = github::save_token(&req.token) {
                return (StatusCode::INTERNAL_SERVER_ERROR, e).into_response();
            }
            if let Some(cfg) = st.config.write().await.as_mut() {
                cfg.github.connected = true;
                cfg.github.username = user.login.clone();
                let _ = config::save(&st.data_dir, cfg);
            }
            Json(serde_json::json!({ "connected": true, "user": user })).into_response()
        }
        Err(e) => (StatusCode::BAD_REQUEST, e).into_response(),
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct DeviceStartReq {
    #[serde(default)]
    client_id: String,
}

async fn api_github_device_start(Json(req): Json<DeviceStartReq>) -> Response {
    let cid = if req.client_id.trim().is_empty() {
        github::client_id_from_env()
    } else {
        req.client_id.trim().to_string()
    };
    match github::start_device_flow(&cid).await {
        Ok(d) => Json(d).into_response(),
        Err(e) => (StatusCode::BAD_REQUEST, e).into_response(),
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct DevicePollReq {
    #[serde(default)]
    client_id: String,
    device_code: String,
}

async fn api_github_device_poll(
    State(st): State<AppState>,
    Json(req): Json<DevicePollReq>,
) -> Response {
    let cid = if req.client_id.trim().is_empty() {
        github::client_id_from_env()
    } else {
        req.client_id.trim().to_string()
    };
    match github::poll_device_flow(&cid, &req.device_code).await {
        Ok(poll) => {
            if let Some(ref user) = poll.user {
                if let Some(cfg) = st.config.write().await.as_mut() {
                    cfg.github.connected = true;
                    cfg.github.username = user.login.clone();
                    let _ = config::save(&st.data_dir, cfg);
                }
            }
            Json(poll).into_response()
        }
        Err(e) => (StatusCode::BAD_REQUEST, e).into_response(),
    }
}

async fn api_github_disconnect(State(st): State<AppState>) -> Response {
    let _ = github::clear_token();
    if let Some(cfg) = st.config.write().await.as_mut() {
        cfg.github = config::GitHubLink::default();
        let _ = config::save(&st.data_dir, cfg);
    }
    StatusCode::OK.into_response()
}

async fn api_github_repos() -> Response {
    let Some(tok) = github::stored_token() else {
        return (StatusCode::UNAUTHORIZED, "GitHub is not connected.").into_response();
    };
    match github::list_repos(&tok).await {
        Ok(repos) => Json(repos).into_response(),
        Err(e) => (StatusCode::BAD_REQUEST, e).into_response(),
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct GitHubRepoActionReq {
    workspace_path: String,
    clone_url: String,
    full_name: String,
}

async fn api_github_clone(
    State(st): State<AppState>,
    Json(req): Json<GitHubRepoActionReq>,
) -> Response {
    let Some((bin, _)) = git::resolve("").await else {
        return (StatusCode::BAD_REQUEST, "git binary not found on PATH.").into_response();
    };
    let dest = workspace::resolve_root(&req.workspace_path);
    let tok = github::stored_token();
    match git::clone_into(&bin, &req.clone_url, &dest, tok.as_deref()).await {
        Ok(message) => {
            if let Some(cfg) = st.config.write().await.as_mut() {
                cfg.github.connected = true;
                cfg.github.repo_full_name = req.full_name.clone();
                cfg.github.remote_url = req.clone_url.clone();
                let _ = config::save(&st.data_dir, cfg);
            }
            Json(serde_json::json!({ "ok": true, "message": message, "path": workspace::display_path(&dest) })).into_response()
        }
        Err(e) => (StatusCode::BAD_REQUEST, e).into_response(),
    }
}

async fn api_github_link(
    State(st): State<AppState>,
    Json(req): Json<GitHubRepoActionReq>,
) -> Response {
    let Some((bin, _)) = git::resolve("").await else {
        return (StatusCode::BAD_REQUEST, "git binary not found on PATH.").into_response();
    };
    let root = workspace::resolve_root(&req.workspace_path);
    let tok = github::stored_token();
    match git::link_remote(&bin, &root, &req.clone_url, tok.as_deref()).await {
        Ok(message) => {
            if let Some(cfg) = st.config.write().await.as_mut() {
                cfg.github.connected = true;
                cfg.github.repo_full_name = req.full_name.clone();
                cfg.github.remote_url = req.clone_url.clone();
                let _ = config::save(&st.data_dir, cfg);
            }
            Json(serde_json::json!({ "ok": true, "message": message })).into_response()
        }
        Err(e) => (StatusCode::BAD_REQUEST, e).into_response(),
    }
}

/* ---------------- composio ---------------- */

async fn api_composio_status(State(st): State<AppState>) -> Response {
    let cache = composio::load_cache(&st.data_dir);
    let has_key = composio::stored_key().is_some();
    Json(serde_json::json!({
        "connected": cache.connected && has_key,
        "hasKey": has_key,
        "keyHint": cache.key_hint,
        "items": cache.items,
    }))
    .into_response()
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ComposioVerifyReq {
    #[serde(default)]
    api_key: String,
}

async fn api_composio_verify(
    State(st): State<AppState>,
    Json(req): Json<ComposioVerifyReq>,
) -> Response {
    let key = if req.api_key.trim().is_empty() {
        composio::stored_key().unwrap_or_default()
    } else {
        req.api_key.trim().to_string()
    };
    match composio::verify_and_fetch(&st.data_dir, &key).await {
        Ok(cache) => {
            if let Some(cfg) = st.config.write().await.as_mut() {
                cfg.composio = config::ComposioLink {
                    connected: true,
                    key_hint: cache.key_hint.clone(),
                    toolkit_count: cache.items.len(),
                };
                let _ = config::save(&st.data_dir, cfg);
            }
            Json(cache).into_response()
        }
        Err(e) => (StatusCode::BAD_REQUEST, e).into_response(),
    }
}

async fn api_composio_delete(State(st): State<AppState>) -> Response {
    let _ = composio::clear_key(&st.data_dir);
    if let Some(cfg) = st.config.write().await.as_mut() {
        cfg.composio = config::ComposioLink::default();
        let _ = config::save(&st.data_dir, cfg);
    }
    StatusCode::OK.into_response()
}

/* ---------------- chat ---------------- */

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ChatAttachment {
    path: String,
    name: String,
    #[serde(default)]
    size: u64,
    #[serde(default)]
    kind: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ChatReq {
    message: String,
    #[serde(default)]
    attachments: Vec<ChatAttachment>,
    #[serde(default)]
    skills: Vec<String>,
    #[serde(default)]
    agent_ids: Vec<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ChatResp {
    chat_id: String,
    agent_ids: Vec<String>,
}

/// Build the agent definition + reply for one called agent.
async fn prepare_agent(
    st: &AppState,
    cfg: &Config,
    agent_id: &str,
    message: &str,
    attachments: &[sim::Attachment],
    skills: &[String],
) -> Option<(agents::AgentDef, config::ConfigAgent, String)> {
    let ca = cfg.agents.iter().find(|a| a.id == agent_id)?.clone();
    let def = agents::find(&st.catalog, agent_id)
        .cloned()
        .unwrap_or_else(|| agents::AgentDef {
            id: ca.id.clone(),
            name: ca.display_name.clone(),
            description: String::new(),
            emoji: ca.emoji.clone(),
            color: ca.color.clone(),
            vibe: String::new(),
            division: ca.division.clone(),
            division_label: ca.division_label.clone(),
            division_color: ca.color.clone(),
            headers: Vec::new(),
            responsibilities: Vec::new(),
            skills: Vec::new(),
            tools: Vec::new(),
            capabilities: Vec::new(),
            default_title: String::new(),
            default_traits: Vec::new(),
        });
    let def = agents::AgentDef {
        name: ca.display_name.clone(),
        emoji: ca.emoji.clone(),
        ..def
    };
    let reply = sim::build_reply(&def, cfg, &ca, message, attachments, skills);
    Some((def, ca, reply))
}

async fn api_chat(State(st): State<AppState>, Json(req): Json<ChatReq>) -> Response {
    let cfg = st.config.read().await.clone();
    let Some(cfg) = cfg else {
        return (StatusCode::CONFLICT, "Finish onboarding first.").into_response();
    };
    if req.message.trim().is_empty() && req.attachments.is_empty() {
        return (StatusCode::BAD_REQUEST, "Empty message.").into_response();
    }

    let requested: Vec<String> = req
        .agent_ids
        .iter()
        .filter(|id| cfg.agents.iter().any(|a| &a.id == *id))
        .cloned()
        .collect();
    let selected = if requested.is_empty() {
        sim::select_agents(&req.message, &cfg)
    } else {
        requested
    };
    if selected.is_empty() {
        return (StatusCode::CONFLICT, "No agents on the roster.").into_response();
    }

    let attachments: Vec<sim::Attachment> = req
        .attachments
        .iter()
        .map(|a| sim::Attachment {
            path: a.path.clone(),
            name: a.name.clone(),
            size: a.size,
            kind: if a.kind.is_empty() {
                "text".into()
            } else {
                a.kind.clone()
            },
        })
        .collect();
    let skills: Vec<String> = req.skills.clone();

    let prov_cfg = st.providers.read().await.clone();
    // Pre-flight route check so free-only restrictions / missing keys fail cleanly
    // before spawning agent shifts.
    let mut routes: Vec<(String, providers::ResolvedRoute)> = Vec::new();
    for agent_id in &selected {
        match providers::resolve_route(&prov_cfg, agent_id) {
            Ok(r) => routes.push((agent_id.clone(), r)),
            Err(e) => {
                return (StatusCode::FORBIDDEN, e).into_response();
            }
        }
    }

    let chat_id = format!("chat-{}", st.counter.fetch_add(1, Ordering::Relaxed));
    let mut usage_guard = st.usage.write().await;
    for (agent_id, route) in routes {
        let Some((def, ca, sim_reply)) =
            prepare_agent(&st, &cfg, &agent_id, &req.message, &attachments, &skills).await
        else {
            continue;
        };
        match route {
            providers::ResolvedRoute::Simulation => {
                usage_guard.count_message(&agent_id, sim_reply.len());
                usage_guard.count_shift(&agent_id);
                tokio::spawn(sim::run_shift(
                    st.tx.clone(),
                    def,
                    sim_reply,
                    chat_id.clone(),
                    agent_id.clone(),
                ));
            }
            live_route => {
                usage_guard.count_shift(&agent_id);
                let sys_prompt =
                    providers::build_system_prompt(&def, &cfg, &ca, &skills, &attachments);
                let st_clone = st.clone();
                let user_msg = req.message.clone();
                let cid = chat_id.clone();
                let aid = agent_id.clone();
                tokio::spawn(async move {
                    let (chars, tokens) = providers::run_live_shift(
                        st_clone.tx.clone(),
                        live_route,
                        sys_prompt,
                        user_msg,
                        cid,
                        aid.clone(),
                    )
                    .await;
                    let mut ug = st_clone.usage.write().await;
                    ug.count_message(&aid, chars);
                    if tokens > 0 {
                        ug.count_api(tokens);
                    }
                    let snap = ug.clone();
                    drop(ug);
                    let _ = usage::save(&st_clone.data_dir, &snap);
                    let _ = st_clone.tx.send(Event::Usage { usage: snap });
                });
            }
        }
    }
    let snapshot = usage_guard.clone();
    drop(usage_guard);
    let _ = usage::save(&st.data_dir, &snapshot);
    let _ = st.tx.send(Event::Usage { usage: snapshot });

    // Remember any attached skills on the company record.
    if !skills.is_empty() {
        let mut guard = st.config.write().await;
        if let Some(c) = guard.as_mut() {
            for s in &skills {
                if !c
                    .extensions
                    .iter()
                    .any(|e| e.name == *s && e.kind == "skill")
                {
                    c.extensions.push(config::Extension {
                        kind: "skill".into(),
                        name: s.clone(),
                        source: "composer".into(),
                        enabled: true,
                    });
                }
            }
            let snapshot_cfg = c.clone();
            drop(guard);
            let _ = config::save(&st.data_dir, &snapshot_cfg);
        }
    }

    Json(ChatResp {
        chat_id,
        agent_ids: selected,
    })
    .into_response()
}

/* ---------------- loop scheduler ---------------- */

async fn fire_loop(st: &AppState, task: &loops::LoopTask) {
    let cfg = st.config.read().await.clone();
    let Some(cfg) = cfg else { return };
    let prov_cfg = st.providers.read().await.clone();
    let chat_id = format!("{}-{}", task.id, now());
    let mut usage_guard = st.usage.write().await;
    for agent_id in &task.agent_ids {
        let Ok(route) = providers::resolve_route(&prov_cfg, agent_id) else {
            continue;
        };
        let Some((def, ca, reply)) =
            prepare_agent(st, &cfg, agent_id, &task.prompt, &[], &[]).await
        else {
            continue;
        };
        usage_guard.count_shift(agent_id);
        let _ = st.tx.send(Event::LoopRun {
            loop_id: task.id.clone(),
            name: task.name.clone(),
            agent_id: agent_id.clone(),
            chat_id: chat_id.clone(),
        });
        match route {
            providers::ResolvedRoute::Simulation => {
                usage_guard.count_message(agent_id, reply.len());
                tokio::spawn(sim::run_shift(
                    st.tx.clone(),
                    def,
                    reply,
                    chat_id.clone(),
                    agent_id.clone(),
                ));
            }
            live_route => {
                let sys_prompt = providers::build_system_prompt(&def, &cfg, &ca, &[], &[]);
                let st_clone = st.clone();
                let prompt = task.prompt.clone();
                let cid = chat_id.clone();
                let aid = agent_id.clone();
                tokio::spawn(async move {
                    let (chars, tokens) = providers::run_live_shift(
                        st_clone.tx.clone(),
                        live_route,
                        sys_prompt,
                        prompt,
                        cid,
                        aid.clone(),
                    )
                    .await;
                    let mut ug = st_clone.usage.write().await;
                    ug.count_message(&aid, chars);
                    if tokens > 0 {
                        ug.count_api(tokens);
                    }
                    let snap = ug.clone();
                    drop(ug);
                    let _ = usage::save(&st_clone.data_dir, &snap);
                    let _ = st_clone.tx.send(Event::Usage { usage: snap });
                });
            }
        }
    }
    usage_guard.count_loop();
    let snapshot = usage_guard.clone();
    drop(usage_guard);
    let _ = usage::save(&st.data_dir, &snapshot);
    let _ = st.tx.send(Event::Usage { usage: snapshot });
}

async fn loop_scheduler(st: AppState) {
    let mut ticker = tokio::time::interval(std::time::Duration::from_secs(5));
    ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    loop {
        ticker.tick().await;
        let due: Vec<loops::LoopTask> = {
            let mut list = st.loops.write().await;
            let now = now();
            let due: Vec<_> = list
                .iter()
                .filter(|t| t.enabled && t.next_run <= now)
                .cloned()
                .collect();
            for t in list.iter_mut() {
                if t.enabled && t.next_run <= now {
                    t.next_run = now + t.interval_sec.max(10);
                    t.last_run = Some(now);
                    t.runs += 1;
                }
            }
            if !due.is_empty() {
                let _ = loops::save(&st.data_dir, &list);
            }
            due
        };
        for task in due {
            fire_loop(&st, &task).await;
        }
    }
}

/* ---------------- websocket ---------------- */

async fn ws_handler(ws: WebSocketUpgrade, State(st): State<AppState>) -> Response {
    ws.on_upgrade(move |socket| handle_socket(socket, st))
}

async fn handle_socket(mut socket: WebSocket, st: AppState) {
    let mut rx = st.tx.subscribe();
    let usage_now = st.usage.read().await.clone();
    if let Ok(text) = serde_json::to_string(&Event::Usage { usage: usage_now }) {
        let _ = socket.send(Message::text(text)).await;
    }
    loop {
        tokio::select! {
            ev = rx.recv() => {
                match ev {
                    Ok(ev) => {
                        let Ok(text) = serde_json::to_string(&ev) else { continue };
                        if socket.send(Message::text(text)).await.is_err() {
                            break;
                        }
                    }
                    Err(broadcast::error::RecvError::Lagged(_)) => continue,
                    Err(broadcast::error::RecvError::Closed) => break,
                }
            }
            msg = socket.recv() => {
                if msg.is_none() {
                    break;
                }
            }
        }
    }
}

/* ---------------- static files ---------------- */

fn content_type(path: &str) -> &'static str {
    match path.rsplit('.').next().unwrap_or("") {
        "html" => "text/html; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "js" => "text/javascript; charset=utf-8",
        "json" => "application/json",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "ico" => "image/x-icon",
        _ => "application/octet-stream",
    }
}

async fn static_handler(uri: axum::http::Uri) -> Response {
    let requested = uri.path().trim_start_matches('/');
    let rel = if requested.is_empty() {
        "static/index.html"
    } else {
        requested
    };
    if rel.contains("..") {
        return StatusCode::FORBIDDEN.into_response();
    }
    let path = workspace::project_root().join(rel);
    match tokio::fs::read(path).await {
        Ok(bytes) => ([(header::CONTENT_TYPE, content_type(rel))], bytes).into_response(),
        Err(_) => (StatusCode::NOT_FOUND, "Not found").into_response(),
    }
}

#[tokio::main]
async fn main() {
    let mut agency_arg: Option<String> = None;
    let mut port: u16 = 8787;
    let mut args = std::env::args().skip(1);
    while let Some(a) = args.next() {
        match a.as_str() {
            "--agency" => agency_arg = args.next(),
            "--port" => {
                port = args
                    .next()
                    .and_then(|p| p.parse::<u16>().ok())
                    .unwrap_or(port);
            }
            _ => {}
        }
    }

    let agency_path = agency_arg
        .map(PathBuf::from)
        .filter(|p| p.exists())
        .or_else(|| {
            ["../agency-agents-main", "./agency-agents-main"]
                .iter()
                .map(PathBuf::from)
                .find(|p| p.exists())
        })
        .unwrap_or_else(|| PathBuf::from("../agency-agents-main"));

    let catalog = agents::scan(&agency_path);
    eprintln!(
        "Loaded {} agents from {}",
        catalog.len(),
        agency_path.display()
    );

    let root_dir = workspace::project_root();
    credentials::load_dotenv(&root_dir);

    let data_dir = root_dir.join("data");
    let _ = std::fs::create_dir_all(&data_dir);

    let (tx, _) = broadcast::channel(1024);
    let state = AppState {
        catalog: Arc::new(catalog),
        config: Arc::new(RwLock::new(config::load(&data_dir))),
        providers: Arc::new(RwLock::new(providers::load(&data_dir))),
        loops: Arc::new(RwLock::new(loops::load(&data_dir))),
        usage: Arc::new(RwLock::new(usage::load(&data_dir))),
        tx,
        data_dir,
        agency_path: agency_path.clone(),
        counter: Arc::new(AtomicU64::new(1)),
    };

    tokio::spawn(loop_scheduler(state.clone()));

    let app = Router::new()
        .route("/api/state", get(api_state))
        .route("/api/agents", get(api_agents))
        .route("/api/agents/recommend", post(api_agents_recommend))
        .route("/api/crew", get(api_crew))
        .route("/api/names", get(api_names))
        .route("/api/skills", get(api_skills))
        .route("/api/skills/scan", post(api_skills_scan))
        .route("/api/usage", get(api_usage))
        .route("/api/loops", get(api_loops).post(api_loop_create))
        .route(
            "/api/loops/{id}",
            patch(api_loop_update).delete(api_loop_delete),
        )
        .route("/api/loops/{id}/run", post(api_loop_run_now))
        .route("/api/files/tree", get(api_files_tree))
        .route("/api/files/read", get(api_files_read))
        .route("/api/workspace/validate", post(api_workspace_validate))
        .route("/api/workspace/dirs", get(api_workspace_dirs))
        .route("/api/providers", get(api_providers_get))
        .route("/api/providers/byok", post(api_providers_byok_upsert))
        .route(
            "/api/providers/byok/{id}",
            delete(api_providers_byok_delete),
        )
        .route(
            "/api/providers/byok/{id}/test",
            post(api_providers_byok_test),
        )
        .route(
            "/api/providers/coding-agents/{id}/connect",
            post(api_providers_coding_agent_connect),
        )
        .route("/api/providers/free-models", get(api_providers_free_models))
        .route("/api/providers/settings", post(api_providers_settings))
        .route("/api/github/status", get(api_github_status))
        .route("/api/github/pat", post(api_github_pat))
        .route("/api/github/device/start", post(api_github_device_start))
        .route("/api/github/device/poll", post(api_github_device_poll))
        .route("/api/github/disconnect", post(api_github_disconnect))
        .route("/api/github/repos", get(api_github_repos))
        .route("/api/github/clone", post(api_github_clone))
        .route("/api/github/link", post(api_github_link))
        .route("/api/composio/status", get(api_composio_status))
        .route("/api/composio/verify", post(api_composio_verify))
        .route("/api/composio/key", delete(api_composio_delete))
        .route("/api/terminal", post(api_terminal))
        .route("/api/git/status", get(api_git_status))
        .route("/api/git/init", post(api_git_init))
        .route("/api/git/diff", get(api_git_diff))
        .route("/api/browser", get(api_browser))
        .route("/api/upload", post(api_upload))
        .route("/api/agents/profile", post(api_agent_profile))
        .route("/api/settings", post(api_settings))
        .route("/api/onboarding", post(api_onboarding))
        .route("/api/chat", post(api_chat))
        .route("/ws", get(ws_handler))
        .fallback(static_handler)
        .with_state(state);

    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    match tokio::net::TcpListener::bind(addr).await {
        Ok(listener) => {
            eprintln!("Agency City running at http://{addr}");
            if let Err(e) = axum::serve(listener, app).await {
                eprintln!("Server error: {e}");
            }
        }
        Err(e) => {
            eprintln!("Could not bind {addr}: {e}");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn def(id: &str, name: &str) -> agents::AgentDef {
        agents::AgentDef {
            id: id.to_string(),
            name: name.to_string(),
            description: format!("{name} does the thing"),
            emoji: "🤖".to_string(),
            color: "#000000".to_string(),
            vibe: String::new(),
            division: "engineering".to_string(),
            division_label: "Engineering".to_string(),
            division_color: "#3B82F6".to_string(),
            headers: Vec::new(),
            responsibilities: Vec::new(),
            skills: Vec::new(),
            tools: Vec::new(),
            capabilities: Vec::new(),
            default_title: format!("{name} Lead"),
            default_traits: vec!["pragmatic".to_string()],
        }
    }

    fn saved_agent(id: &str) -> config::ConfigAgent {
        config::ConfigAgent {
            id: id.to_string(),
            display_name: "Old Name".to_string(),
            emoji: "🛠️".to_string(),
            color: "#123456".to_string(),
            division: "engineering".to_string(),
            division_label: "Engineering".to_string(),
            role: "subagent".to_string(),
            profile: personality::Profile {
                title: "Custom Title".to_string(),
                archetype: String::new(),
                traits: vec!["precise".to_string()],
                tone: "playful".to_string(),
                verbosity: "detailed".to_string(),
                greeting: String::new(),
                catchphrase: String::new(),
                purpose: "Saved purpose".to_string(),
            },
        }
    }

    fn req(id: &str, profile: Option<personality::Profile>) -> OnboardingAgent {
        OnboardingAgent {
            id: id.to_string(),
            display_name: String::new(),
            emoji: String::new(),
            color: None,
            role: None,
            profile,
        }
    }

    #[test]
    fn keeps_saved_profile_and_fills_defaults_for_new_agents() {
        let catalog = vec![def("a", "Alpha"), def("b", "Beta")];
        let previous = vec![saved_agent("a")];
        let staff = build_staff(
            &catalog,
            Some(&previous),
            vec![req("a", None), req("b", None)],
        )
        .unwrap();
        assert_eq!(staff.len(), 2);
        // Existing member keeps their saved personality; an empty display
        // name falls back to the catalog name (clients send the saved one).
        assert_eq!(staff[0].display_name, "Alpha");
        assert_eq!(staff[0].profile.title, "Custom Title");
        assert_eq!(staff[0].profile.tone, "playful");
        // New member falls back to the catalog defaults.
        assert_eq!(staff[1].display_name, "Beta");
        assert_eq!(staff[1].profile.title, "Beta Lead");
        assert_eq!(staff[1].profile.traits, vec!["pragmatic".to_string()]);
        assert_eq!(staff[1].profile.purpose, "Beta does the thing");
        assert_eq!(staff[1].role, "subagent");
    }

    #[test]
    fn role_explicit_wins_then_saved_then_subagent() {
        let catalog = vec![def("a", "Alpha"), def("b", "Beta")];
        let mut saved = saved_agent("a");
        saved.role = "advisor".to_string();
        let previous = vec![saved];
        // Explicit role on the request wins…
        let mut r = req("a", None);
        r.role = Some("subagent".to_string());
        // …saved role applies when the request omits it…
        let staff = build_staff(&catalog, Some(&previous), vec![r, req("b", None)]).unwrap();
        assert_eq!(staff[0].role, "subagent");
        assert_eq!(staff[1].role, "subagent");
        // …and an invalid value falls back to subagent.
        let mut bad = req("a", None);
        bad.role = Some("boss".to_string());
        let staff = build_staff(&catalog, Some(&previous), vec![bad]).unwrap();
        assert_eq!(staff[0].role, "advisor");
    }

    #[test]
    fn explicit_profile_overrides_saved_one() {
        let catalog = vec![def("a", "Alpha")];
        let previous = vec![saved_agent("a")];
        let mut p = personality::Profile::default();
        p.tone = "formal".to_string();
        let staff = build_staff(&catalog, Some(&previous), vec![req("a", Some(p))]).unwrap();
        assert_eq!(staff[0].profile.tone, "formal");
    }

    #[test]
    fn unknown_agent_id_is_an_error() {
        let catalog = vec![def("a", "Alpha")];
        assert!(build_staff(&catalog, None, vec![req("nope", None)]).is_err());
    }
}
