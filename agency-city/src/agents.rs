use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::path::Path;
use walkdir::WalkDir;

/// One agent, parsed from a `<division>/<file>.md` in the agency folder.
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentDef {
    pub id: String,
    pub name: String,
    pub description: String,
    pub emoji: String,
    pub color: String,
    pub vibe: String,
    pub division: String,
    pub division_label: String,
    pub division_color: String,
    /// `##` section headers from the .md body, used by the simulation to
    /// ground the agent's canned replies in its own definition.
    pub headers: Vec<String>,
    /// Extracted responsibilities / mission bullets for onboarding inspection.
    #[serde(default)]
    pub responsibilities: Vec<String>,
    /// Extracted skills / specialties mentioned in frontmatter or body.
    #[serde(default)]
    pub skills: Vec<String>,
    /// Extracted tools mentioned in frontmatter or body.
    #[serde(default)]
    pub tools: Vec<String>,
    /// Extracted capabilities / deliverables.
    #[serde(default)]
    pub capabilities: Vec<String>,
    /// Suggested default job title parsed from the agent's markdown definition.
    #[serde(default)]
    pub default_title: String,
    /// Suggested default traits parsed from the agent's markdown definition.
    #[serde(default)]
    pub default_traits: Vec<String>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Recommendation {
    pub id: String,
    pub score: usize,
    pub reason: String,
}

struct DivisionInfo {
    label: String,
    color: String,
}

fn load_divisions(agency: &Path) -> HashMap<String, DivisionInfo> {
    let mut map = HashMap::new();
    let Ok(raw) = std::fs::read_to_string(agency.join("divisions.json")) else {
        return map;
    };
    let Ok(v) = serde_json::from_str::<serde_json::Value>(&raw) else {
        return map;
    };
    if let Some(divs) = v.get("divisions").and_then(|d| d.as_object()) {
        for (id, info) in divs {
            map.insert(
                id.clone(),
                DivisionInfo {
                    label: info
                        .get("label")
                        .and_then(|l| l.as_str())
                        .unwrap_or(id)
                        .to_string(),
                    color: info
                        .get("color")
                        .and_then(|c| c.as_str())
                        .unwrap_or("#94a3b8")
                        .to_string(),
                },
            );
        }
    }
    map
}

/// Parse `key: value` lines from a markdown YAML frontmatter block.
/// Returns (frontmatter map, body).
fn parse_frontmatter(raw: &str) -> (HashMap<String, String>, String) {
    let raw = raw.trim_start_matches('\u{feff}');
    let mut map = HashMap::new();
    if !raw.starts_with("---") {
        return (map, raw.to_string());
    }
    let rest = &raw[3..];
    let Some(end) = rest.find("\n---") else {
        return (map, raw.to_string());
    };
    let block = &rest[..end];
    let body = rest[end + 4..].trim_start_matches(['-', '\n']).to_string();
    for line in block.lines() {
        let Some((key, value)) = line.split_once(':') else {
            continue;
        };
        map.insert(key.trim().to_string(), value.trim().to_string());
    }
    (map, body)
}

fn sanitize_header(line: &str) -> Option<String> {
    let cleaned: String = line
        .chars()
        .filter(|c| {
            c.is_ascii_alphanumeric()
                || matches!(c, ' ' | '&' | '-' | ',' | '.' | ':' | '(' | ')' | '/')
        })
        .collect();
    let cleaned = cleaned.trim();
    if cleaned.len() < 4 {
        return None;
    }
    Some(cleaned.to_string())
}

fn clean_bullet(line: &str) -> Option<String> {
    let t = line.trim();
    let stripped = t.strip_prefix("- ").or_else(|| t.strip_prefix("* "))?;
    let stripped = stripped.replace("**", "").trim().to_string();
    if stripped.len() < 4 {
        return None;
    }
    Some(stripped)
}

fn split_csv_field(val: Option<&String>) -> Vec<String> {
    val.map(|v| {
        v.trim_matches(|c| c == '[' || c == ']')
            .split(',')
            .map(|s| s.trim().trim_matches('"').trim_matches('\'').to_string())
            .filter(|s| !s.is_empty())
            .collect()
    })
    .unwrap_or_default()
}

fn extract_body_metadata(
    body: &str,
    fm: &HashMap<String, String>,
    known_traits: &[&str],
) -> (
    Vec<String>,
    Vec<String>,
    Vec<String>,
    Vec<String>,
    String,
    Vec<String>,
) {
    let mut responsibilities = Vec::new();
    let mut skills = split_csv_field(fm.get("skills"));
    let mut tools = split_csv_field(fm.get("tools"));
    let mut capabilities = split_csv_field(fm.get("capabilities"));
    let mut default_title = fm
        .get("role")
        .or_else(|| fm.get("title"))
        .cloned()
        .unwrap_or_default();
    let mut default_traits = Vec::new();

    let mut section = "";
    for line in body.lines() {
        let trimmed = line.trim();
        if trimmed.starts_with("## ") || trimmed.starts_with("### ") {
            let low = trimmed.to_lowercase();
            if low.contains("identity") || low.contains("memory") {
                section = "identity";
            } else if low.contains("mission") || low.contains("responsib") || low.contains("core") {
                section = "mission";
            } else if low.contains("deliverable")
                || low.contains("capabilit")
                || low.contains("workflow")
            {
                section = "capabilities";
            } else if low.contains("tool") {
                section = "tools";
            } else if low.contains("skill") {
                section = "skills";
            } else {
                section = "other";
            }
            if trimmed.starts_with("### ") && capabilities.len() < 8 {
                if let Some(h) = sanitize_header(trimmed.trim_start_matches('#').trim()) {
                    if !capabilities.contains(&h) {
                        capabilities.push(h);
                    }
                }
            }
            continue;
        }

        if let Some(bullet) = clean_bullet(trimmed) {
            let low = bullet.to_lowercase();
            if section == "identity" {
                if let Some(rest) = low.strip_prefix("role:") {
                    if default_title.is_empty() {
                        let raw_val = bullet.split_once(':').map(|x| x.1.trim()).unwrap_or(rest);
                        default_title = raw_val.to_string();
                    }
                } else if low.starts_with("personality:") {
                    for &t in known_traits {
                        if low.contains(t) && !default_traits.contains(&t.to_string()) {
                            default_traits.push(t.to_string());
                        }
                    }
                }
            } else if section == "mission" && responsibilities.len() < 8 {
                responsibilities.push(bullet);
            } else if section == "tools" && tools.len() < 8 {
                tools.push(bullet);
            } else if section == "skills" && skills.len() < 8 {
                skills.push(bullet);
            } else if section == "capabilities" && capabilities.len() < 8 {
                capabilities.push(bullet);
            }
        }
    }

    // Also match known personality traits against frontmatter description/vibe if none found.
    if default_traits.is_empty() {
        let hay = format!(
            "{} {}",
            fm.get("description").map(|s| s.as_str()).unwrap_or(""),
            fm.get("vibe").map(|s| s.as_str()).unwrap_or("")
        )
        .to_lowercase();
        for &t in known_traits {
            if hay.contains(t) && default_traits.len() < 4 {
                default_traits.push(t.to_string());
            }
        }
    }

    if skills.is_empty() {
        if let Some(desc) = fm.get("description") {
            let first_sentence = desc.split('.').next().unwrap_or(desc);
            for part in first_sentence.split(',').skip(1).take(4) {
                let p = part
                    .trim()
                    .trim_start_matches("and ")
                    .trim_end_matches('.')
                    .trim()
                    .to_string();
                if p.len() >= 3 && p.len() <= 40 {
                    skills.push(p);
                }
            }
        }
    }

    (
        responsibilities,
        skills,
        tools,
        capabilities,
        default_title,
        default_traits,
    )
}

fn parse_agent(path: &Path, division: &str, div: &DivisionInfo) -> Option<AgentDef> {
    let bytes = std::fs::read(path).ok()?;
    let raw = String::from_utf8_lossy(&bytes);
    let (fm, body) = parse_frontmatter(&raw);
    let name = fm.get("name")?.clone();
    let headers: Vec<String> = body
        .lines()
        .filter_map(|l| l.strip_prefix("## ").and_then(sanitize_header))
        .take(5)
        .collect();
    let (responsibilities, skills, tools, capabilities, default_title, default_traits) =
        extract_body_metadata(&body, &fm, crate::personality::TRAITS);
    Some(AgentDef {
        id: path.file_stem()?.to_string_lossy().to_string(),
        name,
        description: fm.get("description").cloned().unwrap_or_default(),
        emoji: fm.get("emoji").cloned().unwrap_or_else(|| "🤖".into()),
        color: fm
            .get("color")
            .cloned()
            .unwrap_or_else(|| div.color.clone()),
        vibe: fm.get("vibe").cloned().unwrap_or_default(),
        division: division.to_string(),
        division_label: div.label.clone(),
        division_color: div.color.clone(),
        headers,
        responsibilities,
        skills,
        tools,
        capabilities,
        default_title,
        default_traits,
    })
}

/// Scan the agency folder for agent .md files. Only directories listed in
/// divisions.json count as divisions (matches the repo's own conventions).
pub fn scan(agency: &Path) -> Vec<AgentDef> {
    let divisions = load_divisions(agency);
    let mut out = Vec::new();
    for entry in WalkDir::new(agency)
        .max_depth(1)
        .min_depth(1)
        .into_iter()
        .filter_map(|e| e.ok())
    {
        if !entry.file_type().is_dir() {
            continue;
        }
        let dir_name = entry.file_name().to_string_lossy().to_string();
        let Some(div) = divisions.get(&dir_name) else {
            continue;
        };
        let mut defs: Vec<AgentDef> = WalkDir::new(entry.path())
            .max_depth(1)
            .min_depth(1)
            .into_iter()
            .filter_map(|e| e.ok())
            .filter(|e| e.path().extension().is_some_and(|x| x == "md"))
            .filter_map(|e| parse_agent(e.path(), &dir_name, div))
            .collect();
        defs.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
        out.extend(defs);
    }
    out.sort_by(|a, b| {
        a.division_label
            .cmp(&b.division_label)
            .then(a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });
    out
}

pub fn find<'a>(catalog: &'a [AgentDef], id: &str) -> Option<&'a AgentDef> {
    catalog.iter().find(|a| a.id == id)
}

/// Dynamically recommend agents from the scanned catalog using the user's
/// company name and description. Never hardcodes agent IDs.
pub fn recommend(
    catalog: &[AgentDef],
    company_name: &str,
    description: &str,
) -> Vec<Recommendation> {
    let input = format!("{company_name} {description}").to_lowercase();
    let stop: HashSet<&str> = [
        "the", "and", "for", "with", "that", "this", "from", "our", "your", "company", "agency",
        "build", "help", "into", "over", "make", "work", "using", "based", "will", "have",
    ]
    .into_iter()
    .collect();

    let mut terms: Vec<(String, usize)> = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();
    for tok in input.split(|c: char| !c.is_ascii_alphanumeric()) {
        if tok.len() < 3 || stop.contains(tok) {
            continue;
        }
        if seen.insert(tok.to_string()) {
            terms.push((tok.to_string(), 3));
        }
    }

    // Domain synonym expansions to map natural company descriptions to catalog skills.
    let expansions: &[(&[&str], &[&str])] = &[
        (
            &[
                "youtube", "video", "creator", "content", "tiktok", "reels", "podcast", "media",
            ],
            &[
                "video",
                "short",
                "social",
                "content",
                "script",
                "copy",
                "marketing",
                "design",
            ],
        ),
        (
            &[
                "software",
                "saas",
                "app",
                "web",
                "product",
                "engineering",
                "code",
                "platform",
            ],
            &[
                "frontend",
                "backend",
                "engineer",
                "developer",
                "architect",
                "review",
                "test",
                "devops",
            ],
        ),
        (
            &[
                "marketing",
                "seo",
                "growth",
                "ads",
                "brand",
                "campaign",
                "social",
            ],
            &[
                "marketing",
                "seo",
                "copy",
                "social",
                "growth",
                "outbound",
                "trend",
            ],
        ),
        (
            &[
                "finance",
                "accounting",
                "tax",
                "invest",
                "bookkeeping",
                "cfo",
                "fintech",
            ],
            &[
                "finance",
                "financial",
                "bookkeep",
                "tax",
                "cfo",
                "analyst",
                "strategy",
            ],
        ),
        (
            &[
                "security",
                "cyber",
                "audit",
                "pentest",
                "compliance",
                "infosec",
            ],
            &[
                "security",
                "appsec",
                "penetration",
                "compliance",
                "incident",
                "architect",
            ],
        ),
        (
            &["data", "analytics", "ml", "ai", "pipeline", "machine"],
            &[
                "data",
                "ai",
                "analytics",
                "statistic",
                "visualization",
                "research",
            ],
        ),
        (
            &["game", "gaming", "unity", "unreal", "godot", "3d"],
            &["game", "level", "narrative", "audio", "artist", "economy"],
        ),
    ];

    for (triggers, targets) in expansions {
        if triggers.iter().any(|tr| input.contains(tr)) {
            for &tg in *targets {
                if seen.insert(tg.to_string()) {
                    terms.push((tg.to_string(), 2));
                }
            }
        }
    }

    if terms.is_empty() {
        return Vec::new();
    }

    let mut scored: Vec<Recommendation> = catalog
        .iter()
        .filter_map(|a| {
            let name_low = a.name.to_lowercase();
            let desc_low = a.description.to_lowercase();
            let div_low = a.division_label.to_lowercase();
            let body_low = format!(
                "{} {} {}",
                a.responsibilities.join(" "),
                a.skills.join(" "),
                a.capabilities.join(" ")
            )
            .to_lowercase();

            let mut score = 0usize;
            let mut matched = Vec::new();
            for (term, weight) in &terms {
                let mut hit = 0usize;
                if name_low.contains(term.as_str()) {
                    hit += weight * 3;
                } else if div_low.contains(term.as_str()) {
                    hit += weight * 2;
                } else if desc_low.contains(term.as_str()) {
                    hit += weight * 2;
                } else if body_low.contains(term.as_str()) {
                    hit += *weight;
                }
                if hit > 0 {
                    score += hit;
                    if matched.len() < 3 {
                        matched.push(term.clone());
                    }
                }
            }
            if score >= 3 {
                Some(Recommendation {
                    id: a.id.clone(),
                    score,
                    reason: format!("Matches: {}", matched.join(", ")),
                })
            } else {
                None
            }
        })
        .collect();

    scored.sort_by(|a, b| b.score.cmp(&a.score).then(a.id.cmp(&b.id)));
    scored.truncate(6);
    scored
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_agent(id: &str, name: &str, desc: &str, div: &str) -> AgentDef {
        AgentDef {
            id: id.into(),
            name: name.into(),
            description: desc.into(),
            emoji: "🤖".into(),
            color: "#5b8cff".into(),
            vibe: String::new(),
            division: div.into(),
            division_label: div.into(),
            division_color: "#5b8cff".into(),
            headers: vec![],
            responsibilities: vec![],
            skills: vec![],
            tools: vec![],
            capabilities: vec![],
            default_title: String::new(),
            default_traits: vec![],
        }
    }

    #[test]
    fn recommend_only_returns_catalog_agents_matching_description() {
        let catalog = vec![
            sample_agent(
                "dev-fe",
                "Frontend Developer",
                "Builds React and web apps",
                "Engineering",
            ),
            sample_agent(
                "mkt-yt",
                "YouTube Optimizer",
                "Video automation and channel growth",
                "Marketing",
            ),
            sample_agent(
                "fin-tax",
                "Tax Strategist",
                "Corporate tax compliance",
                "Finance",
            ),
        ];
        let recs = recommend(
            &catalog,
            "Podeus Media",
            "Content creation, YouTube automation, and video marketing",
        );
        assert!(!recs.is_empty());
        assert_eq!(recs[0].id, "mkt-yt");
        assert!(recs.iter().all(|r| catalog.iter().any(|c| c.id == r.id)));
    }
}
