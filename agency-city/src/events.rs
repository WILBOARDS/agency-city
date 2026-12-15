use crate::usage::Usage;
use serde::Serialize;

/// Live events pushed to every connected browser over /ws.
#[derive(Clone, Serialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Event {
    /// "walking" | "working" | "walkingHome" | "home"
    AgentState {
        agent_id: String,
        state: String,
    },
    ChatStart {
        chat_id: String,
        agent_id: String,
    },
    ChatDelta {
        chat_id: String,
        agent_id: String,
        text: String,
    },
    ChatEnd {
        chat_id: String,
        agent_id: String,
    },
    /// A scheduled loop fired and this agent is on the way to HQ.
    LoopRun {
        loop_id: String,
        name: String,
        agent_id: String,
        chat_id: String,
    },
    Terminal {
        session_id: String,
        stream: String,
        text: String,
    },
    TerminalEnd {
        session_id: String,
        exit_code: i32,
    },
    Usage {
        usage: Usage,
    },
}
