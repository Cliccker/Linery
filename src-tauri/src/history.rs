use std::path::{Path, PathBuf};
use std::time::Duration;

use chrono::Utc;
use rusqlite::{params, Connection, ErrorCode, OptionalExtension};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use uuid::Uuid;

use crate::error::{AppError, AppResult};

const SCHEMA_VERSION: i64 = 1;
pub const HISTORY_DB_FILENAME: &str = "history.db";
const DEFAULT_MAX_AUTO_VERSIONS: usize = 50;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DocumentVersionMeta {
    pub id: String,
    pub file_path: String,
    pub file_name: String,
    pub content_hash: String,
    pub word_count: usize,
    pub word_delta: i64,
    pub byte_len: usize,
    pub source: String,
    pub label: Option<String>,
    pub created_at_ms: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DocumentVersionDetail {
    pub id: String,
    pub file_path: String,
    pub file_name: String,
    pub content_hash: String,
    pub word_count: usize,
    pub word_delta: i64,
    pub byte_len: usize,
    pub source: String,
    pub label: Option<String>,
    pub created_at_ms: i64,
    pub content: String,
    pub prev_version_id: Option<String>,
    pub prev_content: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordVersionRequest {
    pub file_path: String,
    pub file_name: String,
    pub content: String,
    pub word_count: Option<usize>,
    pub source: String,
    pub label: Option<String>,
    pub max_auto_versions: Option<usize>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RecordVersionOutcome {
    pub status: String,
    pub version: Option<DocumentVersionMeta>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct HistoryLocalDataInfo {
    pub document_count: usize,
    pub version_count: usize,
    pub total_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct HistoryClearDataResult {
    pub removed_versions: usize,
    pub reclaimed_bytes: u64,
}

/// Strip Windows verbatim prefixes (`\\?\`, `\\?\UNC\`, `//?/`, `//?/UNC/`) while preserving original casing/separators.
pub fn clean_display_path(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.len() >= 8 {
        let prefix = &trimmed[..8];
        if prefix.eq_ignore_ascii_case(r"\\?\UNC\") || prefix.eq_ignore_ascii_case("//?/UNC/") {
            let sep = if trimmed.starts_with(r"\\") {
                r"\\"
            } else {
                "//"
            };
            return format!("{}{}", sep, &trimmed[8..]);
        }
    }
    if let Some(rest) = trimmed
        .strip_prefix(r"\\?\")
        .or_else(|| trimmed.strip_prefix("//?/"))
    {
        return rest.to_string();
    }
    trimmed.to_string()
}

/// Normalize a file path into a stable cross-platform lookup key.
pub fn normalize_doc_path_key(raw: &str) -> String {
    let cleaned = clean_display_path(raw).replace('\\', "/");
    let stripped = if cleaned.len() > 1 {
        cleaned.trim_end_matches('/')
    } else {
        cleaned.as_str()
    };
    stripped.to_lowercase()
}

fn extract_file_name(path: &str, fallback: &str) -> String {
    let normalized = path.replace('\\', "/");
    normalized
        .rsplit('/')
        .find(|s| !s.is_empty())
        .map(str::to_string)
        .unwrap_or_else(|| {
            let trimmed = fallback.trim();
            if trimmed.is_empty() {
                "未命名草稿.md".to_string()
            } else {
                trimmed.to_string()
            }
        })
}

fn compute_content_hash(content: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(content.as_bytes());
    hex::encode(hasher.finalize())
}

fn normalize_source(raw: &str) -> &'static str {
    match raw.trim() {
        "manual" => "manual",
        "restore_backup" => "restore_backup",
        _ => "auto",
    }
}

fn normalize_label(raw: Option<&str>) -> Option<String> {
    raw.map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.chars().take(120).collect())
}

fn fallback_word_count(content: &str) -> usize {
    content
        .chars()
        .filter(|c| !c.is_whitespace())
        .count()
}

fn is_corrupt_db_error(err: &AppError) -> bool {
    matches!(
        err,
        AppError::Db(rusqlite::Error::SqliteFailure(inner, _))
            if matches!(inner.code, ErrorCode::NotADatabase | ErrorCode::DatabaseCorrupt)
    )
}

fn quarantine_corrupt_db(path: &Path) -> AppResult<PathBuf> {
    let parent = path.parent().unwrap_or_else(|| Path::new("."));
    let file_name = path
        .file_name()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| HISTORY_DB_FILENAME.to_string());
    let ts = Utc::now().format("%Y%m%d%H%M%S").to_string();

    let mut backup_name = format!("{}.corrupt-{}", file_name, ts);
    let mut backup_path = parent.join(&backup_name);
    let mut seq = 1u32;
    while backup_path.exists() {
        backup_name = format!("{}.corrupt-{}-{}", file_name, ts, seq);
        backup_path = parent.join(&backup_name);
        seq += 1;
    }

    if path.exists() {
        std::fs::rename(path, &backup_path)?;
    }
    for suffix in ["-wal", "-shm"] {
        let side = parent.join(format!("{}{}", file_name, suffix));
        if side.exists() {
            let side_backup = parent.join(format!("{}{}", backup_name, suffix));
            let _ = std::fs::rename(&side, &side_backup);
        }
    }
    Ok(backup_path)
}

struct MetaRow {
    id: String,
    file_path: String,
    file_name: String,
    content_hash: String,
    word_count: usize,
    byte_len: usize,
    source: String,
    label: Option<String>,
    created_at_ms: i64,
}

impl MetaRow {
    fn into_meta(self, word_delta: i64) -> DocumentVersionMeta {
        DocumentVersionMeta {
            id: self.id,
            file_path: self.file_path,
            file_name: self.file_name,
            content_hash: self.content_hash,
            word_count: self.word_count,
            word_delta,
            byte_len: self.byte_len,
            source: self.source,
            label: self.label,
            created_at_ms: self.created_at_ms,
        }
    }
}

pub struct HistoryDb {
    conn: Connection,
}

impl HistoryDb {
    pub fn open(path: &Path) -> AppResult<Self> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let conn = Connection::open(path)?;
        let db = Self { conn };
        db.init_schema()?;
        Ok(db)
    }

    pub fn open_with_recovery(path: &Path) -> AppResult<Self> {
        match Self::open(path) {
            Ok(db) => Ok(db),
            Err(err) if is_corrupt_db_error(&err) => {
                let backup = quarantine_corrupt_db(path)?;
                tracing::warn!(
                    "Recovered corrupted history database; backup saved to {:?}",
                    backup
                );
                Self::open(path)
            }
            Err(err) => Err(err),
        }
    }

    #[cfg(test)]
    pub fn open_in_memory() -> AppResult<Self> {
        let conn = Connection::open_in_memory()?;
        let db = Self { conn };
        db.init_schema()?;
        Ok(db)
    }

    fn init_schema(&self) -> AppResult<()> {
        self.conn.busy_timeout(Duration::from_secs(5))?;
        self.conn.execute_batch("PRAGMA foreign_keys = ON;")?;

        let version: i64 = self
            .conn
            .query_row("PRAGMA user_version;", [], |r| r.get(0))?;
        if version >= SCHEMA_VERSION {
            return Ok(());
        }

        self.conn.execute_batch(
            r#"
            PRAGMA journal_mode = WAL;
            PRAGMA foreign_keys = ON;

            CREATE TABLE IF NOT EXISTS document_versions (
                id TEXT PRIMARY KEY,
                file_path TEXT NOT NULL,
                file_path_norm TEXT NOT NULL,
                file_name TEXT NOT NULL,
                content TEXT NOT NULL,
                content_hash TEXT NOT NULL,
                word_count INTEGER NOT NULL,
                byte_len INTEGER NOT NULL,
                source TEXT NOT NULL,
                label TEXT,
                created_at_ms INTEGER NOT NULL
            );

            CREATE INDEX IF NOT EXISTS idx_doc_versions_path_time
                ON document_versions(file_path_norm, created_at_ms DESC);

            PRAGMA user_version = 1;
            "#,
        )?;
        Ok(())
    }

    fn query_predecessor_word_count(
        &self,
        file_path_norm: &str,
        created_at_ms: i64,
        rowid: i64,
    ) -> AppResult<Option<usize>> {
        let count: Option<i64> = self
            .conn
            .query_row(
                "SELECT word_count FROM document_versions
                 WHERE file_path_norm = ?1
                   AND (created_at_ms < ?2 OR (created_at_ms = ?2 AND rowid < ?3))
                 ORDER BY created_at_ms DESC, rowid DESC
                 LIMIT 1",
                params![file_path_norm, created_at_ms, rowid],
                |r| r.get(0),
            )
            .optional()?;
        Ok(count.map(|c| c.max(0) as usize))
    }

    fn fetch_meta_by_id(&self, id: &str) -> AppResult<Option<DocumentVersionMeta>> {
        let row: Option<(i64, String, MetaRow)> = self
            .conn
            .query_row(
                "SELECT rowid, file_path_norm, id, file_path, file_name, content_hash, word_count, byte_len, source, label, created_at_ms
                 FROM document_versions
                 WHERE id = ?1",
                params![id],
                |r| {
                    let rowid: i64 = r.get(0)?;
                    let norm: String = r.get(1)?;
                    let meta = MetaRow {
                        id: r.get(2)?,
                        file_path: r.get(3)?,
                        file_name: r.get(4)?,
                        content_hash: r.get(5)?,
                        word_count: r.get::<_, i64>(6)?.max(0) as usize,
                        byte_len: r.get::<_, i64>(7)?.max(0) as usize,
                        source: r.get(8)?,
                        label: r.get(9)?,
                        created_at_ms: r.get(10)?,
                    };
                    Ok((rowid, norm, meta))
                },
            )
            .optional()?;

        match row {
            Some((rowid, norm, meta)) => {
                let delta = match self.query_predecessor_word_count(&norm, meta.created_at_ms, rowid)? {
                    Some(prev_words) => meta.word_count as i64 - prev_words as i64,
                    None => 0,
                };
                Ok(Some(meta.into_meta(delta)))
            }
            None => Ok(None),
        }
    }

    pub fn record_version(&self, req: &RecordVersionRequest) -> AppResult<RecordVersionOutcome> {
        let display_path = clean_display_path(&req.file_path);
        if display_path.is_empty() {
            return Err(AppError::InvalidInput(
                "请先将文档保存到本地后再记录版本".to_string(),
            ));
        }

        let norm_path = normalize_doc_path_key(&display_path);
        let file_name = extract_file_name(&display_path, &req.file_name);
        let source = normalize_source(&req.source);
        let clean_label = normalize_label(req.label.as_deref());
        let content_hash = compute_content_hash(&req.content);
        let byte_len = req.content.len();
        let word_count = req
            .word_count
            .unwrap_or_else(|| fallback_word_count(&req.content));
        let max_auto = req
            .max_auto_versions
            .unwrap_or(DEFAULT_MAX_AUTO_VERSIONS)
            .clamp(5, 500);

        let latest: Option<(String, String, i64, i64, String, Option<String>)> = self
            .conn
            .query_row(
                "SELECT id, content_hash, created_at_ms, word_count, source, label
                 FROM document_versions
                 WHERE file_path_norm = ?1
                 ORDER BY created_at_ms DESC, rowid DESC
                 LIMIT 1",
                params![&norm_path],
                |r| {
                    Ok((
                        r.get(0)?,
                        r.get(1)?,
                        r.get(2)?,
                        r.get(3)?,
                        r.get(4)?,
                        r.get(5)?,
                    ))
                },
            )
            .optional()?;

        if let Some((latest_id, latest_hash, latest_ts, latest_words, _latest_source, latest_label)) =
            latest
        {
            if latest_hash == content_hash {
                if source == "manual" {
                    let next_label = clean_label.or(latest_label);
                    self.conn.execute(
                        "UPDATE document_versions
                         SET source = 'manual', label = ?1, file_path = ?2, file_name = ?3, word_count = ?4
                         WHERE id = ?5",
                        params![
                            next_label,
                            &display_path,
                            &file_name,
                            word_count as i64,
                            &latest_id
                        ],
                    )?;
                    let meta = self.fetch_meta_by_id(&latest_id)?;
                    return Ok(RecordVersionOutcome {
                        status: "upgraded".to_string(),
                        version: meta,
                    });
                }
                return Ok(RecordVersionOutcome {
                    status: "skipped".to_string(),
                    version: None,
                });
            }

            let now_ms = Utc::now().timestamp_millis();
            let created_at_ms = if now_ms <= latest_ts {
                latest_ts + 1
            } else {
                now_ms
            };
            let id = Uuid::new_v4().to_string();
            let delta = word_count as i64 - latest_words;

            self.conn.execute(
                "INSERT INTO document_versions
                 (id, file_path, file_path_norm, file_name, content, content_hash, word_count, byte_len, source, label, created_at_ms)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
                params![
                    &id,
                    &display_path,
                    &norm_path,
                    &file_name,
                    &req.content,
                    &content_hash,
                    word_count as i64,
                    byte_len as i64,
                    source,
                    &clean_label,
                    created_at_ms
                ],
            )?;

            self.prune_excess_auto_versions(&norm_path, max_auto)?;

            return Ok(RecordVersionOutcome {
                status: "inserted".to_string(),
                version: Some(DocumentVersionMeta {
                    id,
                    file_path: display_path,
                    file_name,
                    content_hash,
                    word_count,
                    word_delta: delta,
                    byte_len,
                    source: source.to_string(),
                    label: clean_label,
                    created_at_ms,
                }),
            });
        }

        let created_at_ms = Utc::now().timestamp_millis();
        let id = Uuid::new_v4().to_string();

        self.conn.execute(
            "INSERT INTO document_versions
             (id, file_path, file_path_norm, file_name, content, content_hash, word_count, byte_len, source, label, created_at_ms)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
            params![
                &id,
                &display_path,
                &norm_path,
                &file_name,
                &req.content,
                &content_hash,
                word_count as i64,
                byte_len as i64,
                source,
                &clean_label,
                created_at_ms
            ],
        )?;

        self.prune_excess_auto_versions(&norm_path, max_auto)?;

        Ok(RecordVersionOutcome {
            status: "inserted".to_string(),
            version: Some(DocumentVersionMeta {
                id,
                file_path: display_path,
                file_name,
                content_hash,
                word_count,
                word_delta: 0,
                byte_len,
                source: source.to_string(),
                label: clean_label,
                created_at_ms,
            }),
        })
    }

    fn prune_excess_auto_versions(&self, file_path_norm: &str, max_auto: usize) -> AppResult<usize> {
        let deleted = self.conn.execute(
            "DELETE FROM document_versions
             WHERE id IN (
                 SELECT id FROM document_versions
                 WHERE file_path_norm = ?1
                   AND source = 'auto'
                   AND (label IS NULL OR TRIM(label) = '')
                 ORDER BY created_at_ms DESC, rowid DESC
                 LIMIT -1 OFFSET ?2
             )",
            params![file_path_norm, max_auto as i64],
        )?;
        Ok(deleted)
    }

    pub fn list_versions(&self, file_path: &str, limit: usize) -> AppResult<Vec<DocumentVersionMeta>> {
        let norm_path = normalize_doc_path_key(file_path);
        if norm_path.is_empty() {
            return Ok(Vec::new());
        }
        let clamped_limit = limit.clamp(1, 500);

        let mut stmt = self.conn.prepare(
            "SELECT id, file_path, file_name, content_hash, word_count, byte_len, source, label, created_at_ms
             FROM document_versions
             WHERE file_path_norm = ?1
             ORDER BY created_at_ms DESC, rowid DESC
             LIMIT ?2",
        )?;

        let rows = stmt
            .query_map(params![&norm_path, (clamped_limit + 1) as i64], |r| {
                Ok(MetaRow {
                    id: r.get(0)?,
                    file_path: r.get(1)?,
                    file_name: r.get(2)?,
                    content_hash: r.get(3)?,
                    word_count: r.get::<_, i64>(4)?.max(0) as usize,
                    byte_len: r.get::<_, i64>(5)?.max(0) as usize,
                    source: r.get(6)?,
                    label: r.get(7)?,
                    created_at_ms: r.get(8)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;

        let word_counts: Vec<i64> = rows.iter().map(|r| r.word_count as i64).collect();
        let result = rows
            .into_iter()
            .take(clamped_limit)
            .enumerate()
            .map(|(idx, row)| {
                let delta = if let Some(prev_words) = word_counts.get(idx + 1) {
                    row.word_count as i64 - *prev_words
                } else {
                    0
                };
                row.into_meta(delta)
            })
            .collect();

        Ok(result)
    }

    pub fn get_version_detail(&self, id: &str) -> AppResult<DocumentVersionDetail> {
        let row: Option<(i64, String, MetaRow, String)> = self
            .conn
            .query_row(
                "SELECT rowid, file_path_norm, id, file_path, file_name, content_hash, word_count, byte_len, source, label, created_at_ms, content
                 FROM document_versions
                 WHERE id = ?1",
                params![id],
                |r| {
                    let rowid: i64 = r.get(0)?;
                    let norm: String = r.get(1)?;
                    let meta = MetaRow {
                        id: r.get(2)?,
                        file_path: r.get(3)?,
                        file_name: r.get(4)?,
                        content_hash: r.get(5)?,
                        word_count: r.get::<_, i64>(6)?.max(0) as usize,
                        byte_len: r.get::<_, i64>(7)?.max(0) as usize,
                        source: r.get(8)?,
                        label: r.get(9)?,
                        created_at_ms: r.get(10)?,
                    };
                    let content: String = r.get(11)?;
                    Ok((rowid, norm, meta, content))
                },
            )
            .optional()?;

        let (rowid, norm, meta, content) = row.ok_or_else(|| {
            AppError::InvalidInput("所选历史版本不存在或已被删除".to_string())
        })?;

        let prev: Option<(String, String, i64)> = self
            .conn
            .query_row(
                "SELECT id, content, word_count
                 FROM document_versions
                 WHERE file_path_norm = ?1
                   AND (created_at_ms < ?2 OR (created_at_ms = ?2 AND rowid < ?3))
                 ORDER BY created_at_ms DESC, rowid DESC
                 LIMIT 1",
                params![&norm, meta.created_at_ms, rowid],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .optional()?;

        let (prev_version_id, prev_content, word_delta) = match prev {
            Some((pid, pcontent, pwords)) => (
                Some(pid),
                Some(pcontent),
                meta.word_count as i64 - pwords.max(0),
            ),
            None => (None, None, 0),
        };

        Ok(DocumentVersionDetail {
            id: meta.id,
            file_path: meta.file_path,
            file_name: meta.file_name,
            content_hash: meta.content_hash,
            word_count: meta.word_count,
            word_delta,
            byte_len: meta.byte_len,
            source: meta.source,
            label: meta.label,
            created_at_ms: meta.created_at_ms,
            content,
            prev_version_id,
            prev_content,
        })
    }

    pub fn update_version_label(
        &self,
        id: &str,
        label: Option<&str>,
    ) -> AppResult<DocumentVersionMeta> {
        let clean_label = normalize_label(label);
        let changed = self.conn.execute(
            "UPDATE document_versions SET label = ?1 WHERE id = ?2",
            params![&clean_label, id],
        )?;
        if changed == 0 {
            return Err(AppError::InvalidInput(
                "所选历史版本不存在或已被删除".to_string(),
            ));
        }
        self.fetch_meta_by_id(id)?
            .ok_or_else(|| AppError::InvalidInput("所选历史版本不存在或已被删除".to_string()))
    }

    pub fn delete_version(&self, id: &str) -> AppResult<bool> {
        let changed = self
            .conn
            .execute("DELETE FROM document_versions WHERE id = ?1", params![id])?;
        Ok(changed > 0)
    }

    pub fn rebase_paths(&mut self, old_path: &str, new_path: &str) -> AppResult<usize> {
        let old_clean = clean_display_path(old_path);
        let new_clean = clean_display_path(new_path);
        let old_norm = normalize_doc_path_key(&old_clean);
        if old_norm.is_empty() || new_clean.is_empty() {
            return Ok(0);
        }

        let old_prefix_norm = format!("{}/", old_norm);
        let old_prefix_len = old_clean
            .trim_end_matches(|c| c == '/' || c == '\\')
            .len();
        let new_base = new_clean.trim_end_matches(|c| c == '/' || c == '\\');

        let matches: Vec<(String, String, String, String)> = {
            let mut stmt = self.conn.prepare(
                "SELECT id, file_path, file_path_norm, file_name
                 FROM document_versions
                 WHERE file_path_norm = ?1 OR file_path_norm LIKE ?2",
            )?;
            let like_pattern = format!("{}%", old_prefix_norm);
            let rows = stmt
                .query_map(params![&old_norm, &like_pattern], |r| {
                    Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))
                })?
                .collect::<Result<Vec<_>, _>>()?;
            rows
        };

        if matches.is_empty() {
            return Ok(0);
        }

        let tx = self.conn.transaction()?;
        let mut updated = 0usize;
        for (id, current_path, current_norm, current_name) in matches {
            let next_path = if current_norm == old_norm {
                new_clean.clone()
            } else if current_norm.starts_with(&old_prefix_norm) {
                let current_clean = clean_display_path(&current_path);
                let suffix = if current_clean.len() >= old_prefix_len
                    && current_clean.is_char_boundary(old_prefix_len)
                {
                    &current_clean[old_prefix_len..]
                } else {
                    continue;
                };
                format!("{}{}", new_base, suffix)
            } else {
                continue;
            };

            let next_norm = normalize_doc_path_key(&next_path);
            let next_name = if current_norm == old_norm {
                extract_file_name(&next_path, &current_name)
            } else {
                current_name
            };

            tx.execute(
                "UPDATE document_versions
                 SET file_path = ?1, file_path_norm = ?2, file_name = ?3
                 WHERE id = ?4",
                params![&next_path, &next_norm, &next_name, &id],
            )?;
            updated += 1;
        }
        tx.commit()?;
        Ok(updated)
    }

    pub fn count_stats(&self) -> AppResult<(usize, usize)> {
        let (doc_count, version_count): (i64, i64) = self.conn.query_row(
            "SELECT COUNT(DISTINCT file_path_norm), COUNT(*) FROM document_versions",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )?;
        Ok((doc_count.max(0) as usize, version_count.max(0) as usize))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn record_deduplicates_auto_and_upgrades_manual_in_place() {
        let db = HistoryDb::open_in_memory().unwrap();

        let r1 = db
            .record_version(&RecordVersionRequest {
                file_path: "/notes/essay.md".to_string(),
                file_name: "essay.md".to_string(),
                content: "第一段文字。".to_string(),
                word_count: Some(5),
                source: "auto".to_string(),
                label: None,
                max_auto_versions: Some(50),
            })
            .unwrap();
        assert_eq!(r1.status, "inserted");
        assert_eq!(r1.version.as_ref().unwrap().word_delta, 0);

        // Identical auto save is skipped
        let r2 = db
            .record_version(&RecordVersionRequest {
                file_path: "/notes/essay.md".to_string(),
                file_name: "essay.md".to_string(),
                content: "第一段文字。".to_string(),
                word_count: Some(5),
                source: "auto".to_string(),
                label: None,
                max_auto_versions: Some(50),
            })
            .unwrap();
        assert_eq!(r2.status, "skipped");
        assert!(r2.version.is_none());

        // Manual save with identical content upgrades existing latest snapshot in place
        let r3 = db
            .record_version(&RecordVersionRequest {
                file_path: "/notes/essay.md".to_string(),
                file_name: "essay.md".to_string(),
                content: "第一段文字。".to_string(),
                word_count: Some(5),
                source: "manual".to_string(),
                label: Some("  初稿定稿  ".to_string()),
                max_auto_versions: Some(50),
            })
            .unwrap();
        assert_eq!(r3.status, "upgraded");
        let upgraded = r3.version.unwrap();
        assert_eq!(upgraded.source, "manual");
        assert_eq!(upgraded.label.as_deref(), Some("初稿定稿"));
        assert_eq!(upgraded.id, r1.version.unwrap().id);

        // Subsequent edit produces inserted version with word_delta
        let r4 = db
            .record_version(&RecordVersionRequest {
                file_path: "/notes/essay.md".to_string(),
                file_name: "essay.md".to_string(),
                content: "第一段文字。\n\n第二段补充的内容。".to_string(),
                word_count: Some(13),
                source: "auto".to_string(),
                label: None,
                max_auto_versions: Some(50),
            })
            .unwrap();
        assert_eq!(r4.status, "inserted");
        assert_eq!(r4.version.as_ref().unwrap().word_delta, 8);

        let list = db.list_versions("/notes/essay.md", 50).unwrap();
        assert_eq!(list.len(), 2);
        assert_eq!(list[0].word_delta, 8);
        assert_eq!(list[1].word_delta, 0);

        let detail = db.get_version_detail(&list[0].id).unwrap();
        assert_eq!(detail.prev_version_id.as_deref(), Some(list[1].id.as_str()));
        assert_eq!(detail.prev_content.as_deref(), Some("第一段文字。"));
    }

    #[test]
    fn prune_only_removes_oldest_unlabeled_auto_versions() {
        let db = HistoryDb::open_in_memory().unwrap();

        // 1. Old manual version (must survive)
        let manual = db
            .record_version(&RecordVersionRequest {
                file_path: "/notes/book.md".to_string(),
                file_name: "book.md".to_string(),
                content: "v0 manual".to_string(),
                word_count: Some(2),
                source: "manual".to_string(),
                label: Some("开篇".to_string()),
                max_auto_versions: Some(5),
            })
            .unwrap()
            .version
            .unwrap();

        // 2. Old unlabeled auto version (will be pruned)
        let old_auto = db
            .record_version(&RecordVersionRequest {
                file_path: "/notes/book.md".to_string(),
                file_name: "book.md".to_string(),
                content: "v1 auto".to_string(),
                word_count: Some(2),
                source: "auto".to_string(),
                label: None,
                max_auto_versions: Some(5),
            })
            .unwrap()
            .version
            .unwrap();

        // 3. Old auto version WITH a user remark (must survive)
        let labeled_auto = db
            .record_version(&RecordVersionRequest {
                file_path: "/notes/book.md".to_string(),
                file_name: "book.md".to_string(),
                content: "v2 labeled auto".to_string(),
                word_count: Some(3),
                source: "auto".to_string(),
                label: Some("保留节选".to_string()),
                max_auto_versions: Some(5),
            })
            .unwrap()
            .version
            .unwrap();

        // 4. Restore backup (must survive)
        let backup = db
            .record_version(&RecordVersionRequest {
                file_path: "/notes/book.md".to_string(),
                file_name: "book.md".to_string(),
                content: "v3 backup".to_string(),
                word_count: Some(2),
                source: "restore_backup".to_string(),
                label: Some("恢复前自动备份".to_string()),
                max_auto_versions: Some(5),
            })
            .unwrap()
            .version
            .unwrap();

        // 5. Add 5 newer unlabeled auto versions (cap = 5)
        for i in 4..9 {
            db.record_version(&RecordVersionRequest {
                file_path: "/notes/book.md".to_string(),
                file_name: "book.md".to_string(),
                content: format!("v{} auto", i),
                word_count: Some(2),
                source: "auto".to_string(),
                label: None,
                max_auto_versions: Some(5),
            })
            .unwrap();
        }

        let list = db.list_versions("/notes/book.md", 100).unwrap();
        let ids: Vec<&str> = list.iter().map(|v| v.id.as_str()).collect();
        assert!(!ids.contains(&old_auto.id.as_str()), "oldest unlabeled auto must be pruned");
        assert!(ids.contains(&manual.id.as_str()), "manual version must be preserved");
        assert!(ids.contains(&labeled_auto.id.as_str()), "labeled auto version must be preserved");
        assert!(ids.contains(&backup.id.as_str()), "restore backup must be preserved");
        assert_eq!(list.len(), 8); // 3 protected + 5 latest unlabeled auto
    }

    #[test]
    fn rebase_paths_handles_file_and_parent_folder_renames() {
        let mut db = HistoryDb::open_in_memory().unwrap();

        db.record_version(&RecordVersionRequest {
            file_path: r"\\?\D:\Notes\drafts\chapter1.md".to_string(),
            file_name: "chapter1.md".to_string(),
            content: "章节一".to_string(),
            word_count: Some(3),
            source: "manual".to_string(),
            label: Some("初稿".to_string()),
            max_auto_versions: Some(50),
        })
        .unwrap();

        // Parent folder rename
        let moved_folder = db
            .rebase_paths(r"D:\Notes\drafts", r"D:\Notes\published")
            .unwrap();
        assert_eq!(moved_folder, 1);

        let after_folder = db.list_versions(r"D:\Notes\published\chapter1.md", 20).unwrap();
        assert_eq!(after_folder.len(), 1);
        assert_eq!(after_folder[0].file_name, "chapter1.md");

        // Direct file rename
        let moved_file = db
            .rebase_paths(
                r"D:\Notes\published\chapter1.md",
                r"D:\Notes\published\ch1-final.md",
            )
            .unwrap();
        assert_eq!(moved_file, 1);

        assert!(db
            .list_versions(r"D:\Notes\published\chapter1.md", 20)
            .unwrap()
            .is_empty());
        let after_file = db
            .list_versions(r"D:\Notes\published\ch1-final.md", 20)
            .unwrap();
        assert_eq!(after_file.len(), 1);
        assert_eq!(after_file[0].file_name, "ch1-final.md");
    }

    #[test]
    fn history_db_lazy_file_and_cleanup() {
        let dir = tempdir().unwrap();
        let history_dir = dir.path().join("plugins").join("history");
        let db_path = history_dir.join(HISTORY_DB_FILENAME);

        assert!(!db_path.exists());

        {
            let db = HistoryDb::open_with_recovery(&db_path).unwrap();
            db.record_version(&RecordVersionRequest {
                file_path: "/tmp/doc.md".to_string(),
                file_name: "doc.md".to_string(),
                content: "hello".to_string(),
                word_count: Some(1),
                source: "auto".to_string(),
                label: None,
                max_auto_versions: Some(50),
            })
            .unwrap();
            assert_eq!(db.count_stats().unwrap(), (1, 1));
        }

        assert!(db_path.exists());
        std::fs::remove_dir_all(&history_dir).unwrap();
        assert!(!history_dir.exists());
    }
}
