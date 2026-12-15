use crate::credentials;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

const KEY_NAME: &str = "composio_api_key";

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ComposioToolItem {
    pub slug: String,
    pub name: String,
    pub kind: String, // "toolkit" | "mcp"
    pub description: String,
    pub category: String,
}

#[derive(Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ComposioCache {
    pub connected: bool,
    pub key_hint: String,
    pub items: Vec<ComposioToolItem>,
}

pub fn cache_path(data_dir: &Path) -> PathBuf {
    data_dir.join("composio.json")
}

pub fn load_cache(data_dir: &Path) -> ComposioCache {
    std::fs::read_to_string(cache_path(data_dir))
        .ok()
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default()
}

pub fn save_cache(data_dir: &Path, cache: &ComposioCache) -> std::io::Result<()> {
    std::fs::write(cache_path(data_dir), serde_json::to_string_pretty(cache)?)
}

pub fn stored_key() -> Option<String> {
    credentials::get_secret(KEY_NAME).or_else(|| credentials::get_secret("COMPOSIO_API_KEY"))
}

pub fn save_key(key: &str) -> Result<(), String> {
    credentials::set_secret(KEY_NAME, key)
}

pub fn clear_key(data_dir: &Path) -> Result<(), String> {
    let _ = save_cache(data_dir, &ComposioCache::default());
    credentials::delete_secret(KEY_NAME)
}

pub async fn verify_and_fetch(data_dir: &Path, api_key: &str) -> Result<ComposioCache, String> {
    let key = api_key.trim();
    if key.is_empty() {
        return Err("Composio API key cannot be empty.".into());
    }
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(15))
        .user_agent("agency-city/0.3")
        .build()
        .map_err(|e| e.to_string())?;

    let res = client
        .get("https://backend.composio.dev/api/v3/toolkits?limit=60")
        .header("x-api-key", key)
        .send()
        .await
        .map_err(|e| format!("Could not reach Composio API: {e}"))?;

    if !res.status().is_success() {
        let st = res.status();
        let body = res.text().await.unwrap_or_default();
        return Err(format!("Composio rejected key ({st}): {body}"));
    }

    let json: serde_json::Value = res.json().await.map_err(|e| e.to_string())?;
    let mut items = Vec::new();
    let arr = json
        .get("items")
        .or_else(|| json.get("data"))
        .and_then(|v| v.as_array());
    if let Some(list) = arr {
        for t in list {
            let slug = t["slug"]
                .as_str()
                .or_else(|| t["key"].as_str())
                .unwrap_or("")
                .to_string();
            let name = t["name"].as_str().unwrap_or(&slug).to_string();
            if name.is_empty() {
                continue;
            }
            let description = t["meta"]["description"]
                .as_str()
                .or_else(|| t["description"].as_str())
                .unwrap_or("Composio verified toolkit")
                .to_string();
            let category = t["meta"]["categories"]
                .as_array()
                .and_then(|a| a.first())
                .and_then(|c| c["name"].as_str().or_else(|| c.as_str()))
                .unwrap_or("toolkit")
                .to_string();
            items.push(ComposioToolItem {
                slug: if slug.is_empty() {
                    name.to_lowercase()
                } else {
                    slug
                },
                name,
                kind: "toolkit".into(),
                description,
                category,
            });
        }
    }

    // Best-effort fetch of Composio-managed MCP servers (v3.1).
    if let Ok(mcp_res) = client
        .get("https://backend.composio.dev/api/v3.1/mcp/servers")
        .header("x-api-key", key)
        .send()
        .await
    {
        if mcp_res.status().is_success() {
            if let Ok(mcp_json) = mcp_res.json::<serde_json::Value>().await {
                let mcp_arr = mcp_json
                    .get("items")
                    .or_else(|| mcp_json.get("data"))
                    .and_then(|v| v.as_array());
                if let Some(list) = mcp_arr {
                    for m in list {
                        let name = m["name"].as_str().unwrap_or("").to_string();
                        if name.is_empty() {
                            continue;
                        }
                        let slug = m["id"].as_str().unwrap_or(&name).to_string();
                        items.push(ComposioToolItem {
                            slug,
                            name,
                            kind: "mcp".into(),
                            description: m["mcp_url"]
                                .as_str()
                                .unwrap_or("Composio MCP server endpoint")
                                .to_string(),
                            category: "Composio MCP".into(),
                        });
                    }
                }
            }
        }
    }

    save_key(key)?;
    let cache = ComposioCache {
        connected: true,
        key_hint: credentials::mask_hint(key),
        items,
    };
    let _ = save_cache(data_dir, &cache);
    Ok(cache)
}
