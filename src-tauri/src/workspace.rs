use std::fs;
use std::path::{Component, Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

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

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ResolvedLocalAsset {
    pub raw_src: String,
    pub exists: bool,
    pub resolved_path: Option<String>,
    pub reason: Option<String>,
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

fn should_skip_file(name: &str) -> bool {
    name.starts_with('.')
}

/// Returns true if a filesystem watcher event path inside `root` should be ignored
/// (e.g. `.git/`, `node_modules/`, `target/`, hidden dot files, or `.linery-tmp-*` atomic temp files).
pub fn should_ignore_watch_path(root: &Path, path: &Path) -> bool {
    let rel = path.strip_prefix(root).unwrap_or(path);
    for comp in rel.components() {
        if let Component::Normal(os_name) = comp {
            let name = os_name.to_string_lossy();
            if name.starts_with('.')
                || name.starts_with(".linery-tmp-")
                || IGNORED_DIRS.contains(&name.as_ref())
            {
                return true;
            }
        }
    }
    false
}

/// Returns true if a `notify::Event` represents a relevant workspace change worth emitting.
pub fn should_emit_watch_event(root: &Path, event: &notify::Event) -> bool {
    if event.kind.is_access() || event.paths.is_empty() {
        return false;
    }
    event
        .paths
        .iter()
        .any(|p| !should_ignore_watch_path(root, p))
}

/// Trailing-edge debouncer for filesystem watcher notifications.
/// Coalesces rapid bursts (e.g. single atomic save or git operations) into one callback.
#[derive(Clone)]
pub struct WatchDebouncer {
    delay: Duration,
    deadline: Arc<Mutex<Option<Instant>>>,
}

impl WatchDebouncer {
    pub fn new(delay: Duration) -> Self {
        Self {
            delay,
            deadline: Arc::new(Mutex::new(None)),
        }
    }

    /// Record an event; invokes `on_fire` once after `delay` elapses with no newer events.
    pub fn trigger<F>(&self, on_fire: F)
    where
        F: FnOnce() + Send + 'static,
    {
        let next_deadline = Instant::now() + self.delay;
        let should_spawn = {
            let Ok(mut guard) = self.deadline.lock() else {
                return;
            };
            let was_idle = guard.is_none();
            *guard = Some(next_deadline);
            was_idle
        };

        if should_spawn {
            let deadline_ref = Arc::clone(&self.deadline);
            std::thread::spawn(move || loop {
                let wait = {
                    let Ok(mut guard) = deadline_ref.lock() else {
                        return;
                    };
                    match *guard {
                        Some(target) => {
                            let now = Instant::now();
                            if now >= target {
                                *guard = None;
                                None
                            } else {
                                Some(target.saturating_duration_since(now))
                            }
                        }
                        None => return,
                    }
                };

                match wait {
                    Some(dur) => std::thread::sleep(dur),
                    None => {
                        on_fire();
                        return;
                    }
                }
            });
        }
    }
}

fn normalize_canonical_path(path: PathBuf) -> PathBuf {
    #[cfg(windows)]
    {
        if let Some(s) = path.to_str() {
            if let Some(rest) = s.strip_prefix(r"\\?\UNC\") {
                return PathBuf::from(format!(r"\\{}", rest));
            }
            if let Some(rest) = s.strip_prefix(r"\\?\") {
                let bytes = rest.as_bytes();
                if bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' {
                    return PathBuf::from(rest);
                }
            }
        }
    }
    path
}

fn validate_entry_name<'a>(raw_name: &'a str, label: &str) -> AppResult<&'a str> {
    let trimmed = raw_name.trim();
    if trimmed.is_empty() {
        return Err(AppError::InvalidInput(format!("请输入有效的{}", label)));
    }
    if trimmed == "." || trimmed == ".." {
        return Err(AppError::InvalidInput(format!(
            "{}无效，不支持使用 . 或 ..",
            label
        )));
    }
    if trimmed.ends_with('.') {
        return Err(AppError::InvalidInput(format!(
            "{}无效，末尾不支持使用英文句点",
            label
        )));
    }
    if trimmed.chars().any(|c| {
        c.is_control()
            || matches!(
                c,
                '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|'
            )
    }) {
        return Err(AppError::InvalidInput(format!(
            "{}包含不支持的字符（如 / \\ : * ? \" < > |）",
            label
        )));
    }
    let mut comps = Path::new(trimmed).components();
    match (comps.next(), comps.next()) {
        (Some(Component::Normal(_)), None) => Ok(trimmed),
        _ => Err(AppError::InvalidInput(format!(
            "{}无效，仅支持单个文件或文件夹名称",
            label
        ))),
    }
}

struct TempFileGuard {
    path: PathBuf,
    active: bool,
}

impl TempFileGuard {
    fn new(path: PathBuf) -> Self {
        Self { path, active: true }
    }

    fn disarm(&mut self) {
        self.active = false;
    }
}

impl Drop for TempFileGuard {
    fn drop(&mut self) {
        if self.active {
            let _ = fs::remove_file(&self.path);
        }
    }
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
        } else if meta.is_file() && !should_skip_file(&name) && is_markdown_file(&path) {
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
            "工作区文件夹不存在：{}",
            path
        )));
    }
    let canonical = normalize_canonical_path(fs::canonicalize(&root).unwrap_or(root));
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
            "文档不存在：{}",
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
        .unwrap_or_else(|| "未命名草稿.md".to_string());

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
                match stat_document_modified_ms(path) {
                    Some(actual) if actual != expected => {
                        return Err(AppError::Conflict(
                            "文件已被外部程序修改，已阻止自动覆盖以避免丢失内容".to_string(),
                        ));
                    }
                    None => {
                        return Err(AppError::Conflict(
                            "文件已被外部移动或删除，已阻止自动重建，请选择强制覆盖或另存为副本"
                                .to_string(),
                        ));
                    }
                    Some(_) => {}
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
        AppError::InvalidInput(format!("保存路径无效，缺少父目录：{}", path))
    })?;
    if !parent.exists() {
        fs::create_dir_all(parent)?;
    }

    let tmp_name = format!(".linery-tmp-{}.tmp", Uuid::new_v4());
    let tmp_path = parent.join(tmp_name);
    let mut temp_guard = TempFileGuard::new(tmp_path.clone());
    fs::write(&tmp_path, content.as_bytes())?;

    // Atomic replace: on Windows std::fs::rename uses MoveFileExW(MOVEFILE_REPLACE_EXISTING).
    // If target is readonly or locked, fail cleanly and let TempFileGuard remove tmp_path.
    fs::rename(&tmp_path, &target)?;
    temp_guard.disarm();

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
    let trimmed = validate_entry_name(raw_name, "文档名")?;
    let file_name = if is_markdown_file(Path::new(trimmed)) {
        trimmed.to_string()
    } else {
        format!("{}.md", trimmed)
    };
    let parent = Path::new(parent_dir);
    let target = parent.join(&file_name);
    if target.parent() != Some(parent) {
        return Err(AppError::InvalidInput(
            "文档路径超出当前文件夹范围".to_string(),
        ));
    }
    if target.exists() {
        return Err(AppError::InvalidInput(format!(
            "文档已存在：{}",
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
    let trimmed = validate_entry_name(raw_name, "文件夹名")?;
    let parent = Path::new(parent_dir);
    let target = parent.join(trimmed);
    if target.parent() != Some(parent) {
        return Err(AppError::InvalidInput(
            "文件夹路径超出当前目录范围".to_string(),
        ));
    }
    if target.exists() {
        return Err(AppError::InvalidInput(format!(
            "文件夹已存在：{}",
            trimmed
        )));
    }
    fs::create_dir_all(&target)?;
    Ok(target.to_string_lossy().to_string())
}

pub fn rename_entry(old_path: &str, new_name: &str) -> AppResult<String> {
    let trimmed = validate_entry_name(new_name, "新名称")?;
    let src = PathBuf::from(old_path);
    if !src.exists() {
        return Err(AppError::InvalidInput(format!(
            "原路径不存在：{}",
            old_path
        )));
    }
    let parent = src
        .parent()
        .ok_or_else(|| AppError::InvalidInput("无法重命名根目录".to_string()))?;
    let dst = parent.join(trimmed);
    if dst.parent() != Some(parent) {
        return Err(AppError::InvalidInput(
            "目标路径超出当前文件夹范围".to_string(),
        ));
    }
    if dst.exists() {
        return Err(AppError::InvalidInput(format!(
            "目标名称已存在：{}",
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
            "路径不存在：{}",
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

fn percent_decode_str(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            let hi = (bytes[i + 1] as char).to_digit(16);
            let lo = (bytes[i + 2] as char).to_digit(16);
            if let (Some(h), Some(l)) = (hi, lo) {
                out.push(((h << 4) | l) as u8);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8(out).unwrap_or_else(|_| input.to_string())
}

fn strip_query_and_fragment(input: &str) -> &str {
    let end = input
        .find(|c| c == '?' || c == '#')
        .unwrap_or(input.len());
    &input[..end]
}

fn is_absolute_local_path(s: &str) -> bool {
    if Path::new(s).is_absolute() {
        return true;
    }
    let bytes = s.as_bytes();
    if bytes.len() >= 3
        && bytes[0].is_ascii_alphabetic()
        && bytes[1] == b':'
        && (bytes[2] == b'/' || bytes[2] == b'\\')
    {
        return true;
    }
    s.starts_with(r"\\") || s.starts_with("//")
}

fn push_unique_candidate(out: &mut Vec<PathBuf>, candidate: PathBuf) {
    if !out.contains(&candidate) {
        out.push(candidate);
    }
}

/// Resolve a single local image/asset reference from Markdown without emitting backend IO errors.
/// Supports relative paths (`./`, `../`, Windows backslashes), URL-encoded paths (`%20`, CJK),
/// query/fragment stripping, `file://` URLs, and absolute local paths.
pub fn resolve_local_asset(base_file_path: Option<&str>, raw_src: &str) -> ResolvedLocalAsset {
    let trimmed = raw_src.trim();
    let unwrapped = trimmed
        .strip_prefix('<')
        .and_then(|s| s.strip_suffix('>'))
        .unwrap_or(trimmed)
        .trim();

    if unwrapped.is_empty() {
        return ResolvedLocalAsset {
            raw_src: raw_src.to_string(),
            exists: false,
            resolved_path: None,
            reason: Some("invalid_path".to_string()),
        };
    }

    let mut candidates: Vec<PathBuf> = Vec::new();
    let mut requires_saved_doc = false;

    if unwrapped.len() >= 7 && unwrapped[..7].eq_ignore_ascii_case("file://") {
        let parsed = url::Url::parse(unwrapped)
            .ok()
            .and_then(|u| u.to_file_path().ok());
        if let Some(p) = parsed {
            push_unique_candidate(&mut candidates, p);
        } else {
            return ResolvedLocalAsset {
                raw_src: raw_src.to_string(),
                exists: false,
                resolved_path: None,
                reason: Some("invalid_path".to_string()),
            };
        }
    } else {
        let stripped = strip_query_and_fragment(unwrapped);
        let decoded_full = percent_decode_str(unwrapped);
        let decoded_stripped = percent_decode_str(stripped);

        let variants = [
            unwrapped,
            stripped,
            decoded_full.as_str(),
            decoded_stripped.as_str(),
        ];

        for variant in variants {
            if variant.is_empty() {
                continue;
            }
            if is_absolute_local_path(variant) {
                push_unique_candidate(&mut candidates, PathBuf::from(variant));
            } else if let Some(base_dir) = base_file_path
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .and_then(|s| Path::new(s).parent())
                .filter(|p| !p.as_os_str().is_empty())
            {
                let rel = PathBuf::from(variant);
                push_unique_candidate(&mut candidates, base_dir.join(rel));
            } else {
                requires_saved_doc = true;
            }
        }
    }

    for candidate in candidates {
        if candidate.is_file() {
            let canonical = normalize_canonical_path(fs::canonicalize(&candidate).unwrap_or(candidate));
            return ResolvedLocalAsset {
                raw_src: raw_src.to_string(),
                exists: true,
                resolved_path: Some(canonical.to_string_lossy().to_string()),
                reason: None,
            };
        }
    }

    let reason = if requires_saved_doc {
        "unsaved_document"
    } else {
        "missing"
    };

    ResolvedLocalAsset {
        raw_src: raw_src.to_string(),
        exists: false,
        resolved_path: None,
        reason: Some(reason.to_string()),
    }
}

pub fn resolve_local_assets(
    base_file_path: Option<&str>,
    raw_sources: &[String],
) -> Vec<ResolvedLocalAsset> {
    raw_sources
        .iter()
        .map(|src| resolve_local_asset(base_file_path, src))
        .collect()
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

        let saved = write_document_atomic(&doc.path, "# draft\n\n你好，Linery。").unwrap();
        assert!(saved.bytes > 0);

        let read_back = read_document(&doc.path).unwrap();
        assert!(read_back.content.contains("你好，Linery。"));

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

    #[test]
    fn reject_invalid_and_drive_relative_entry_names() {
        let dir = tempdir().unwrap();
        let root_str = dir.path().to_string_lossy().to_string();
        let valid_doc = create_file(&root_str, "valid.md").unwrap();

        for bad in [
            "",
            "   ",
            ".",
            "..",
            "C:escaped.md",
            "C:escaped_dir",
            "笔记:2026.md",
            "bad*name.md",
            "bad?name.md",
            "bad<name>.md",
            "bad|name.md",
            "trailing.",
            "sub/file.md",
            "sub\\file.md",
            "ctrl\x07char.md",
        ] {
            assert!(
                matches!(create_file(&root_str, bad), Err(AppError::InvalidInput(_))),
                "create_file should reject {:?}",
                bad
            );
            assert!(
                matches!(create_folder(&root_str, bad), Err(AppError::InvalidInput(_))),
                "create_folder should reject {:?}",
                bad
            );
            assert!(
                matches!(
                    rename_entry(&valid_doc.path, bad),
                    Err(AppError::InvalidInput(_))
                ),
                "rename_entry should reject {:?}",
                bad
            );
        }
    }

    #[test]
    fn open_workspace_strips_windows_extended_prefix_and_matches_created_paths() {
        let dir = tempdir().unwrap();
        let root_str = dir.path().to_string_lossy().to_string();
        let snap_initial = open_workspace(&root_str).unwrap();
        assert!(!snap_initial.root_path.starts_with(r"\\?\"));

        let doc = create_file(&snap_initial.root_path, "note.md").unwrap();
        let snap = open_workspace(&root_str).unwrap();
        assert!(!snap.root_path.starts_with(r"\\?\"));
        assert_eq!(snap.tree.len(), 1);
        assert_eq!(snap.tree[0].path, doc.path);
        assert!(doc.path.starts_with(&snap.root_path));

        #[cfg(windows)]
        {
            assert_eq!(
                normalize_canonical_path(PathBuf::from(r"\\?\C:\Notes\demo")),
                PathBuf::from(r"C:\Notes\demo")
            );
            assert_eq!(
                normalize_canonical_path(PathBuf::from(r"\\?\UNC\server\share\Notes")),
                PathBuf::from(r"\\server\share\Notes")
            );
        }
    }

    #[test]
    fn write_document_atomic_cleans_up_temp_file_on_readonly_failure_and_hides_dot_files() {
        let dir = tempdir().unwrap();
        let root_str = dir.path().to_string_lossy().to_string();
        let doc = create_file(&root_str, "locked.md").unwrap();
        let locked_path = PathBuf::from(&doc.path);

        // Mark target readonly
        let mut perms = fs::metadata(&locked_path).unwrap().permissions();
        perms.set_readonly(true);
        fs::set_permissions(&locked_path, perms).unwrap();

        let res = write_document_atomic(&doc.path, "# should fail");
        assert!(res.is_err());

        // Verify zero .linery-tmp-* files leaked on disk
        let leaked: Vec<String> = fs::read_dir(dir.path())
            .unwrap()
            .filter_map(|e| e.ok())
            .map(|e| e.file_name().to_string_lossy().to_string())
            .filter(|name| name.starts_with(".linery-tmp-"))
            .collect();
        assert!(leaked.is_empty(), "leaked temp files: {:?}", leaked);

        // Verify hidden dot markdown files are excluded from workspace tree
        fs::write(dir.path().join(".hidden.md"), "# hidden").unwrap();
        fs::write(dir.path().join(".linery-tmp-legacy.md"), "# orphan").unwrap();
        let snap = open_workspace(&root_str).unwrap();
        let names: Vec<&str> = snap.tree.iter().map(|n| n.name.as_str()).collect();
        assert_eq!(names, vec!["locked.md"]);

        // Restore write permission so tempdir cleans up cleanly on Windows
        let mut perms = fs::metadata(&locked_path).unwrap().permissions();
        perms.set_readonly(false);
        fs::set_permissions(&locked_path, perms).unwrap();
    }

    #[test]
    fn write_document_checked_detects_external_deletion_unless_forced() {
        let dir = tempdir().unwrap();
        let root_str = dir.path().to_string_lossy().to_string();
        let doc = create_file(&root_str, "deleted_target.md").unwrap();
        assert!(doc.modified_ms > 0);

        fs::remove_file(&doc.path).unwrap();
        assert!(!Path::new(&doc.path).exists());

        // Non-forced save must return Conflict and NOT recreate the file
        let conflict =
            write_document_checked(&doc.path, "# restored", Some(doc.modified_ms), false);
        assert!(matches!(conflict, Err(AppError::Conflict(_))));
        assert!(!Path::new(&doc.path).exists());

        // Forced save must recreate the file
        let forced =
            write_document_checked(&doc.path, "# restored", Some(doc.modified_ms), true).unwrap();
        assert_eq!(forced.bytes, "# restored".len());
        assert_eq!(fs::read_to_string(&doc.path).unwrap(), "# restored");
    }

    #[test]
    fn create_file_appends_md_for_dotted_titles_and_remains_visible() {
        let dir = tempdir().unwrap();
        let root_str = dir.path().to_string_lossy().to_string();

        let doc1 = create_file(&root_str, "1. 第一章").unwrap();
        let doc2 = create_file(&root_str, "2026.12.25 随笔").unwrap();
        let doc3 = create_file(&root_str, "already.md").unwrap();

        assert_eq!(doc1.name, "1. 第一章.md");
        assert_eq!(doc2.name, "2026.12.25 随笔.md");
        assert_eq!(doc3.name, "already.md");

        let snap = open_workspace(&root_str).unwrap();
        let names: Vec<&str> = snap.tree.iter().map(|n| n.name.as_str()).collect();
        assert_eq!(names.len(), 3);
        assert!(names.contains(&"1. 第一章.md"));
        assert!(names.contains(&"2026.12.25 随笔.md"));
        assert!(names.contains(&"already.md"));
    }

    #[test]
    fn watch_path_filter_ignores_git_node_modules_and_temp_files() {
        let root = PathBuf::from("/workspace/notes");

        for ignored in [
            root.join(".git").join("index.lock"),
            root.join(".git").join("objects").join("ab").join("1234"),
            root.join("node_modules").join("pkg").join("README.md"),
            root.join("target").join("debug").join("linery.exe"),
            root.join(".DS_Store"),
            root.join(".linery-tmp-550e8400-e29b.tmp"),
            root.join("sub").join(".linery-tmp-abc.tmp"),
            root.join(".obsidian").join("workspace.json"),
        ] {
            assert!(
                should_ignore_watch_path(&root, &ignored),
                "expected watcher to ignore {:?}",
                ignored
            );
        }

        for allowed in [
            root.join("chapter1.md"),
            root.join("essays").join("2026-draft.md"),
            root.join("notes.txt"),
        ] {
            assert!(
                !should_ignore_watch_path(&root, &allowed),
                "expected watcher to allow {:?}",
                allowed
            );
        }
    }

    #[test]
    fn watch_debouncer_coalesces_burst_events() {
        use std::sync::atomic::{AtomicUsize, Ordering};

        let debouncer = WatchDebouncer::new(Duration::from_millis(80));
        let fires = Arc::new(AtomicUsize::new(0));

        for _ in 0..10 {
            let counter = Arc::clone(&fires);
            debouncer.trigger(move || {
                counter.fetch_add(1, Ordering::SeqCst);
            });
            std::thread::sleep(Duration::from_millis(10));
        }

        std::thread::sleep(Duration::from_millis(180));
        assert_eq!(fires.load(Ordering::SeqCst), 1);
    }

    #[test]
    fn resolve_local_asset_handles_relative_encoded_parent_absolute_and_missing_paths() {
        let dir = tempdir().unwrap();
        let notes_dir = dir.path().join("notes");
        let assets_dir = notes_dir.join("assets");
        let shared_dir = dir.path().join("shared");
        fs::create_dir_all(&assets_dir).unwrap();
        fs::create_dir_all(&shared_dir).unwrap();

        let doc_path = notes_dir.join("chapter1.md");
        fs::write(&doc_path, "# Test").unwrap();
        let doc_path_str = doc_path.to_string_lossy().to_string();

        let cjk_space_img = assets_dir.join("结果 1.png");
        fs::write(&cjk_space_img, b"fake-png").unwrap();
        let shared_img = shared_dir.join("diagram.png");
        fs::write(&shared_img, b"fake-png").unwrap();

        // 1. Percent-encoded CJK + space with query/fragment
        let r_encoded = resolve_local_asset(
            Some(&doc_path_str),
            "./assets/%E7%BB%93%E6%9E%9C%201.png?v=2#center",
        );
        assert!(r_encoded.exists, "expected encoded image to resolve: {:?}", r_encoded);
        assert_eq!(r_encoded.reason, None);
        assert!(r_encoded
            .resolved_path
            .as_deref()
            .unwrap()
            .ends_with("结果 1.png"));

        // 2. Parent-relative path (`../shared/diagram.png`)
        let r_parent = resolve_local_asset(Some(&doc_path_str), "../shared/diagram.png");
        assert!(r_parent.exists);
        assert!(r_parent
            .resolved_path
            .as_deref()
            .unwrap()
            .ends_with("diagram.png"));

        // 3. Direct absolute path and file:// URL
        let abs_str = shared_img.to_string_lossy().to_string();
        let r_abs = resolve_local_asset(None, &abs_str);
        assert!(r_abs.exists);

        let file_url = url::Url::from_file_path(&shared_img).unwrap().to_string();
        let r_file_url = resolve_local_asset(None, &file_url);
        assert!(r_file_url.exists);

        // 4. Missing file returns exists=false with reason="missing" (no error)
        let r_missing = resolve_local_asset(Some(&doc_path_str), "./assets/nonexistent.png");
        assert!(!r_missing.exists);
        assert_eq!(r_missing.resolved_path, None);
        assert_eq!(r_missing.reason.as_deref(), Some("missing"));

        // 5. Directory path is not treated as an existing image file
        let r_dir = resolve_local_asset(Some(&doc_path_str), "./assets");
        assert!(!r_dir.exists);
        assert_eq!(r_dir.reason.as_deref(), Some("missing"));

        // 6. Relative path in an unsaved draft returns reason="unsaved_document"
        let r_unsaved = resolve_local_asset(None, "./assets/结果 1.png");
        assert!(!r_unsaved.exists);
        assert_eq!(r_unsaved.reason.as_deref(), Some("unsaved_document"));

        // 7. Empty input returns reason="invalid_path"
        let r_empty = resolve_local_asset(Some(&doc_path_str), "   ");
        assert!(!r_empty.exists);
        assert_eq!(r_empty.reason.as_deref(), Some("invalid_path"));
    }
}
