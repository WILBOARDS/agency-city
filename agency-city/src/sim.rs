use crate::agents::AgentDef;
use crate::config::{Config, ConfigAgent};
use crate::events::Event;
use serde::Serialize;
use tokio::sync::broadcast::Sender;

/// A file handed to an agent with a message.
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Attachment {
    pub path: String,
    pub name: String,
    pub size: u64,
    pub kind: String,
}

/// Pick which agent(s) a chat message calls.
///
/// - An explicit agent list from the composer wins.
/// - `@mention` tokens matching an agent's display name call that agent
///   directly (up to three).
/// - Otherwise the agent whose name/description/division shares the most
///   words with the message wins.
/// - No signal at all: the first agent on the roster.
pub fn select_agents(message: &str, cfg: &Config) -> Vec<String> {
    let agents = &cfg.agents;
    let norm = |s: &str| s.to_lowercase().replace([' ', '-', '_', '.'], "");

    let mut mentioned: Vec<String> = Vec::new();
    for token in message.split_whitespace() {
        let Some(tok) = token.strip_prefix('@') else {
            continue;
        };
        let tok = norm(tok.trim_matches(|c: char| !c.is_ascii_alphanumeric()));
        if tok.is_empty() {
            continue;
        }
        for a in agents {
            let display = norm(&a.display_name);
            if display.starts_with(&tok) || tok.starts_with(&display) {
                if !mentioned.contains(&a.id) {
                    mentioned.push(a.id.clone());
                }
                break;
            }
        }
    }
    if !mentioned.is_empty() {
        return mentioned.into_iter().take(3).collect();
    }

    let msg_words: Vec<String> = message
        .split(|c: char| !c.is_ascii_alphanumeric())
        .filter(|w| w.len() > 2)
        .map(|w| w.to_lowercase())
        .collect();
    if msg_words.is_empty() {
        return agents
            .first()
            .map(|a| vec![a.id.clone()])
            .unwrap_or_default();
    }

    let mut best: Option<(&ConfigAgent, usize)> = None;
    for a in agents {
        let hay = format!(
            "{} {} {} {} {} {}",
            a.display_name, a.id, a.division, a.division_label, a.profile.title, a.profile.purpose
        )
        .to_lowercase();
        let score = msg_words.iter().filter(|w| hay.contains(*w)).count();
        if score > 0 && best.is_none_or(|(_, s)| score > s) {
            best = Some((a, score));
        }
    }
    match best {
        Some((a, _)) => vec![a.id.clone()],
        None => agents
            .first()
            .map(|a| vec![a.id.clone()])
            .unwrap_or_default(),
    }
}

fn truncate(s: &str, max: usize) -> String {
    if s.chars().count() <= max {
        s.to_string()
    } else {
        s.chars().take(max).collect::<String>() + "…"
    }
}

fn human_size(n: u64) -> String {
    if n < 1024 {
        format!("{n} B")
    } else if n < 1024 * 1024 {
        format!("{:.1} KB", n as f64 / 1024.0)
    } else {
        format!("{:.1} MB", n as f64 / (1024.0 * 1024.0))
    }
}

/// Compose the reply locally from the agent's own .md definition plus the
/// personality the user gave it. Nothing leaves this machine.
pub fn build_reply(
    agent: &AgentDef,
    cfg: &Config,
    ca: &ConfigAgent,
    message: &str,
    attachments: &[Attachment],
    skills: &[String],
) -> String {
    let p = &ca.profile;
    let task = truncate(message.trim(), 200);
    let name = &ca.display_name;
    let title = if p.title.is_empty() {
        agent.division_label.clone()
    } else {
        p.title.clone()
    };
    let verbosity = if p.verbosity.is_empty() {
        "normal"
    } else {
        &p.verbosity
    };
    let plan_count = match verbosity {
        "brief" => 1,
        "detailed" => 5,
        _ => 3,
    };

    let opening = if p.greeting.is_empty() {
        match p.tone.as_str() {
            "blunt" => format!("{}. — {name}, {title}.", cfg.user_name),
            "formal" => format!("Good day, {}. This is {name}, {title}.", cfg.user_name),
            _ => format!(
                "Hi {}! — {name}, {title}, at {}.",
                cfg.user_name, cfg.company_name
            ),
        }
    } else {
        p.greeting
            .replace("{user}", &cfg.user_name)
            .replace("{name}", name)
    };

    let mut plan = String::new();
    if !agent.headers.is_empty() {
        plan.push_str(
            "

Here's how I'll run it:
",
        );
        for (i, h) in agent.headers.iter().take(plan_count).enumerate() {
            plan.push_str(&format!(
                "  {}. {}
",
                i + 1,
                h
            ));
        }
    }

    let mut context = String::new();
    if !attachments.is_empty() {
        let list: Vec<String> = attachments
            .iter()
            .map(|a| format!("{} ({})", a.name, human_size(a.size)))
            .collect();
        context.push_str(&format!(
            "

I've opened {} for you.",
            list.join(", ")
        ));
        if let Some(first) = attachments.first() {
            if first.kind == "text" {
                context.push_str(" It's in the work site and I've read it.");
            } else {
                context.push_str(" It's in the work site — I'll work from it.");
            }
        }
    }
    if !skills.is_empty() {
        context.push_str(&format!(
            "

Loaded {} for this one.",
            skills
                .iter()
                .map(|s| format!("🧩 {s}"))
                .collect::<Vec<_>>()
                .join(", ")
        ));
    }
    if !p.traits.is_empty() {
        context.push_str(&format!(
            "

Approach: {}.",
            p.traits.join(", ")
        ));
    }

    let vibe = if agent.vibe.is_empty() {
        format!("I take {} seriously.", agent.division_label.to_lowercase())
    } else {
        agent.vibe.clone()
    };

    let signoff = if p.catchphrase.is_empty() {
        match p.tone.as_str() {
            "playful" => format!(
                "

That's the plan. ✨ {name} out."
            ),
            "encouraging" => format!(
                "

We've got this — I'll report back shortly."
            ),
            "formal" => "

I will report back with the first results."
                .to_string(),
            _ => format!(
                "

{}. I'll report back with the first results — @ anyone else on the floor if you want extra hands.",
                vibe
            ),
        }
    } else {
        format!(
            "

{}",
            p.catchphrase
        )
    };

    let clocked_raw = match p.tone.as_str() {
        "blunt" => "I'm at the desk.".to_string(),
        _ => "just clocked in at HQ. 🏢".to_string(),
    };
    // A custom greeting is a full sentence, so the next clause starts a new
    // one; the built-in greeting ends in a comma and keeps the lower case.
    let clocked = {
        let tail = opening.trim_end();
        let starts_new_sentence = tail.ends_with('.') || tail.ends_with('!') || tail.ends_with('?');
        if starts_new_sentence {
            let mut t = clocked_raw.clone();
            if let Some(first) = t.get_mut(0..1) {
                first.make_ascii_uppercase();
            }
            t
        } else {
            clocked_raw.clone()
        }
    };

    format!(
        "{opening} {clocked}

On it: “{task}”{plan}{context}{signoff}"
    )
}

/// Full shift for one called agent:
/// walk house → HQ, work, stream the reply, stay a while, walk home.
pub async fn run_shift(
    tx: Sender<Event>,
    _agent: AgentDef,
    reply: String,
    chat_id: String,
    agent_id: String,
) {
    let send = |e: Event| {
        let _ = tx.send(e);
    };

    send(Event::AgentState {
        agent_id: agent_id.clone(),
        state: "walking".into(),
    });
    tokio::time::sleep(std::time::Duration::from_millis(3800)).await;

    send(Event::AgentState {
        agent_id: agent_id.clone(),
        state: "working".into(),
    });
    tokio::time::sleep(std::time::Duration::from_millis(1400)).await;

    send(Event::ChatStart {
        chat_id: chat_id.clone(),
        agent_id: agent_id.clone(),
    });

    // Stream a couple of words at a time so it feels like live typing.
    let mut chunk = String::new();
    let mut words = reply.split_inclusive(' ');
    let mut i = 0u64;
    while let Some(word) = words.next() {
        chunk.push_str(word);
        if chunk.len() >= 12 {
            send(Event::ChatDelta {
                chat_id: chat_id.clone(),
                agent_id: agent_id.clone(),
                text: std::mem::take(&mut chunk),
            });
            i += 1;
            let jitter = (i * 37) % 40;
            tokio::time::sleep(std::time::Duration::from_millis(45 + jitter)).await;
        }
    }
    if !chunk.is_empty() {
        send(Event::ChatDelta {
            chat_id: chat_id.clone(),
            agent_id: agent_id.clone(),
            text: chunk,
        });
    }

    send(Event::ChatEnd {
        chat_id: chat_id.clone(),
        agent_id: agent_id.clone(),
    });

    // Stay at the desk for a while, then head back home.
    tokio::time::sleep(std::time::Duration::from_secs(45)).await;
    send(Event::AgentState {
        agent_id: agent_id.clone(),
        state: "walkingHome".into(),
    });
    tokio::time::sleep(std::time::Duration::from_millis(3800)).await;
    send(Event::AgentState {
        agent_id,
        state: "home".into(),
    });
}
