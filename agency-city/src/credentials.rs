use std::path::Path;

const SERVICE: &str = "agency-city";

/// Load `.env` files from the project root (and parent directory) without
/// overriding already-set environment variables.
pub fn load_dotenv(project_root: &Path) {
    let candidate = project_root.join(".env");
    if candidate.is_file() {
        let _ = dotenvy::from_path(&candidate);
    }
    if let Some(parent) = project_root.parent() {
        let parent_env = parent.join(".env");
        if parent_env.is_file() {
            let _ = dotenvy::from_path(&parent_env);
        }
    }
}

/// Store a secret in the OS credential store (Windows Credential Manager,
/// macOS Keychain, or Linux Secret Service).
pub fn set_secret(key: &str, value: &str) -> Result<(), String> {
    let trimmed = value.trim();
    if trimmed.is_empty() {
        return Err("Secret value cannot be empty.".into());
    }
    let entry = keyring::Entry::new(SERVICE, key).map_err(|e| format!("Keyring error: {e}"))?;
    entry
        .set_password(trimmed)
        .map_err(|e| format!("Could not store credential in OS keyring: {e}"))
}

/// Retrieve a secret from OS credential storage first, then fall back to `.env`
/// / process environment variables (e.g., created by scripts/setup-wizard.sh).
pub fn get_secret(key: &str) -> Option<String> {
    if let Ok(entry) = keyring::Entry::new(SERVICE, key) {
        if let Ok(val) = entry.get_password() {
            let trimmed = val.trim().to_string();
            if !trimmed.is_empty() {
                return Some(trimmed);
            }
        }
    }
    std::env::var(key)
        .ok()
        .map(|v| v.trim().to_string())
        .filter(|v| !v.is_empty())
}

/// Remove a secret from OS credential storage.
pub fn delete_secret(key: &str) -> Result<(), String> {
    let entry = keyring::Entry::new(SERVICE, key).map_err(|e| format!("Keyring error: {e}"))?;
    match entry.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(format!("Could not remove credential from OS keyring: {e}")),
    }
}

pub fn has_secret(key: &str) -> bool {
    get_secret(key).is_some()
}

/// Produce a safe display hint (e.g. "••••a1b2") that never exposes the secret.
pub fn mask_hint(secret: &str) -> String {
    let s = secret.trim();
    let count = s.chars().count();
    if count >= 8 {
        let tail: String = s.chars().skip(count - 4).collect();
        format!("••••{tail}")
    } else if count > 0 {
        "••••".to_string()
    } else {
        String::new()
    }
}

#[cfg(test)]
mod tests {
    use super::mask_hint;

    #[test]
    fn mask_hint_never_reveals_prefix_or_short_secret() {
        assert_eq!(mask_hint("sk-1234567890abcd"), "••••abcd");
        assert_eq!(mask_hint("short"), "••••");
        assert_eq!(mask_hint(""), "");
    }
}
