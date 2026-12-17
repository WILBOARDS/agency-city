use serde::Serialize;
use std::path::Path;
use std::process::Stdio;
use tokio::process::Command;

/// Every git we are willing to try, in order: the path the user set, the
/// one on PATH, and the usual install folders.
///
/// A fresh git install is not always on the PATH of an already-running app,
/// so looking in the standard folders means the Git panel just works.
pub fn candidates(configured: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    let t = configured.trim();
    if !t.is_empty() {
        out.push(t.to_string());
    }
    out.push("git".to_string());
    if cfg!(windows) {
        for p in [
            r"C:\Program Files\Git\cmd\git.exe",
            r"C:\Program Files\Git\bin\git.exe",
            r"C:\Program Files (x86)\Git\cmd\git.exe",
            r"C:\Program Files (x86)\Git\bin\git.exe",
        ] {
            if std::path::Path::new(p).exists() {
                out.push(p.to_string());
            }
        }
    }
    out
}

/// The first git that actually runs, with its version string.
pub async fn resolve(configured: &str) -> Option<(String, String)> {
    for c in candidates(configured) {
        if let Some(v) = probe(&c).await {
            return Some((c, v));
        }
    }
    None
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitFile {
    pub path: String,
    /// "modified" | "added" | "deleted" | "untracked" | "renamed"
    pub status: String,
    pub staged: bool,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitStatus {
    /// False when the git binary is missing — the UI says so instead of
    /// pretending there are no changes.
    pub available: bool,
    pub reason: String,
    /// Version of the git we resolved, e.g. "git version 2.56.1.windows.2".
    pub version: String,
    pub in_repo: bool,
    pub branch: String,
    pub ahead: u32,
    pub behind: u32,
    pub files: Vec<GitFile>,
}

async fn run_git(bin: &str, root: &Path, args: &[&str]) -> Result<(bool, String), String> {
    let out = Command::new(bin)
        .arg("-C")
        .arg(root)
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .output()
        .await
        .map_err(|e| e.to_string())?;
    let mut text = String::from_utf8_lossy(&out.stdout).to_string();
    if !out.status.success() {
        let mut err = String::from_utf8_lossy(&out.stderr).to_string();
        if err.trim().is_empty() {
            err = format!("git exited with {}", out.status);
        }
        return Err(err.trim().to_string());
    }
    if !text.is_empty() {
        text.push('\n');
    }
    Ok((out.status.success(), text))
}

/// Is the git binary usable at all?
pub async fn probe(bin: &str) -> Option<String> {
    let out = Command::new(bin)
        .arg("--version")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .output()
        .await
        .ok()?;
    if !out.status.success() {
        return None;
    }
    Some(String::from_utf8_lossy(&out.stdout).trim().to_string())
}

pub async fn status(bin: &str, root: &Path) -> GitStatus {
    let mut st = GitStatus {
        available: false,
        reason: String::new(),
        version: String::new(),
        in_repo: false,
        branch: String::new(),
        ahead: 0,
        behind: 0,
        files: Vec::new(),
    };

    match probe(bin).await {
        Some(version) => {
            st.version = version.clone();
            st.reason = version;
        }
        None => {
            st.reason = "git was not found on PATH or in the usual install folders".to_string();
            return st;
        }
    }
    st.available = true;

    match run_git(bin, root, &["rev-parse", "--is-inside-work-tree"]).await {
        Ok((_, text)) => st.in_repo = text.trim() == "true",
        Err(e) => {
            // A missing .git is a normal state, not a raw error worth dumping.
            st.reason = if e.to_lowercase().contains("not a git repository") {
                "the work site is not a git repository".to_string()
            } else {
                e
            };
            return st;
        }
    }
    if !st.in_repo {
        st.reason = "the work site is not a git repository".to_string();
        return st;
    }

    let raw = match run_git(bin, root, &["status", "--porcelain=v1", "--branch"]).await {
        Ok((_, t)) => t,
        Err(e) => {
            st.reason = e;
            return st;
        }
    };

    for line in raw.lines() {
        if let Some(rest) = line.strip_prefix("## ") {
            st.branch = rest
                .split("...")
                .next()
                .unwrap_or(rest)
                .trim()
                .trim_start_matches("No commits yet on ")
                .to_string();
            if let Some(idx) = rest.find("[ahead ") {
                let tail = &rest[idx + 7..];
                let n: String = tail.chars().take_while(|c| c.is_ascii_digit()).collect();
                st.ahead = n.parse().unwrap_or(0);
            }
            if let Some(idx) = rest.find("behind ") {
                let tail = &rest[idx + 7..];
                let n: String = tail.chars().take_while(|c| c.is_ascii_digit()).collect();
                st.behind = n.parse().unwrap_or(0);
            }
            continue;
        }
        if line.len() < 4 {
            continue;
        }
        let x = &line[..2];
        let path = line[3..].trim().to_string();
        if path.is_empty() {
            continue;
        }
        // "R  old -> new" — keep the new name.
        let path = match path.split(" -> ").last() {
            Some(p) => p.to_string(),
            None => path,
        };
        let staged = x.starts_with(|c: char| c != ' ' && c != '?');
        let status = match x.chars().next().unwrap_or(' ') {
            '?' => "untracked",
            'A' => "added",
            'D' => "deleted",
            'R' => "renamed",
            _ => "modified",
        }
        .to_string();
        st.files.push(GitFile {
            path,
            status,
            staged,
        });
    }
    st.files.sort_by(|a, b| a.path.cmp(&b.path));
    st
}

/// Unified diff for one file (staged + unstaged).
pub async fn diff(bin: &str, root: &Path, path: &str) -> Result<String, String> {
    if !bin_available(bin).await {
        return Err("git was not found on PATH".into());
    }
    let mut out = String::new();
    match run_git(bin, root, &["diff", "--", path]).await {
        Ok((_, t)) => out.push_str(&t),
        Err(e) => return Err(e),
    }
    match run_git(bin, root, &["diff", "--cached", "--", path]).await {
        Ok((_, t)) => out.push_str(&t),
        Err(_) => {}
    }
    if out.trim().is_empty() {
        out.push_str("(no textual diff for this file)\n");
    }
    Ok(out)
}

async fn bin_available(bin: &str) -> bool {
    probe(bin).await.is_some()
}

/// Create a repository in the work site. Returns git's own confirmation line.
pub async fn init(bin: &str, root: &Path) -> Result<String, String> {
    let (_, text) = run_git(bin, root, &["init"]).await?;
    Ok(text.trim().to_string())
}

fn basic_auth_header(token: &str) -> String {
    const TBL: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let raw = format!("x-access-token:{token}");
    let bytes = raw.as_bytes();
    let mut out = String::new();
    for chunk in bytes.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = if chunk.len() > 1 { chunk[1] as u32 } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] as u32 } else { 0 };
        let n = (b0 << 16) | (b1 << 8) | b2;
        out.push(TBL[((n >> 18) & 63) as usize] as char);
        out.push(TBL[((n >> 12) & 63) as usize] as char);
        out.push(if chunk.len() > 1 {
            TBL[((n >> 6) & 63) as usize] as char
        } else {
            '='
        });
        out.push(if chunk.len() > 2 {
            TBL[(n & 63) as usize] as char
        } else {
            '='
        });
    }
    format!("AUTHORIZATION: basic {out}")
}

/// Clone a repository into `dest` using an ephemeral auth header (never written to `.git/config`).
pub async fn clone_into(
    bin: &str,
    clone_url: &str,
    dest: &Path,
    token: Option<&str>,
) -> Result<String, String> {
    if let Some(parent) = dest.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let mut cmd = Command::new(bin);
    cmd.env("GIT_TERMINAL_PROMPT", "0");
    if let Some(tok) = token.filter(|t| !t.trim().is_empty()) {
        cmd.arg("-c").arg(format!(
            "http.extraheader={}",
            basic_auth_header(tok.trim())
        ));
    }
    let out = cmd
        .arg("clone")
        .arg(clone_url)
        .arg(dest)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .output()
        .await
        .map_err(|e| e.to_string())?;
    if !out.status.success() {
        let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
        return Err(if err.is_empty() {
            format!("git clone exited with {}", out.status)
        } else {
            err
        });
    }
    Ok(format!("Cloned {clone_url}"))
}

/// Initialize git if needed, attach `origin` remote, and perform an initial fetch.
pub async fn link_remote(
    bin: &str,
    root: &Path,
    remote_url: &str,
    token: Option<&str>,
) -> Result<String, String> {
    if !root.join(".git").exists() {
        init(bin, root).await?;
    }
    if run_git(bin, root, &["remote", "get-url", "origin"])
        .await
        .is_ok()
    {
        run_git(bin, root, &["remote", "set-url", "origin", remote_url]).await?;
    } else {
        run_git(bin, root, &["remote", "add", "origin", remote_url]).await?;
    }
    let mut cmd = Command::new(bin);
    cmd.env("GIT_TERMINAL_PROMPT", "0").arg("-C").arg(root);
    if let Some(tok) = token.filter(|t| !t.trim().is_empty()) {
        cmd.arg("-c").arg(format!(
            "http.extraheader={}",
            basic_auth_header(tok.trim())
        ));
    }
    let out = cmd
        .args(["fetch", "origin"])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .output()
        .await
        .map_err(|e| e.to_string())?;
    if !out.status.success() {
        let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
        return Err(if err.is_empty() {
            format!("git fetch exited with {}", out.status)
        } else {
            err
        });
    }
    Ok(format!("Connected remote origin -> {remote_url}"))
}
