use std::fs::{self, File};
use std::io::{ErrorKind, Write};
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::error::{AppError, AppResult};

pub const RECOVERY_FILENAME: &str = "recovery-snapshot.json";
pub const RECOVERY_SCHEMA_VERSION: u32 = 1;

/// Serializes recovery snapshot persistence and clearing, rejecting stale out-of-order IPC calls.
#[derive(Debug, Default)]
pub struct RecoveryCoordinator {
    last_seq: u64,
}

impl RecoveryCoordinator {
    pub fn save(
        &mut self,
        app_data: &Path,
        snapshot: &RecoverySnapshot,
        seq: Option<u64>,
    ) -> AppResult<bool> {
        if let Some(s) = seq {
            if s <= self.last_seq {
                tracing::debug!(
                    "Ignoring stale recovery snapshot save (seq={}, last_seq={})",
                    s,
                    self.last_seq
                );
                return Ok(false);
            }
            self.last_seq = s;
        }
        save_recovery_snapshot(app_data, snapshot)?;
        Ok(true)
    }

    pub fn clear(&mut self, app_data: &Path, seq: Option<u64>) -> AppResult<bool> {
        if let Some(s) = seq {
            if s <= self.last_seq {
                tracing::debug!(
                    "Ignoring stale recovery snapshot clear (seq={}, last_seq={})",
                    s,
                    self.last_seq
                );
                return Ok(false);
            }
            self.last_seq = s;
        }
        clear_recovery_snapshot(app_data)?;
        Ok(true)
    }
}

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
            Ok(snapshot) => {
                if snapshot.version != RECOVERY_SCHEMA_VERSION {
                    tracing::warn!(
                        "Ignoring recovery snapshot with unsupported version {} (expected {}) at {:?}",
                        snapshot.version,
                        RECOVERY_SCHEMA_VERSION,
                        target
                    );
                    None
                } else {
                    Some(snapshot)
                }
            }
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

    #[test]
    fn unsupported_schema_version_degrades_safely_to_none() {
        let dir = tempdir().unwrap();
        for bad_version in [0u32, 2, 99] {
            let mut snap = sample_snapshot("# Future or invalid version", None);
            snap.version = bad_version;
            save_recovery_snapshot(dir.path(), &snap).unwrap();
            assert_eq!(
                load_recovery_snapshot(dir.path()),
                None,
                "version {} should be rejected",
                bad_version
            );
        }
    }

    #[test]
    fn non_utf8_snapshot_degrades_safely_to_none() {
        let dir = tempdir().unwrap();
        fs::write(recovery_snapshot_path(dir.path()), [0xff, 0xfe, 0x00, 0x80]).unwrap();
        assert_eq!(load_recovery_snapshot(dir.path()), None);
    }

    #[test]
    fn save_failure_cleans_up_temp_file() {
        let dir = tempdir().unwrap();
        // Create a directory at the target file path so fs::rename fails
        fs::create_dir(recovery_snapshot_path(dir.path())).unwrap();
        let snap = sample_snapshot("# Should fail rename", None);
        let res = save_recovery_snapshot(dir.path(), &snap);
        assert!(res.is_err(), "rename onto an existing directory must fail");

        let leaked: Vec<String> = fs::read_dir(dir.path())
            .unwrap()
            .filter_map(|e| e.ok())
            .map(|e| e.file_name().to_string_lossy().to_string())
            .filter(|name| name.starts_with(".linery-recovery-tmp-"))
            .collect();
        assert!(leaked.is_empty(), "temp file leaked after error: {:?}", leaked);
    }

    #[test]
    fn large_content_and_unicode_paths_round_trip() {
        let dir = tempdir().unwrap();
        let large_content = "# 长文测试\n\n".to_string() + &"这是一段用于压力测试的中文正文内容。\n".repeat(4000);
        let special_path = "D:\\我的笔记 (2026)\\草稿 #1 [终版].md";
        let snap = RecoverySnapshot {
            version: RECOVERY_SCHEMA_VERSION,
            file_path: Some(special_path.to_string()),
            file_name: "草稿 #1 [终版].md".to_string(),
            content: large_content.clone(),
            base_modified_ms: Some(1_700_123_456_789),
            is_dirty: true,
            saved_at_ms: 1_700_123_459_999,
        };
        save_recovery_snapshot(dir.path(), &snap).unwrap();
        let loaded = load_recovery_snapshot(dir.path()).unwrap();
        assert_eq!(loaded, snap);
        assert_eq!(loaded.content.len(), large_content.len());
    }

    #[test]
    fn coordinator_rejects_stale_out_of_order_writes_and_clears() {
        let dir = tempdir().unwrap();
        let mut coord = RecoveryCoordinator::default();

        let snap1 = sample_snapshot("# Draft v1", None);
        let snap2 = sample_snapshot("# Draft v2", Some("D:\\Notes\\a.md"));

        // Save seq=1 succeeds
        assert!(coord.save(dir.path(), &snap1, Some(1)).unwrap());
        assert_eq!(load_recovery_snapshot(dir.path()), Some(snap1.clone()));

        // Clear seq=2 succeeds
        assert!(coord.clear(dir.path(), Some(2)).unwrap());
        assert_eq!(load_recovery_snapshot(dir.path()), None);

        // Stale save seq=1 (or duplicate seq=2) is rejected and does NOT resurrect snapshot
        assert!(!coord.save(dir.path(), &snap1, Some(1)).unwrap());
        assert!(!coord.save(dir.path(), &snap1, Some(2)).unwrap());
        assert_eq!(load_recovery_snapshot(dir.path()), None);

        // Newer save seq=3 succeeds
        assert!(coord.save(dir.path(), &snap2, Some(3)).unwrap());
        assert_eq!(load_recovery_snapshot(dir.path()), Some(snap2.clone()));

        // Stale clear seq=2 is rejected and does NOT wipe newer snapshot
        assert!(!coord.clear(dir.path(), Some(2)).unwrap());
        assert_eq!(load_recovery_snapshot(dir.path()), Some(snap2));
    }
}
