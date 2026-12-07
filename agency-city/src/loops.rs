use serde::{Deserialize, Serialize};
use std::path::Path;

/// A recurring, self-running piece of work. When it comes due the named
/// agents walk to HQ and report back — all computed locally.
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LoopTask {
    pub id: String,
    pub name: String,
    pub prompt: String,
    pub agent_ids: Vec<String>,
    /// How often it fires, in seconds.
    pub interval_sec: u64,
    /// Unix seconds of the next run.
    pub next_run: u64,
    pub enabled: bool,
    pub last_run: Option<u64>,
    pub runs: u64,
    pub created_at: u64,
}

pub fn now() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

pub fn load(data_dir: &Path) -> Vec<LoopTask> {
    let p = data_dir.join("loops.json");
    std::fs::read_to_string(p)
        .ok()
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default()
}

pub fn save(data_dir: &Path, tasks: &[LoopTask]) -> std::io::Result<()> {
    std::fs::write(
        data_dir.join("loops.json"),
        serde_json::to_string_pretty(tasks)?,
    )
}

/// Human-readable countdown, e.g. "in 4m 12s".
pub fn countdown(next_run: u64) -> String {
    let delta = next_run.saturating_sub(now());
    if delta == 0 {
        return "now".into();
    }
    let h = delta / 3600;
    let m = (delta % 3600) / 60;
    let s = delta % 60;
    if h > 0 {
        format!("in {h}h {m}m")
    } else if m > 0 {
        format!("in {m}m {s}s")
    } else {
        format!("in {s}s")
    }
}
