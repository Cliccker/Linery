use std::fs::{self, File};
use std::io::{ErrorKind, Write};
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::error::{AppError, AppResult};

pub const RECOVERY_FILENAME: &str = "recovery-snapshot.json";
#[cfg(test)]
const RECOVERY_SCHEMA_VERSION: u32 = 1;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RecoverySnapshot {
    pub version: u32,
    pub file_path: Option<String>,
    pub file_name: String,
    pub content: String,
    pub base_modified_ms: Option<u64>,
    pub is_dirty: bool,
    pub saved_at_ms: u64,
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

pub fn recovery_snapshot_path(app_data: &Path) -> PathBuf {
    app_data.join(RECOVERY_FILENAME)
}

/// Atomically persist a crash-recovery snapshot inside `app_data`:
/// write temp file -> `sync_all()` -> atomic rename.
pub fn save_recovery_snapshot(app_data: &Path, snapshot: &RecoverySnapshot) -> AppResult<()> {
    fs::create_dir_all(app_data)?;
    let target = recovery_snapshot_path(app_data);
    let tmp_name = format!(".linery-recovery-tmp-{}.tmp", Uuid::new_v4());
    let tmp_path = app_data.join(tmp_name);
    let mut guard = TempFileGuard::new(tmp_path.clone());

    let bytes = serde_json::to_vec(snapshot)
        .map_err(|e| AppError::Internal(format!("恢复快照序列化失败：{}", e)))?;

    {
        let mut file = File::create(&tmp_path)?;
        file.write_all(&bytes)?;
        file.sync_all()?;
    }

    fs::rename(&tmp_path, &target)?;
    guard.disarm();
    Ok(())
}

/// Load a previously saved crash-recovery snapshot if present and valid.
/// Corrupt or unreadable snapshot files degrade safely to `None` so startup is never blocked.
pub fn load_recovery_snapshot(app_data: &Path) -> Option<RecoverySnapshot> {
    let target = recovery_snapshot_path(app_data);
    if !target.is_file() {
        return None;
    }
    match fs::read_to_string(&target) {
        Ok(raw) => match serde_json::from_str::<RecoverySnapshot>(&raw) {
            Ok(snapshot) => Some(snapshot),
            Err(err) => {
                tracing::warn!(
                    "Ignoring corrupted recovery snapshot at {:?}: {}",
                    target,
                    err
                );
                None
            }
        },
        Err(err) => {
            tracing::warn!(
                "Failed to read recovery snapshot at {:?}: {}",
                target,
                err
            );
            None
        }
    }
}

/// Idempotently remove the crash-recovery snapshot file.
pub fn clear_recovery_snapshot(app_data: &Path) -> AppResult<()> {
    let target = recovery_snapshot_path(app_data);
    match fs::remove_file(&target) {
        Ok(()) => Ok(()),
        Err(err) if err.kind() == ErrorKind::NotFound => Ok(()),
        Err(err) => Err(AppError::Io(err)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    fn sample_snapshot(content: &str, file_path: Option<&str>) -> RecoverySnapshot {
        RecoverySnapshot {
            version: RECOVERY_SCHEMA_VERSION,
            file_path: file_path.map(str::to_string),
            file_name: "draft.md".to_string(),
            content: content.to_string(),
            base_modified_ms: Some(1_700_000_000_000),
            is_dirty: true,
            saved_at_ms: 1_700_000_001_000,
        }
    }

    #[test]
    fn save_load_overwrite_and_clear_recovery_snapshot() {
        let dir = tempdir().unwrap();
        assert_eq!(load_recovery_snapshot(dir.path()), None);

        let first = sample_snapshot("# 第一版草稿", None);
        save_recovery_snapshot(dir.path(), &first).unwrap();
        assert_eq!(load_recovery_snapshot(dir.path()), Some(first));

        let second = sample_snapshot("# 第二版正文\n\n已更新内容", Some("D:\\Notes\\chapter1.md"));
        save_recovery_snapshot(dir.path(), &second).unwrap();
        assert_eq!(load_recovery_snapshot(dir.path()), Some(second));

        // Verify no temporary files leaked
        let leaked: Vec<String> = fs::read_dir(dir.path())
            .unwrap()
            .filter_map(|e| e.ok())
            .map(|e| e.file_name().to_string_lossy().to_string())
            .filter(|name| name.starts_with(".linery-recovery-tmp-"))
            .collect();
        assert!(leaked.is_empty(), "leaked temp files: {:?}", leaked);

        // Clear is idempotent
        clear_recovery_snapshot(dir.path()).unwrap();
        assert_eq!(load_recovery_snapshot(dir.path()), None);
        clear_recovery_snapshot(dir.path()).unwrap();
    }

    #[test]
    fn corrupt_recovery_snapshot_degrades_safely_to_none() {
        let dir = tempdir().unwrap();
        fs::write(recovery_snapshot_path(dir.path()), "{not valid json").unwrap();
        assert_eq!(load_recovery_snapshot(dir.path()), None);
    }
}
