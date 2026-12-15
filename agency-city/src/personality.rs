use serde::{Deserialize, Serialize};

/// The editable personality of one agent. Stored on the config agent so it
/// survives restarts; empty fields fall back to the agent's own .md file.
#[derive(Clone, Serialize, Deserialize, Default)]
pub struct Profile {
    /// Job title shown on the office door, e.g. "Frontend Lead".
    #[serde(default)]
    pub title: String,
    /// One-line archetype, e.g. "The Pragmatist".
    #[serde(default)]
    pub archetype: String,
    /// Free-form trait chips, e.g. ["precise", "playful"].
    #[serde(default)]
    pub traits: Vec<String>,
    /// Conversational tone.
    #[serde(default)]
    pub tone: String,
    /// "brief" | "normal" | "detailed".
    #[serde(default)]
    pub verbosity: String,
    /// Custom greeting the agent uses when it clocks in.
    #[serde(default)]
    pub greeting: String,
    /// A line the agent signs off with.
    #[serde(default)]
    pub catchphrase: String,
    /// Role and objectives inside the user's company (configured in Stage 2 / Crew).
    #[serde(default)]
    pub purpose: String,
}

/// Trait chips offered in the personality editor.
pub const TRAITS: &[&str] = &[
    "precise",
    "pragmatic",
    "playful",
    "diplomatic",
    "bold",
    "analytical",
    "creative",
    "patient",
    "rigorous",
    "warm",
    "blunt",
    "curious",
    "strategic",
    "meticulous",
    "calm",
    "energetic",
    "skeptical",
    "collaborative",
    "decisive",
    "empathetic",
];

pub const ARCHETYPES: &[&str] = &[
    "The Pragmatist",
    "The Perfectionist",
    "The Fixer",
    "The Researcher",
    "The Storyteller",
    "The Operator",
    "The Guardian",
    "The Catalyst",
    "The Analyst",
    "The Architect",
];

pub const TONES: &[&str] = &[
    "neutral",
    "warm",
    "direct",
    "formal",
    "playful",
    "blunt",
    "encouraging",
];

pub const VERBOSITY: &[&str] = &["brief", "normal", "detailed"];

/// A friendly first name the town can call a resident.
pub const NAMES: &[&str] = &[
    "Bob", "Ada", "Grace", "Alan", "Linus", "Maya", "Iris", "Kai", "Nova", "Leo", "Zoe", "Finn",
    "Remy", "Sage", "Otto", "Lena", "Juno", "Ezra", "Milo", "Aria", "Nils", "Cora", "Hugo", "Vera",
    "Theo", "Rhea", "Sven", "Nina", "Dara", "Felix", "Wren", "Otis", "Yara", "Bo", "Ines", "Rune",
    "Pia", "Ezra", "Luca", "Sana",
];

/// Default name for an agent id when the user has not named it yet.
pub fn default_name_for(id: &str) -> String {
    // Deterministic pick so the same agent keeps the same nickname.
    let mut h: u64 = 1469598103934665603;
    for b in id.as_bytes() {
        h ^= *b as u64;
        h = h.wrapping_mul(1099511628211);
    }
    NAMES[(h % NAMES.len() as u64) as usize].to_string()
}
