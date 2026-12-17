use crate::credentials;
use serde::Serialize;

const KEY_NAME: &str = "github_token";

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitHubUser {
    pub login: String,
    pub name: String,
    pub scopes: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitHubRepo {
    pub full_name: String,
    pub clone_url: String,
    pub private: bool,
    pub default_branch: String,
    pub description: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceFlowStart {
    pub device_code: String,
    pub user_code: String,
    pub verification_uri: String,
    pub expires_in: u64,
    pub interval: u64,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceFlowPoll {
    pub status: String, // "pending" | "slow_down" | "complete" | "error"
    pub error: String,
    pub user: Option<GitHubUser>,
}

pub fn stored_token() -> Option<String> {
    credentials::get_secret(KEY_NAME).or_else(|| credentials::get_secret("GITHUB_TOKEN"))
}

pub fn save_token(token: &str) -> Result<(), String> {
    credentials::set_secret(KEY_NAME, token)
}

pub fn clear_token() -> Result<(), String> {
    credentials::delete_secret(KEY_NAME)
}

pub fn client_id_from_env() -> String {
    std::env::var("AGENCY_GITHUB_CLIENT_ID")
        .ok()
        .map(|s| s.trim().to_string())
        .unwrap_or_default()
}

fn gh_client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(15))
        .user_agent("agency-city/0.3")
        .build()
        .map_err(|e| e.to_string())
}

pub async fn verify_token(token: &str) -> Result<GitHubUser, String> {
    let tok = token.trim();
    if tok.is_empty() {
        return Err("GitHub token cannot be empty.".into());
    }
    let client = gh_client()?;
    let res = client
        .get("https://api.github.com/user")
        .bearer_auth(tok)
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
        .map_err(|e| format!("Could not reach GitHub: {e}"))?;

    if !res.status().is_success() {
        let st = res.status();
        let body = res.text().await.unwrap_or_default();
        return Err(format!("GitHub rejected token ({st}): {body}"));
    }

    let scopes = res
        .headers()
        .get("x-oauth-scopes")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_string();
    let json: serde_json::Value = res.json().await.map_err(|e| e.to_string())?;
    let login = json["login"].as_str().unwrap_or("").to_string();
    if login.is_empty() {
        return Err("GitHub returned an unexpected user response.".into());
    }
    let name = json["name"].as_str().unwrap_or(&login).to_string();
    Ok(GitHubUser {
        login,
        name,
        scopes,
    })
}

pub async fn start_device_flow(client_id: &str) -> Result<DeviceFlowStart, String> {
    let cid = client_id.trim();
    if cid.is_empty() {
        return Err(
            "GitHub OAuth Device Flow requires a GitHub OAuth App Client ID (or use PAT below)."
                .into(),
        );
    }
    let client = gh_client()?;
    let res = client
        .post("https://github.com/login/device/code")
        .header("Accept", "application/json")
        .form(&[("client_id", cid), ("scope", "repo read:user")])
        .send()
        .await
        .map_err(|e| format!("GitHub device flow error: {e}"))?;
    if !res.status().is_success() {
        let st = res.status();
        let body = res.text().await.unwrap_or_default();
        return Err(format!("GitHub returned {st}: {body}"));
    }
    let j: serde_json::Value = res.json().await.map_err(|e| e.to_string())?;
    Ok(DeviceFlowStart {
        device_code: j["device_code"].as_str().unwrap_or("").into(),
        user_code: j["user_code"].as_str().unwrap_or("").into(),
        verification_uri: j["verification_uri"]
            .as_str()
            .unwrap_or("https://github.com/login/device")
            .into(),
        expires_in: j["expires_in"].as_u64().unwrap_or(900),
        interval: j["interval"].as_u64().unwrap_or(5),
    })
}

pub async fn poll_device_flow(
    client_id: &str,
    device_code: &str,
) -> Result<DeviceFlowPoll, String> {
    let client = gh_client()?;
    let res = client
        .post("https://github.com/login/oauth/access_token")
        .header("Accept", "application/json")
        .form(&[
            ("client_id", client_id.trim()),
            ("device_code", device_code.trim()),
            ("grant_type", "urn:ietf:params:oauth:grant-type:device_code"),
        ])
        .send()
        .await
        .map_err(|e| format!("GitHub poll error: {e}"))?;
    let j: serde_json::Value = res.json().await.map_err(|e| e.to_string())?;
    if let Some(tok) = j["access_token"].as_str() {
        let user = verify_token(tok).await?;
        save_token(tok)?;
        return Ok(DeviceFlowPoll {
            status: "complete".into(),
            error: String::new(),
            user: Some(user),
        });
    }
    let err = j["error"].as_str().unwrap_or("unknown_error").to_string();
    let status = match err.as_str() {
        "authorization_pending" => "pending",
        "slow_down" => "slow_down",
        _ => "error",
    };
    Ok(DeviceFlowPoll {
        status: status.into(),
        error: j["error_description"].as_str().unwrap_or(&err).to_string(),
        user: None,
    })
}

pub async fn list_repos(token: &str) -> Result<Vec<GitHubRepo>, String> {
    let client = gh_client()?;
    let res = client
        .get("https://api.github.com/user/repos?sort=updated&per_page=40&affiliation=owner,collaborator")
        .bearer_auth(token.trim())
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
        .map_err(|e| format!("GitHub repos request failed: {e}"))?;
    if !res.status().is_success() {
        let st = res.status();
        let body = res.text().await.unwrap_or_default();
        return Err(format!("GitHub returned {st}: {body}"));
    }
    let arr: Vec<serde_json::Value> = res.json().await.map_err(|e| e.to_string())?;
    Ok(arr
        .into_iter()
        .filter_map(|r| {
            Some(GitHubRepo {
                full_name: r["full_name"].as_str()?.to_string(),
                clone_url: r["clone_url"].as_str()?.to_string(),
                private: r["private"].as_bool().unwrap_or(false),
                default_branch: r["default_branch"].as_str().unwrap_or("main").to_string(),
                description: r["description"].as_str().unwrap_or("").to_string(),
            })
        })
        .collect())
}
