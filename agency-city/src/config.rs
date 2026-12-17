pub use crate::personality::Profile;
use serde::{Deserialize, Serialize};
use std::path::Path;

/// One agent the user picked during onboarding, with the personal overrides
/// (display name, emoji, personality, purpose) they gave it.
#[derive(Clone, Serialize, Deserialize)]
pub struct ConfigAgent {
    pub id: String,
    #[serde(rename = "displayName")]
    pub display_name: String,
    pub emoji: String,
    pub color: String,
    pub division: String,
    #[serde(rename = "divisionLabel")]
    pub division_label: String,
    /// Role in the agent team: "advisor" or "subagent" (empty = subagent).
    #[serde(default)]
    pub role: String,
    /// Editable personality & purpose. Missing in older configs → defaults.
    #[serde(default)]
    pub profile: Profile,
}

/// An optional extension imported at onboarding: a skill, a plugin, or an
/// MCP server (local or Composio-connected).
#[derive(Clone, Serialize, Deserialize, Default)]
pub struct Extension {
    /// "skill" | "plugin" | "mcp"
    pub kind: String,
    pub name: String,
    #[serde(default)]
    pub source: String,
    #[serde(default = "default_true")]
    pub enabled: bool,
}

/// Non-secret GitHub link metadata (token is stored in OS credential storage).
#[derive(Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct GitHubLink {
    #[serde(default)]
    pub connected: bool,
    #[serde(default)]
    pub username: String,
    #[serde(default)]
    pub repo_full_name: String,
    #[serde(default)]
    pub remote_url: String,
}

/// Non-secret Composio link metadata (API key is stored in OS credential storage).
#[derive(Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ComposioLink {
    #[serde(default)]
    pub connected: bool,
    #[serde(default)]
    pub key_hint: String,
    #[serde(default)]
    pub toolkit_count: usize,
}

fn default_true() -> bool {
    true
}

#[derive(Clone, Serialize, Deserialize)]
pub struct Config {
    #[serde(rename = "companyName")]
    pub company_name: String,
    #[serde(rename = "userName")]
    pub user_name: String,
    #[serde(default)]
    pub purpose: String,
    /// Industry category chosen at onboarding (optional; recommendations come
    /// primarily from the company description).
    #[serde(default)]
    pub category: String,
    /// Folder where the agents' task files live.
    #[serde(default, rename = "workspacePath")]
    pub workspace_path: String,
    #[serde(default)]
    pub extensions: Vec<Extension>,
    /// Active provider summary ("simulation", "byok", "coding_agent", "free_only").
    #[serde(default)]
    pub provider: String,
    #[serde(rename = "agencyPath")]
    pub agency_path: String,
    #[serde(default)]
    pub agents: Vec<ConfigAgent>,
    /// Git binary to use. Empty → whatever is on PATH.
    #[serde(default, rename = "gitPath")]
    pub git_path: String,
    /// Extra folder scanned for skills on top of the built-in ones.
    #[serde(default, rename = "skillsPath")]
    pub skills_path: String,
    #[serde(default)]
    pub github: GitHubLink,
    #[serde(default)]
    pub composio: ComposioLink,
}

pub fn path(data_dir: &Path) -> std::path::PathBuf {
    data_dir.join("config.json")
}

pub fn load(data_dir: &Path) -> Option<Config> {
    let raw = std::fs::read_to_string(path(data_dir)).ok()?;
    let mut cfg: Config = serde_json::from_str(&raw).ok()?;
    // An older config may not name a work site. Resolve the default once so
    // every client sees the same absolute folder.
    if cfg.workspace_path.trim().is_empty() {
        cfg.workspace_path = crate::workspace::display_path(&crate::workspace::resolve_root(""));
    }
    Some(cfg)
}

pub fn save(data_dir: &Path, cfg: &Config) -> std::io::Result<()> {
    let json = serde_json::to_string_pretty(cfg)?;
    std::fs::write(path(data_dir), json)
}
