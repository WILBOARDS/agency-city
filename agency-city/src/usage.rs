use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::Path;

/// Per-agent counters.
#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentUsage {
    pub shifts: u64,
    pub messages: u64,
    pub chars: u64,
}

/// Per-day counters.
#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DayUsage {
    pub messages: u64,
    pub shifts: u64,
    pub loop_runs: u64,
    pub chars: u64,
}

/// Everything the usage report shows.
///
/// `api_calls` and `api_tokens` are deliberately always zero: Agency City
/// runs every reply locally from the agent's own definition file, so the
/// agency never spends a provider token.
#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Usage {
    pub messages: u64,
    pub agent_shifts: u64,
    pub loop_runs: u64,
    pub terminal_runs: u64,
    pub file_reads: u64,
    pub browser_loads: u64,
    /// Always 0 — local simulation, no provider calls.
    pub api_calls: u64,
    /// Always 0 — local simulation, no provider tokens.
    pub api_tokens: u64,
    pub chars_processed: u64,
    /// Rough local estimate (chars / 4) of how much text the agency handled.
    pub est_tokens: u64,
    #[serde(default)]
    pub per_agent: BTreeMap<String, AgentUsage>,
    #[serde(default)]
    pub per_day: BTreeMap<String, DayUsage>,
}

impl Usage {
    pub fn count_message(&mut self, agent_id: &str, chars: usize) {
        self.messages += 1;
        self.chars_processed += chars as u64;
        self.est_tokens += (chars / 4) as u64;
        let day = today();
        self.per_day.entry(day.clone()).or_default().messages += 1;
        self.per_day.get_mut(&day).unwrap().chars += chars as u64;
        let e = self.per_agent.entry(agent_id.to_string()).or_default();
        e.messages += 1;
        e.chars += chars as u64;
    }

    pub fn count_shift(&mut self, agent_id: &str) {
        self.agent_shifts += 1;
        let day = today();
        self.per_day.entry(day).or_default().shifts += 1;
        self.per_agent
            .entry(agent_id.to_string())
            .or_default()
            .shifts += 1;
    }

    pub fn count_loop(&mut self) {
        self.loop_runs += 1;
        let day = today();
        self.per_day.entry(day).or_default().loop_runs += 1;
    }

    pub fn count_terminal(&mut self) {
        self.terminal_runs += 1;
    }

    pub fn count_file_read(&mut self) {
        self.file_reads += 1;
    }

    pub fn count_browser(&mut self) {
        self.browser_loads += 1;
    }

    pub fn count_api(&mut self, tokens: u64) {
        self.api_calls += 1;
        self.api_tokens += tokens;
    }
}

pub fn today() -> String {
    // Days since epoch — no chrono dependency needed.
    let secs = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let day = secs / 86_400;
    // 1970-01-01 was a Thursday; offset so day 0 => 1970-01-01.
    let mut y = 1970i64;
    let mut m = 1u32;
    let d: u32;
    let mut left = day as i64;
    loop {
        let leap = (y % 4 == 0 && y % 100 != 0) || y % 400 == 0;
        let dim = match m {
            1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
            4 | 6 | 9 | 11 => 30,
            _ => {
                if leap {
                    29
                } else {
                    28
                }
            }
        };
        if left < dim as i64 {
            d = left as u32 + 1;
            break;
        }
        left -= dim as i64;
        m += 1;
        if m > 12 {
            m = 1;
            y += 1;
        }
    }
    format!("{:04}-{:02}-{:02}", y, m, d)
}

pub fn load(data_dir: &Path) -> Usage {
    let p = data_dir.join("usage.json");
    std::fs::read_to_string(p)
        .ok()
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default()
}

pub fn save(data_dir: &Path, u: &Usage) -> std::io::Result<()> {
    std::fs::write(
        data_dir.join("usage.json"),
        serde_json::to_string_pretty(u)?,
    )
}
