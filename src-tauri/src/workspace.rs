use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::error::{AppError, AppResult};

const IGNORED_DIRS: &[&str] = &[
    ".git",
    ".hg",
    ".svn",
    "node_modules",
    "target",
    "dist",
    "build",
    ".obsidian",
    ".vscode",
    "__pycache__",
];

const MARKDOWN_EXTS: &[&str] = &["md", "markdown", "mdown", "mkd", "mdx", "txt"];

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileTreeNode {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
    pub children: Option<Vec<FileTreeNode>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceSnapshot {
    pub root_path: String,
    pub root_name: String,
    pub tree: Vec<FileTreeNode>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DocumentPayload {
    pub path: String,
    pub name: String,
    pub content: String,
    pub modified_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveResult {
    pub path: String,
    pub modified_ms: u64,
    pub bytes: usize,
}

fn system_time_to_ms(t: SystemTime) -> u64 {
    t.duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn is_markdown_file(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .map(|ext| MARKDOWN_EXTS.contains(&ext.to_ascii_lowercase().as_str()))
        .unwrap_or(false)
}

fn should_skip_dir(name: &str) -> bool {
    name.starts_with('.') || IGNORED_DIRS.contains(&name)
}

pub fn scan_workspace_tree(root: &Path, depth: usize) -> AppResult<Vec<FileTreeNode>> {
    if depth > 12 {
        return Ok(Vec::new());
    }
    let mut dirs = Vec::new();
    let mut files = Vec::new();

    for entry in fs::read_dir(root)? {
        let entry = match entry {
            Ok(e) => e,
            Err(_) => continue,
        };
        let path = entry.path();
        let name = entry.file_name().to_string_lossy().to_string();
        let meta = match entry.metadata() {
            Ok(m) => m,
            Err(_) => continue,
        };

        if meta.is_dir() {
            if should_skip_dir(&name) {
                continue;
            }
            let children = scan_workspace_tree(&path, depth + 1)?;
            dirs.push(FileTreeNode {
                name,
                path: path.to_string_lossy().to_string(),
                is_dir: true,
                children: Some(children),
            });
        } else if meta.is_file() && is_markdown_file(&path) {
            files.push(FileTreeNode {
                name,
                path: path.to_string_lossy().to_string(),
                is_dir: false,
                children: None,
            });
        }
    }

    dirs.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    files.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    dirs.extend(files);
    Ok(dirs)
}

pub fn open_workspace(path: &str) -> AppResult<WorkspaceSnapshot> {
    let root = PathBuf::from(path);
    if !root.exists() || !root.is_dir() {
        return Err(AppError::InvalidInput(format!(
            "Workspace directory does not exist: {}",
            path
        )));
    }
    let canonical = fs::canonicalize(&root).unwrap_or(root);
    let root_name = canonical
        .file_name()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| canonical.to_string_lossy().to_string());
    let tree = scan_workspace_tree(&canonical, 0)?;

    Ok(WorkspaceSnapshot {
        root_path: canonical.to_string_lossy().to_string(),
        root_name,
        tree,
    })
}

pub fn read_document(path: &str) -> AppResult<DocumentPayload> {
    let p = PathBuf::from(path);
    if !p.exists() || !p.is_file() {
        return Err(AppError::InvalidInput(format!(
            "Document does not exist: {}",
            path
        )));
    }
    let content = fs::read_to_string(&p)?;
    let modified_ms = fs::metadata(&p)
        .and_then(|m| m.modified())
        .map(system_time_to_ms)
        .unwrap_or(0);
    let name = p
        .file_name()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| "Untitled.md".to_string());

    Ok(DocumentPayload {
        path: p.to_string_lossy().to_string(),
        name,
        content,
        modified_ms,
    })
}

pub fn stat_document_modified_ms(path: &str) -> Option<u64> {
    let p = PathBuf::from(path);
    if !p.exists() || !p.is_file() {
        return None;
    }
    fs::metadata(&p)
        .and_then(|m| m.modified())
        .ok()
        .map(system_time_to_ms)
}

/// Atomic file write via sibling temp file + rename, preventing truncated files on crash.
/// If `expected_modified_ms` is provided (and `force` is false), refuses to overwrite when
/// the file on disk has been modified externally since last read/save.
pub fn write_document_checked(
    path: &str,
    content: &str,
    expected_modified_ms: Option<u64>,
    force: bool,
) -> AppResult<SaveResult> {
    if !force {
        if let Some(expected) = expected_modified_ms {
            if expected > 0 {
                if let Some(actual) = stat_document_modified_ms(path) {
                    if actual != expected {
                        return Err(AppError::Conflict(
                            "文件已被外部程序修改，已阻止自动覆盖以避免丢失内容".to_string(),
                        ));
                    }
                }
            }
        }
    }
    write_document_atomic(path, content)
}

/// Atomic file write via sibling temp file + rename, preventing truncated files on crash.
pub fn write_document_atomic(path: &str, content: &str) -> AppResult<SaveResult> {
    let target = PathBuf::from(path);
    let parent = target.parent().ok_or_else(|| {
        AppError::InvalidInput(format!("Invalid target path without parent: {}", path))
    })?;
    if !parent.exists() {
        fs::create_dir_all(parent)?;
    }

    let tmp_name = format!(".fullhouse-tmp-{}.md", Uuid::new_v4());
    let tmp_path = parent.join(tmp_name);
    fs::write(&tmp_path, content.as_bytes())?;

    // On Windows, fs::rename fails if target exists; remove/replace safely via rename fallback
    if let Err(_) = fs::rename(&tmp_path, &target) {
        fs::copy(&tmp_path, &target)?;
        let _ = fs::remove_file(&tmp_path);
    }

    let modified_ms = fs::metadata(&target)
        .and_then(|m| m.modified())
        .map(system_time_to_ms)
        .unwrap_or(0);

    Ok(SaveResult {
        path: target.to_string_lossy().to_string(),
        modified_ms,
        bytes: content.len(),
    })
}

pub fn create_file(parent_dir: &str, raw_name: &str) -> AppResult<DocumentPayload> {
    let trimmed = raw_name.trim();
    if trimmed.is_empty() || trimmed.contains('/') || trimmed.contains('\\') {
        return Err(AppError::InvalidInput("Invalid file name".to_string()));
    }
    let file_name = if trimmed.contains('.') {
        trimmed.to_string()
    } else {
        format!("{}.md", trimmed)
    };
    let target = Path::new(parent_dir).join(&file_name);
    if target.exists() {
        return Err(AppError::InvalidInput(format!(
            "File already exists: {}",
            file_name
        )));
    }
    let title = Path::new(&file_name)
        .file_stem()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| "未命名文档".to_string());
    let initial = format!("# {}\n\n", title);
    write_document_atomic(&target.to_string_lossy(), &initial)?;
    read_document(&target.to_string_lossy())
}

pub fn create_folder(parent_dir: &str, raw_name: &str) -> AppResult<String> {
    let trimmed = raw_name.trim();
    if trimmed.is_empty() || trimmed.contains('/') || trimmed.contains('\\') {
        return Err(AppError::InvalidInput("Invalid folder name".to_string()));
    }
    let target = Path::new(parent_dir).join(trimmed);
    if target.exists() {
        return Err(AppError::InvalidInput(format!(
            "Folder already exists: {}",
            trimmed
        )));
    }
    fs::create_dir_all(&target)?;
    Ok(target.to_string_lossy().to_string())
}

pub fn rename_entry(old_path: &str, new_name: &str) -> AppResult<String> {
    let trimmed = new_name.trim();
    if trimmed.is_empty() || trimmed.contains('/') || trimmed.contains('\\') {
        return Err(AppError::InvalidInput("Invalid new name".to_string()));
    }
    let src = PathBuf::from(old_path);
    if !src.exists() {
        return Err(AppError::InvalidInput(format!(
            "Source path does not exist: {}",
            old_path
        )));
    }
    let parent = src
        .parent()
        .ok_or_else(|| AppError::InvalidInput("Cannot rename root path".to_string()))?;
    let dst = parent.join(trimmed);
    if dst.exists() {
        return Err(AppError::InvalidInput(format!(
            "Target already exists: {}",
            trimmed
        )));
    }
    fs::rename(&src, &dst)?;
    Ok(dst.to_string_lossy().to_string())
}

pub fn delete_entry(path: &str) -> AppResult<()> {
    let target = PathBuf::from(path);
    if !target.exists() {
        return Err(AppError::InvalidInput(format!(
            "Path does not exist: {}",
            path
        )));
    }
    if target.is_dir() {
        fs::remove_dir_all(&target)?;
    } else {
        fs::remove_file(&target)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn test_workspace_crud_and_scan() {
        let dir = tempdir().unwrap();
        let root_str = dir.path().to_string_lossy().to_string();

        // Create hidden & ignored folders
        fs::create_dir_all(dir.path().join(".git")).unwrap();
        fs::create_dir_all(dir.path().join("node_modules")).unwrap();
        fs::write(dir.path().join("ignored.bin"), b"binary").unwrap();

        let sub = create_folder(&root_str, "essays").unwrap();
        let doc = create_file(&sub, "draft").unwrap();
        assert!(doc.name.ends_with(".md"));
        assert!(doc.content.starts_with("# draft"));

        let saved = write_document_atomic(&doc.path, "# draft\n\n你好，FullHouse。").unwrap();
        assert!(saved.bytes > 0);

        let read_back = read_document(&doc.path).unwrap();
        assert!(read_back.content.contains("你好，FullHouse。"));

        let renamed = rename_entry(&doc.path, "chapter1.md").unwrap();
        assert!(renamed.ends_with("chapter1.md"));

        let snap = open_workspace(&root_str).unwrap();
        assert_eq!(snap.tree.len(), 1);
        assert_eq!(snap.tree[0].name, "essays");
        let children = snap.tree[0].children.as_ref().unwrap();
        assert_eq!(children.len(), 1);
        assert_eq!(children[0].name, "chapter1.md");

        delete_entry(&renamed).unwrap();
        assert!(!Path::new(&renamed).exists());
    }
}
