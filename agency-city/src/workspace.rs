use serde::Serialize;
use std::path::{Component, Path, PathBuf};

/// Directories that are never interesting in the file tree.
const SKIP_DIRS: &[&str] = &[
    "node_modules",
    "target",
    "dist",
    "build",
    ".next",
    ".git",
    ".venv",
    "venv",
    "__pycache__",
    ".cache",
    ".idea",
    ".vscode",
    "coverage",
    ".turbo",
    "out",
];

/// The folder that holds `static/` and `data/`.
///
/// The server must not depend on the directory it happens to be launched
/// from: a relative work site, the config file and the static assets all
/// have to resolve to the same project folder every time.
pub fn project_root() -> PathBuf {
    let has_shell = |dir: &Path| dir.join("static").join("index.html").exists();
    if let Ok(cwd) = std::env::current_dir() {
        if has_shell(&cwd) {
            return cwd;
        }
    }
    let manifest = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    if has_shell(&manifest) {
        return manifest;
    }
    if let Ok(exe) = std::env::current_exe() {
        let mut dir = exe.parent().map(|p| p.to_path_buf());
        while let Some(d) = dir {
            if has_shell(&d) {
                return d;
            }
            dir = d.parent().map(|p| p.to_path_buf());
        }
    }
    std::env::current_dir().unwrap_or_else(|_| PathBuf::from("."))
}

/// Resolve the configured work site to an absolute path.
pub fn resolve_root(workspace_path: &str) -> PathBuf {
    let trimmed = workspace_path.trim();
    let p = PathBuf::from(if trimmed.is_empty() {
        "workspace"
    } else {
        trimmed
    });
    let abs = if p.is_absolute() {
        p
    } else {
        project_root().join(p)
    };
    let _ = std::fs::create_dir_all(&abs);
    abs
}

/// Join a user-supplied relative path onto the root, refusing anything that
/// escapes it (`..`, absolute paths, drive letters).
pub fn safe_join(root: &Path, rel: &str) -> Option<PathBuf> {
    let rel = rel.trim().replace('/', "\\");
    if rel.is_empty() {
        return Some(root.to_path_buf());
    }
    let candidate = Path::new(&rel);
    if candidate.is_absolute()
        || candidate.components().any(|c| match c {
            Component::ParentDir => true,
            Component::RootDir | Component::Prefix(_) => true,
            _ => false,
        })
    {
        return None;
    }
    let out = root.join(candidate);
    // Final guard: if the target exists, its canonical form must stay inside.
    if let Ok(c) = out.canonicalize() {
        let base = root.canonicalize().unwrap_or_else(|_| root.to_path_buf());
        if !c.starts_with(&base) {
            return None;
        }
        return Some(c);
    }
    Some(out)
}

/// One entry of the file tree.
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileNode {
    pub name: String,
    /// Path relative to the work site root.
    pub path: String,
    /// "dir" | "file"
    pub kind: String,
    pub size: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub children: Option<Vec<FileNode>>,
}

/// Walk the work site and return a directory tree.
pub fn tree(root: &Path, rel: &str, max_depth: usize) -> Vec<FileNode> {
    let base = match safe_join(root, rel) {
        Some(p) => p,
        None => return Vec::new(),
    };
    let base = if base.is_dir() {
        base
    } else {
        base.parent()
            .map(|p| p.to_path_buf())
            .unwrap_or_else(|| root.to_path_buf())
    };
    let mut out = Vec::new();
    walk(root, &base, "", 0, max_depth, &mut out);
    out.sort_by(|a, b| {
        b.kind
            .cmp(&a.kind)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });
    out
}

fn walk(
    root: &Path,
    dir: &Path,
    rel: &str,
    depth: usize,
    max_depth: usize,
    out: &mut Vec<FileNode>,
) {
    if depth > max_depth || out.len() > 4000 {
        return;
    }
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for e in entries.flatten() {
        let name = e.file_name().to_string_lossy().to_string();
        if name.starts_with('.') && name != ".gitignore" {
            continue;
        }
        if SKIP_DIRS.contains(&name.as_str()) {
            continue;
        }
        let child_rel = if rel.is_empty() {
            name.clone()
        } else {
            format!("{rel}/{name}")
        };
        let Ok(meta) = e.metadata() else { continue };
        let is_dir = meta.is_dir();
        let mut node = FileNode {
            name: name.clone(),
            path: child_rel.clone(),
            kind: if is_dir { "dir".into() } else { "file".into() },
            size: meta.len(),
            children: None,
        };
        if is_dir && depth < max_depth {
            let mut kids = Vec::new();
            walk(root, &e.path(), &child_rel, depth + 1, max_depth, &mut kids);
            if !kids.is_empty() {
                node.children = Some(kids);
            }
        }
        out.push(node);
    }
}

/// Read a text file, refusing anything outside the work site.
pub fn read(root: &Path, rel: &str, max_bytes: usize) -> Result<String, String> {
    let p = safe_join(root, rel).ok_or_else(|| "path escapes the work site".to_string())?;
    if !p.exists() {
        return Err("not found".into());
    }
    if p.is_dir() {
        return Err("path is a directory".into());
    }
    let meta = std::fs::metadata(&p).map_err(|e| e.to_string())?;
    if meta.len() > max_bytes as u64 {
        return Err(format!("file is larger than {} KB", max_bytes / 1024));
    }
    let bytes = std::fs::read(&p).map_err(|e| e.to_string())?;
    Ok(String::from_utf8_lossy(&bytes).to_string())
}

/// The work site as an absolute path, for display.
///
/// Windows canonicalize() hands back the `\\?\` extended-length form; that
/// is noise in a UI, so it is trimmed away.
pub fn display_path(root: &Path) -> String {
    let raw = root
        .canonicalize()
        .unwrap_or_else(|_| root.to_path_buf())
        .display()
        .to_string();
    let trimmed = raw.strip_prefix("\\\\?\\").unwrap_or(&raw);
    trimmed.to_string()
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderValidation {
    pub path: String,
    pub exists: bool,
    pub created: bool,
    pub readable: bool,
    pub writable: bool,
    pub is_git_repo: bool,
    pub message: String,
}

/// Validate that a work folder exists (or create it with confirmation), is
/// readable, and is writable.
pub fn validate_folder(raw: &str, create_if_missing: bool) -> Result<FolderValidation, String> {
    let trimmed = raw.trim();
    let p = PathBuf::from(if trimmed.is_empty() {
        "workspace"
    } else {
        trimmed
    });
    let abs = if p.is_absolute() {
        p
    } else {
        project_root().join(p)
    };

    let mut created = false;
    if !abs.exists() {
        if !create_if_missing {
            return Ok(FolderValidation {
                path: display_path(&abs),
                exists: false,
                created: false,
                readable: false,
                writable: false,
                is_git_repo: false,
                message: "Folder does not exist yet. Confirm to create it.".into(),
            });
        }
        std::fs::create_dir_all(&abs).map_err(|e| format!("Could not create folder: {e}"))?;
        created = true;
    }

    if !abs.is_dir() {
        return Err("Selected path exists but is not a folder.".into());
    }

    let readable = std::fs::read_dir(&abs).is_ok();
    let probe = abs.join(".agency-write-probe");
    let writable = match std::fs::write(&probe, b"ok") {
        Ok(()) => {
            let _ = std::fs::remove_file(&probe);
            true
        }
        Err(_) => false,
    };

    let is_git_repo = abs.join(".git").exists();
    let message = if readable && writable {
        if created {
            "Created folder — readable and writable.".into()
        } else {
            "Folder verified — readable and writable.".into()
        }
    } else if !readable {
        "Folder is not readable with current permissions.".into()
    } else {
        "Folder is read-only; write permissions are required.".into()
    };

    Ok(FolderValidation {
        path: display_path(&abs),
        exists: true,
        created,
        readable,
        writable,
        is_git_repo,
        message,
    })
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DirEntryItem {
    pub name: String,
    pub path: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DirListing {
    pub current: String,
    pub parent: Option<String>,
    pub dirs: Vec<DirEntryItem>,
}

/// List immediate subdirectories for the in-app folder browser.
pub fn list_dirs(raw: &str) -> Result<DirListing, String> {
    let trimmed = raw.trim();
    let start = if trimmed.is_empty() {
        std::env::var_os("USERPROFILE")
            .or_else(|| std::env::var_os("HOME"))
            .map(PathBuf::from)
            .unwrap_or_else(project_root)
    } else {
        let p = PathBuf::from(trimmed);
        if p.is_absolute() {
            p
        } else {
            project_root().join(p)
        }
    };
    let current = if start.is_dir() {
        start
    } else {
        start
            .parent()
            .map(|p| p.to_path_buf())
            .unwrap_or_else(project_root)
    };
    let parent = current.parent().map(display_path);
    let mut dirs = Vec::new();
    let entries = std::fs::read_dir(&current).map_err(|e| format!("Cannot open directory: {e}"))?;
    for e in entries.flatten() {
        if let Ok(ft) = e.file_type() {
            if ft.is_dir() {
                let name = e.file_name().to_string_lossy().to_string();
                if name.starts_with('.') {
                    continue;
                }
                dirs.push(DirEntryItem {
                    name,
                    path: display_path(&e.path()),
                });
            }
        }
    }
    dirs.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    Ok(DirListing {
        current: display_path(&current),
        parent,
        dirs,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn safe_join_blocks_parent_traversal() {
        let root = std::env::temp_dir();
        assert!(safe_join(&root, "../secret").is_none());
        assert!(safe_join(&root, "..\\secret").is_none());
        assert!(safe_join(&root, "ok/file.txt").is_some());
    }

    #[test]
    fn validate_folder_reports_missing_without_creating_unless_confirmed() {
        let target = std::env::temp_dir().join(format!(
            "agency_city_test_{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let v1 = validate_folder(&target.display().to_string(), false).unwrap();
        assert!(!v1.exists);
        assert!(!v1.created);

        let v2 = validate_folder(&target.display().to_string(), true).unwrap();
        assert!(v2.exists && v2.created && v2.readable && v2.writable);
        let _ = std::fs::remove_dir_all(&target);
    }
}
