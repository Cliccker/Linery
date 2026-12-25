use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::time::Duration;

use rusqlite::{params, Connection, ErrorCode, OptionalExtension};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::error::{AppError, AppResult};

const SCHEMA_VERSION: i64 = 1;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FlomoAttachment {
    pub kind: String, // "image" | "audio" | "file"
    pub local_path: Option<String>,
    pub url: Option<String>,
    pub name: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FlomoMemo {
    pub id: String,
    pub flomo_slug: Option<String>,
    pub content_html: String,
    pub content_md: String,
    pub content_plain: String,
    pub created_at: String,
    pub updated_at: String,
    pub source: String,
    pub tags: Vec<String>,
    pub attachments: Vec<FlomoAttachment>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FlomoMemoInput {
    pub flomo_slug: Option<String>,
    pub content_html: String,
    pub content_md: String,
    pub content_plain: String,
    pub created_at: String,
    pub updated_at: String,
    pub source: String,
    pub tags: Vec<String>,
    pub attachments: Vec<FlomoAttachment>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FlomoTagCount {
    pub tag: String,
    pub count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FlomoStats {
    pub total_memos: usize,
    pub total_tags: usize,
    pub last_synced_at: Option<String>,
    pub latest_memo_at: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum UpsertOutcome {
    Inserted,
    Updated,
    Skipped,
}

pub fn compute_content_hash(created_at: &str, content_plain: &str) -> String {
    let normalized_time = created_at.trim();
    let normalized_text: String = content_plain
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    let mut hasher = Sha256::new();
    hasher.update(normalized_time.as_bytes());
    hasher.update(b"\n");
    hasher.update(normalized_text.as_bytes());
    hex::encode(hasher.finalize())
}

pub struct FlomoDb {
    conn: Connection,
}

impl FlomoDb {
    pub fn open(path: &Path) -> AppResult<Self> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let conn = Connection::open(path)?;
        let db = Self { conn };
        db.init_schema()?;
        Ok(db)
    }

    /// Open the SQLite database with automatic quarantine & recovery if the file is corrupted
    /// (`NotADatabase` / `DatabaseCorrupt`). Returns `(db, Some(backup_path))` when recovered.
    pub fn open_with_recovery(path: &Path) -> AppResult<(Self, Option<PathBuf>)> {
        match Self::open(path) {
            Ok(db) => Ok((db, None)),
            Err(err) if is_corrupt_db_error(&err) => {
                let backup = quarantine_corrupt_db(path)?;
                let db = Self::open(path)?;
                Ok((db, Some(backup)))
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

        // Fast-path: skip redundant DDL on already-initialized databases.
        // Also forces SQLite to validate the database header immediately on open.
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

            CREATE TABLE IF NOT EXISTS flomo_memos (
                id TEXT PRIMARY KEY,
                flomo_slug TEXT UNIQUE,
                content_hash TEXT NOT NULL,
                content_html TEXT NOT NULL,
                content_md TEXT NOT NULL,
                content_plain TEXT NOT NULL,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                source TEXT NOT NULL,
                attachments_json TEXT NOT NULL DEFAULT '[]',
                is_deleted INTEGER NOT NULL DEFAULT 0
            );

            CREATE INDEX IF NOT EXISTS idx_flomo_memos_created_at ON flomo_memos(created_at DESC);
            CREATE INDEX IF NOT EXISTS idx_flomo_memos_content_hash ON flomo_memos(content_hash);

            CREATE TABLE IF NOT EXISTS flomo_memo_tags (
                memo_id TEXT NOT NULL,
                tag TEXT NOT NULL,
                PRIMARY KEY (memo_id, tag),
                FOREIGN KEY (memo_id) REFERENCES flomo_memos(id) ON DELETE CASCADE
            );

            CREATE INDEX IF NOT EXISTS idx_flomo_memo_tags_tag ON flomo_memo_tags(tag);

            CREATE VIRTUAL TABLE IF NOT EXISTS flomo_memos_fts USING fts5(
                memo_id UNINDEXED,
                content_plain,
                tags_text,
                tokenize = 'trigram'
            );

            CREATE TABLE IF NOT EXISTS flomo_sync_state (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS app_settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );

            PRAGMA user_version = 1;
            "#,
        )?;
        Ok(())
    }

    pub fn upsert_memo(&self, input: &FlomoMemoInput) -> AppResult<UpsertOutcome> {
        let content_hash = compute_content_hash(&input.created_at, &input.content_plain);
        let attachments_json = serde_json::to_string(&input.attachments)?;

        // 1. Try match by flomo_slug first
        let existing_by_slug: Option<(String, Option<String>, String, String)> =
            if let Some(slug) = &input.flomo_slug {
                self.conn
                    .query_row(
                        "SELECT id, flomo_slug, content_hash, updated_at FROM flomo_memos WHERE flomo_slug = ?1",
                        params![slug],
                        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
                    )
                    .optional()?
            } else {
                None
            };

        // 2. Fallback: match by content_hash so ZIP import & MCP sync merge cleanly without duplication.
        // When the incoming memo carries a flomo_slug, ONLY match rows without a flomo_slug
        // so distinct cloud memos (e.g. SLUG_A vs SLUG_B) with identical content/timestamp never hijack each other.
        let existing = match existing_by_slug {
            Some(row) => Some(row),
            None => {
                if input.flomo_slug.is_some() {
                    self.conn
                        .query_row(
                            "SELECT id, flomo_slug, content_hash, updated_at FROM flomo_memos WHERE content_hash = ?1 AND (flomo_slug IS NULL OR flomo_slug = '')",
                            params![&content_hash],
                            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
                        )
                        .optional()?
                } else {
                    self.conn
                        .query_row(
                            "SELECT id, flomo_slug, content_hash, updated_at FROM flomo_memos WHERE content_hash = ?1",
                            params![&content_hash],
                            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
                        )
                        .optional()?
                }
            }
        };

        let tags_joined = input.tags.join(" ");

        if let Some((existing_id, existing_slug, existing_hash, existing_updated)) = existing {
            let existing_missing_slug = existing_slug
                .as_deref()
                .map(|s| s.trim().is_empty())
                .unwrap_or(true);
            let needs_slug_backfill = existing_missing_slug && input.flomo_slug.is_some();
            if existing_hash == content_hash
                && existing_updated >= input.updated_at
                && !needs_slug_backfill
            {
                return Ok(UpsertOutcome::Skipped);
            }

            self.conn.execute(
                r#"
                UPDATE flomo_memos
                SET flomo_slug = COALESCE(?1, flomo_slug),
                    content_hash = ?2,
                    content_html = ?3,
                    content_md = ?4,
                    content_plain = ?5,
                    updated_at = ?6,
                    attachments_json = CASE WHEN ?7 = '[]' THEN attachments_json ELSE ?7 END,
                    is_deleted = 0
                WHERE id = ?8
                "#,
                params![
                    input.flomo_slug,
                    content_hash,
                    input.content_html,
                    input.content_md,
                    input.content_plain,
                    input.updated_at,
                    attachments_json,
                    existing_id
                ],
            )?;

            self.replace_tags_and_fts(&existing_id, &input.tags, &input.content_plain, &tags_joined)?;
            return Ok(UpsertOutcome::Updated);
        }

        let new_id = input
            .flomo_slug
            .clone()
            .unwrap_or_else(|| format!("zip_{}", &content_hash[..24]));

        self.conn.execute(
            r#"
            INSERT INTO flomo_memos (
                id, flomo_slug, content_hash, content_html, content_md, content_plain,
                created_at, updated_at, source, attachments_json, is_deleted
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, 0)
            "#,
            params![
                new_id,
                input.flomo_slug,
                content_hash,
                input.content_html,
                input.content_md,
                input.content_plain,
                input.created_at,
                input.updated_at,
                input.source,
                attachments_json
            ],
        )?;

        self.replace_tags_and_fts(&new_id, &input.tags, &input.content_plain, &tags_joined)?;
        Ok(UpsertOutcome::Inserted)
    }

    pub fn upsert_batch(&mut self, inputs: &[FlomoMemoInput]) -> AppResult<(usize, usize, usize)> {
        let tx = self.conn.unchecked_transaction()?;
        let mut inserted = 0;
        let mut updated = 0;
        let mut skipped = 0;

        for input in inputs {
            match self.upsert_memo(input)? {
                UpsertOutcome::Inserted => inserted += 1,
                UpsertOutcome::Updated => updated += 1,
                UpsertOutcome::Skipped => skipped += 1,
            }
        }
        tx.commit()?;
        Ok((inserted, updated, skipped))
    }

    pub fn mark_deleted_by_slugs(&mut self, slugs: &[String]) -> AppResult<usize> {
        if slugs.is_empty() {
            return Ok(0);
        }
        let tx = self.conn.unchecked_transaction()?;
        let mut count = 0usize;
        for slug in slugs {
            let memo_id: Option<String> = self
                .conn
                .query_row(
                    "SELECT id FROM flomo_memos WHERE flomo_slug = ?1 OR id = ?1",
                    params![slug],
                    |r| r.get(0),
                )
                .optional()?;
            if let Some(id) = memo_id {
                self.conn.execute(
                    "UPDATE flomo_memos SET is_deleted = 1 WHERE id = ?1",
                    params![&id],
                )?;
                self.conn.execute(
                    "DELETE FROM flomo_memos_fts WHERE memo_id = ?1",
                    params![&id],
                )?;
                count += 1;
            }
        }
        tx.commit()?;
        Ok(count)
    }

    pub fn delete_memo_by_id(&mut self, id: &str) -> AppResult<bool> {
        let affected = self.conn.execute(
            "UPDATE flomo_memos SET is_deleted = 1 WHERE id = ?1",
            params![id],
        )?;
        self.conn.execute(
            "DELETE FROM flomo_memos_fts WHERE memo_id = ?1",
            params![id],
        )?;
        Ok(affected > 0)
    }

    pub fn clear_all_flomo_data(&mut self) -> AppResult<usize> {
        let count: i64 = self.conn.query_row(
            "SELECT COUNT(*) FROM flomo_memos WHERE is_deleted = 0",
            [],
            |r| r.get(0),
        )?;
        let tx = self.conn.transaction()?;
        tx.execute("DELETE FROM flomo_memo_tags", [])?;
        tx.execute("DELETE FROM flomo_memos_fts", [])?;
        tx.execute("DELETE FROM flomo_memos", [])?;
        tx.execute("DELETE FROM flomo_sync_state", [])?;
        tx.commit()?;
        Ok(count.max(0) as usize)
    }

    pub fn list_active_slugs(&self) -> AppResult<Vec<String>> {
        let mut stmt = self.conn.prepare(
            "SELECT flomo_slug FROM flomo_memos WHERE is_deleted = 0 AND flomo_slug IS NOT NULL AND flomo_slug != ''",
        )?;
        let rows = stmt.query_map([], |r| r.get::<_, String>(0))?;
        let mut slugs = Vec::new();
        for row in rows {
            slugs.push(row?);
        }
        Ok(slugs)
    }

    pub fn get_memo_by_id(&self, id: &str) -> AppResult<Option<FlomoMemo>> {
        let row = self
            .conn
            .query_row(
                r#"
                SELECT id, flomo_slug, content_html, content_md, content_plain,
                       created_at, updated_at, source, attachments_json
                FROM flomo_memos
                WHERE id = ?1 AND is_deleted = 0
                "#,
                params![id],
                |r| {
                    let attachments_raw: String = r.get(8)?;
                    let attachments: Vec<FlomoAttachment> =
                        serde_json::from_str(&attachments_raw).unwrap_or_default();
                    Ok(FlomoMemo {
                        id: r.get(0)?,
                        flomo_slug: r.get(1)?,
                        content_html: r.get(2)?,
                        content_md: r.get(3)?,
                        content_plain: r.get(4)?,
                        created_at: r.get(5)?,
                        updated_at: r.get(6)?,
                        source: r.get(7)?,
                        tags: Vec::new(),
                        attachments,
                    })
                },
            )
            .optional()?;
        match row {
            Some(mut memo) => {
                memo.tags = self.get_tags_for_memo(&memo.id)?;
                Ok(Some(memo))
            }
            None => Ok(None),
        }
    }

    pub fn update_memo_content(
        &mut self,
        id: &str,
        content_html: &str,
        content_md: &str,
        content_plain: &str,
        tags: &[String],
        updated_at: &str,
    ) -> AppResult<FlomoMemo> {
        let existing = self.get_memo_by_id(id)?.ok_or_else(|| {
            crate::error::AppError::InvalidInput(format!("未找到 ID 为 {} 的 flomo 卡片", id))
        })?;
        let content_hash = compute_content_hash(&existing.created_at, content_plain);
        let tags_joined = tags.join(" ");

        let tx = self.conn.unchecked_transaction()?;
        self.conn.execute(
            r#"
            UPDATE flomo_memos
            SET content_hash = ?1,
                content_html = ?2,
                content_md = ?3,
                content_plain = ?4,
                updated_at = ?5
            WHERE id = ?6
            "#,
            params![
                content_hash,
                content_html,
                content_md,
                content_plain,
                updated_at,
                id
            ],
        )?;
        self.replace_tags_and_fts(id, tags, content_plain, &tags_joined)?;
        tx.commit()?;

        self.get_memo_by_id(id)?.ok_or_else(|| {
            crate::error::AppError::Internal("更新后读取卡片失败".to_string())
        })
    }

    fn replace_tags_and_fts(
        &self,
        memo_id: &str,
        tags: &[String],
        content_plain: &str,
        tags_text: &str,
    ) -> AppResult<()> {
        self.conn.execute(
            "DELETE FROM flomo_memo_tags WHERE memo_id = ?1",
            params![memo_id],
        )?;
        for tag in tags {
            let clean = tag.trim().trim_start_matches('#');
            if !clean.is_empty() {
                self.conn.execute(
                    "INSERT OR IGNORE INTO flomo_memo_tags (memo_id, tag) VALUES (?1, ?2)",
                    params![memo_id, clean],
                )?;
            }
        }
        self.conn.execute(
            "DELETE FROM flomo_memos_fts WHERE memo_id = ?1",
            params![memo_id],
        )?;
        self.conn.execute(
            "INSERT INTO flomo_memos_fts (memo_id, content_plain, tags_text) VALUES (?1, ?2, ?3)",
            params![memo_id, content_plain, tags_text],
        )?;
        Ok(())
    }

    pub fn query_memos(
        &self,
        query: Option<&str>,
        tag: Option<&str>,
        limit: usize,
        offset: usize,
    ) -> AppResult<Vec<FlomoMemo>> {
        let q = query.map(str::trim).filter(|s| !s.is_empty());
        let t = tag
            .map(|s| s.trim().trim_start_matches('#'))
            .filter(|s| !s.is_empty());

        let limit_i = limit.clamp(1, 200) as i64;
        let offset_i = offset as i64;

        let mut sql = String::from(
            r#"
            SELECT DISTINCT m.id, m.flomo_slug, m.content_html, m.content_md, m.content_plain,
                   m.created_at, m.updated_at, m.source, m.attachments_json
            FROM flomo_memos m
            "#,
        );
        let mut conditions = vec!["m.is_deleted = 0".to_string()];
        let mut bind_values: Vec<rusqlite::types::Value> = Vec::new();

        if let Some(tag_val) = t {
            sql.push_str(" JOIN flomo_memo_tags mt ON mt.memo_id = m.id ");
            let prefix_pattern = format!("{}/%", escape_like_pattern(tag_val));
            bind_values.push(rusqlite::types::Value::Text(tag_val.to_string()));
            let idx1 = bind_values.len();
            bind_values.push(rusqlite::types::Value::Text(prefix_pattern));
            let idx2 = bind_values.len();
            conditions.push(format!(
                "(mt.tag = ?{} OR mt.tag LIKE ?{} ESCAPE '\\')",
                idx1, idx2
            ));
        }

        if let Some(q_val) = q {
            // SQLite FTS5 trigram tokenizer requires >= 3 characters; for 1-2 char queries (common in CJK),
            // gracefully fall back to LIKE so short Chinese words still return instant results.
            if q_val.chars().count() >= 3 {
                sql.push_str(" JOIN flomo_memos_fts f ON f.memo_id = m.id ");
                let escaped = q_val.replace('"', "\"\"");
                let fts_query = format!("\"{}\"", escaped);
                bind_values.push(rusqlite::types::Value::Text(fts_query));
                let idx = bind_values.len();
                conditions.push(format!("flomo_memos_fts MATCH ?{}", idx));
            } else {
                let like_pattern = format!("%{}%", escape_like_pattern(q_val));
                bind_values.push(rusqlite::types::Value::Text(like_pattern));
                let idx = bind_values.len();
                conditions.push(format!(
                    "(m.content_plain LIKE ?{0} ESCAPE '\\' OR EXISTS (SELECT 1 FROM flomo_memo_tags t2 WHERE t2.memo_id = m.id AND t2.tag LIKE ?{0} ESCAPE '\\'))",
                    idx
                ));
            }
        }

        sql.push_str(" WHERE ");
        sql.push_str(&conditions.join(" AND "));
        sql.push_str(" ORDER BY m.created_at DESC LIMIT ? OFFSET ?");

        bind_values.push(rusqlite::types::Value::Integer(limit_i));
        bind_values.push(rusqlite::types::Value::Integer(offset_i));

        let mut stmt = self.conn.prepare(&sql)?;
        let rows = stmt.query_map(rusqlite::params_from_iter(bind_values), |r| {
            let attachments_raw: String = r.get(8)?;
            let attachments: Vec<FlomoAttachment> =
                serde_json::from_str(&attachments_raw).unwrap_or_default();
            Ok(FlomoMemo {
                id: r.get(0)?,
                flomo_slug: r.get(1)?,
                content_html: r.get(2)?,
                content_md: r.get(3)?,
                content_plain: r.get(4)?,
                created_at: r.get(5)?,
                updated_at: r.get(6)?,
                source: r.get(7)?,
                tags: Vec::new(),
                attachments,
            })
        })?;

        let mut memos = Vec::new();
        for row in rows {
            let mut memo = row?;
            memo.tags = self.get_tags_for_memo(&memo.id)?;
            memos.push(memo);
        }
        Ok(memos)
    }

    fn get_tags_for_memo(&self, memo_id: &str) -> AppResult<Vec<String>> {
        let mut stmt = self
            .conn
            .prepare("SELECT tag FROM flomo_memo_tags WHERE memo_id = ?1 ORDER BY tag ASC")?;
        let rows = stmt.query_map(params![memo_id], |r| r.get::<_, String>(0))?;
        let mut tags = Vec::new();
        for t in rows {
            tags.push(t?);
        }
        Ok(tags)
    }

    pub fn list_tags(&self) -> AppResult<Vec<FlomoTagCount>> {
        let mut stmt = self.conn.prepare(
            r#"
            SELECT mt.tag, COUNT(DISTINCT mt.memo_id) as cnt
            FROM flomo_memo_tags mt
            JOIN flomo_memos m ON m.id = mt.memo_id
            WHERE m.is_deleted = 0
            GROUP BY mt.tag
            ORDER BY cnt DESC, mt.tag ASC
            "#,
        )?;
        let rows = stmt.query_map([], |r| {
            Ok(FlomoTagCount {
                tag: r.get(0)?,
                count: r.get::<_, i64>(1)? as usize,
            })
        })?;
        let mut list = Vec::new();
        for item in rows {
            list.push(item?);
        }
        Ok(list)
    }

    pub fn get_stats(&self) -> AppResult<FlomoStats> {
        let total_memos: i64 = self.conn.query_row(
            "SELECT COUNT(*) FROM flomo_memos WHERE is_deleted = 0",
            [],
            |r| r.get(0),
        )?;
        let total_tags: i64 = self.conn.query_row(
            r#"
            SELECT COUNT(DISTINCT mt.tag)
            FROM flomo_memo_tags mt
            JOIN flomo_memos m ON m.id = mt.memo_id
            WHERE m.is_deleted = 0
            "#,
            [],
            |r| r.get(0),
        )?;
        let latest_memo_at: Option<String> = self
            .conn
            .query_row(
                "SELECT MAX(created_at) FROM flomo_memos WHERE is_deleted = 0",
                [],
                |r| r.get(0),
            )
            .optional()?
            .flatten();
        let last_synced_at = self.get_sync_state("last_synced_at")?;

        Ok(FlomoStats {
            total_memos: total_memos as usize,
            total_tags: total_tags as usize,
            last_synced_at,
            latest_memo_at,
        })
    }

    pub fn get_sync_state(&self, key: &str) -> AppResult<Option<String>> {
        Ok(self
            .conn
            .query_row(
                "SELECT value FROM flomo_sync_state WHERE key = ?1",
                params![key],
                |r| r.get(0),
            )
            .optional()?)
    }

    pub fn set_sync_state(&self, key: &str, value: &str) -> AppResult<()> {
        self.conn.execute(
            "INSERT INTO flomo_sync_state (key, value) VALUES (?1, ?2)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            params![key, value],
        )?;
        Ok(())
    }

    pub fn get_setting(&self, key: &str) -> AppResult<Option<String>> {
        Ok(self
            .conn
            .query_row(
                "SELECT value FROM app_settings WHERE key = ?1",
                params![key],
                |r| r.get(0),
            )
            .optional()?)
    }

    pub fn set_setting(&self, key: &str, value: &str) -> AppResult<()> {
        self.conn.execute(
            "INSERT INTO app_settings (key, value) VALUES (?1, ?2)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            params![key, value],
        )?;
        Ok(())
    }

    pub fn get_all_settings(&self) -> AppResult<BTreeMap<String, String>> {
        let mut stmt = self
            .conn
            .prepare("SELECT key, value FROM app_settings ORDER BY key ASC")?;
        let rows = stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))?;
        let mut map = BTreeMap::new();
        for row in rows {
            let (k, v) = row?;
            map.insert(k, v);
        }
        Ok(map)
    }
}

fn escape_like_pattern(raw: &str) -> String {
    raw.replace('\\', "\\\\")
        .replace('%', "\\%")
        .replace('_', "\\_")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_fts5_cjk_search_and_cross_source_dedup() {
        let mut db = FlomoDb::open_in_memory().unwrap();

        let zip_memo = FlomoMemoInput {
            flomo_slug: None,
            content_html: "<p>#阅读/方法论 卡片笔记写作法强调原子化思考。</p>".to_string(),
            content_md: "#阅读/方法论 卡片笔记写作法强调原子化思考。".to_string(),
            content_plain: "#阅读/方法论 卡片笔记写作法强调原子化思考。".to_string(),
            created_at: "2026-06-05 14:30:00".to_string(),
            updated_at: "2026-06-05 14:30:00".to_string(),
            source: "zip_import".to_string(),
            tags: vec!["阅读/方法论".to_string()],
            attachments: vec![],
        };

        let (ins, upd, skp) = db.upsert_batch(&[zip_memo.clone()]).unwrap();
        assert_eq!((ins, upd, skp), (1, 0, 0));

        // 1-2 char CJK query (LIKE fallback)
        let short_res = db.query_memos(Some("卡片"), None, 20, 0).unwrap();
        assert_eq!(short_res.len(), 1);

        // >= 3 char CJK query (FTS5 trigram)
        let fts_res = db.query_memos(Some("原子化思考"), None, 20, 0).unwrap();
        assert_eq!(fts_res.len(), 1);

        // Hierarchical parent tag query
        let tag_res = db.query_memos(None, Some("阅读"), 20, 0).unwrap();
        assert_eq!(tag_res.len(), 1);

        // MCP sync brings same memo with official slug -> merges instead of duplicating
        let mcp_memo = FlomoMemoInput {
            flomo_slug: Some("MjM1ODQzOTM3".to_string()),
            source: "mcp_sync".to_string(),
            ..zip_memo
        };
        let outcome = db.upsert_memo(&mcp_memo).unwrap();
        assert_eq!(outcome, UpsertOutcome::Updated);

        let stats = db.get_stats().unwrap();
        assert_eq!(stats.total_memos, 1);
    }

    #[test]
    fn test_upsert_slug_isolation_skip_deleted_tags_and_like_escape() {
        let mut db = FlomoDb::open_in_memory().unwrap();

        let memo_a = FlomoMemoInput {
            flomo_slug: Some("SLUG_A".to_string()),
            content_html: "<p>#独立标签 相同内容卡片</p>".to_string(),
            content_md: "#独立标签 相同内容卡片".to_string(),
            content_plain: "#独立标签 相同内容卡片".to_string(),
            created_at: "2026-06-05 14:30:00".to_string(),
            updated_at: "2026-06-05 14:30:00".to_string(),
            source: "mcp_sync".to_string(),
            tags: vec!["独立标签".to_string()],
            attachments: vec![],
        };

        // 1. Insert SLUG_A, then re-upsert identical MCP memo -> must return Skipped
        assert_eq!(db.upsert_memo(&memo_a).unwrap(), UpsertOutcome::Inserted);
        assert_eq!(db.upsert_memo(&memo_a).unwrap(), UpsertOutcome::Skipped);

        // 2. Insert SLUG_B with identical content & created_at -> must NOT hijack SLUG_A
        let memo_b = FlomoMemoInput {
            flomo_slug: Some("SLUG_B".to_string()),
            ..memo_a.clone()
        };
        assert_eq!(db.upsert_memo(&memo_b).unwrap(), UpsertOutcome::Inserted);
        let mut active_slugs = db.list_active_slugs().unwrap();
        active_slugs.sort();
        assert_eq!(active_slugs, vec!["SLUG_A", "SLUG_B"]);

        // 3. Short 1-2 char LIKE query must escape %, _, and \
        let wildcard_pct = db.query_memos(Some("%"), None, 20, 0).unwrap();
        assert_eq!(wildcard_pct.len(), 0);
        let wildcard_under = db.query_memos(Some("_"), None, 20, 0).unwrap();
        assert_eq!(wildcard_under.len(), 0);

        // Literal % match still works when content actually contains %
        let memo_pct = FlomoMemoInput {
            flomo_slug: Some("SLUG_PCT".to_string()),
            content_html: "<p>完成率 100%</p>".to_string(),
            content_md: "完成率 100%".to_string(),
            content_plain: "完成率 100%".to_string(),
            created_at: "2026-06-06 10:00:00".to_string(),
            updated_at: "2026-06-06 10:00:00".to_string(),
            source: "mcp_sync".to_string(),
            tags: vec![],
            attachments: vec![],
        };
        db.upsert_memo(&memo_pct).unwrap();
        let literal_pct = db.query_memos(Some("%"), None, 20, 0).unwrap();
        assert_eq!(literal_pct.len(), 1);
        assert_eq!(literal_pct[0].flomo_slug.as_deref(), Some("SLUG_PCT"));

        // 4. Deleting memos must keep stats.total_tags consistent with list_tags().len()
        db.delete_memo_by_id("SLUG_A").unwrap();
        db.delete_memo_by_id("SLUG_B").unwrap();
        let stats = db.get_stats().unwrap();
        let tags = db.list_tags().unwrap();
        assert_eq!(stats.total_tags, 0);
        assert_eq!(tags.len(), 0);
        assert_eq!(stats.total_memos, 1);
    }

    #[test]
    fn test_concurrent_connections_wait_for_busy_timeout() {
        let dir = tempfile::tempdir().unwrap();
        let db_path = dir.path().join("linery.db");

        let db_a = FlomoDb::open(&db_path).unwrap();
        let db_b = FlomoDb::open(&db_path).unwrap();

        // Hold an active write lock on connection A briefly in a background thread
        db_a.conn.execute_batch("BEGIN IMMEDIATE;").unwrap();
        db_a.set_setting("writer_a", "ok").unwrap();

        let holder = std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(150));
            db_a.conn.execute_batch("COMMIT;").unwrap();
        });

        // Connection B must wait via busy_timeout instead of immediately failing with SQLITE_BUSY
        db_b.set_setting("writer_b", "ok").unwrap();
        holder.join().unwrap();

        assert_eq!(db_b.get_setting("writer_a").unwrap().as_deref(), Some("ok"));
        assert_eq!(db_b.get_setting("writer_b").unwrap().as_deref(), Some("ok"));
    }

    #[test]
    fn test_corrupt_db_is_quarantined_and_recovered() {
        let dir = tempfile::tempdir().unwrap();
        let db_path = dir.path().join("linery.db");
        let wal_path = dir.path().join("linery.db-wal");
        let shm_path = dir.path().join("linery.db-shm");

        let garbage = b"NOT_A_VALID_SQLITE_DATABASE_HEADER_GARBAGE_BYTES_0123456789";
        std::fs::write(&db_path, garbage).unwrap();
        std::fs::write(&wal_path, b"corrupt-wal").unwrap();
        std::fs::write(&shm_path, b"corrupt-shm").unwrap();

        let (db, backup) = FlomoDb::open_with_recovery(&db_path).unwrap();
        let backup_path = backup.expect("should report quarantined backup path");
        assert!(backup_path.exists());
        assert!(backup_path
            .file_name()
            .unwrap()
            .to_string_lossy()
            .starts_with("linery.db.corrupt-"));
        assert_eq!(std::fs::read(&backup_path).unwrap(), garbage);
        // Sidecars must never retain corrupt bytes (either quarantined alongside backup or cleaned by SQLite)
        if wal_path.exists() {
            assert_ne!(std::fs::read(&wal_path).unwrap(), b"corrupt-wal");
        }
        if shm_path.exists() {
            assert_ne!(std::fs::read(&shm_path).unwrap(), b"corrupt-shm");
        }

        // Direct unit check of quarantine_corrupt_db sidecar renaming
        let dir2 = tempfile::tempdir().unwrap();
        let db2 = dir2.path().join("linery.db");
        let wal2 = dir2.path().join("linery.db-wal");
        let shm2 = dir2.path().join("linery.db-shm");
        std::fs::write(&db2, garbage).unwrap();
        std::fs::write(&wal2, b"corrupt-wal").unwrap();
        std::fs::write(&shm2, b"corrupt-shm").unwrap();
        let b2 = quarantine_corrupt_db(&db2).unwrap();
        let b2_name = b2.file_name().unwrap().to_string_lossy().to_string();
        assert_eq!(
            std::fs::read(dir2.path().join(format!("{}-wal", b2_name))).unwrap(),
            b"corrupt-wal"
        );
        assert_eq!(
            std::fs::read(dir2.path().join(format!("{}-shm", b2_name))).unwrap(),
            b"corrupt-shm"
        );

        // Fresh DB must be fully operational
        db.set_setting("pref.defaultMode", "source").unwrap();
        assert_eq!(
            db.get_setting("pref.defaultMode").unwrap().as_deref(),
            Some("source")
        );
    }

    #[test]
    fn test_schema_user_version_fast_path() {
        let dir = tempfile::tempdir().unwrap();
        let db_path = dir.path().join("linery.db");

        {
            let db = FlomoDb::open(&db_path).unwrap();
            let ver: i64 = db
                .conn
                .query_row("PRAGMA user_version;", [], |r| r.get(0))
                .unwrap();
            assert_eq!(ver, SCHEMA_VERSION);
            db.set_setting("k", "v").unwrap();
        }

        // Re-opening hits user_version fast-path and keeps foreign_keys enabled & data intact
        let (db2, backup) = FlomoDb::open_with_recovery(&db_path).unwrap();
        assert!(backup.is_none());
        let ver: i64 = db2
            .conn
            .query_row("PRAGMA user_version;", [], |r| r.get(0))
            .unwrap();
        assert_eq!(ver, SCHEMA_VERSION);
        let fk: i64 = db2
            .conn
            .query_row("PRAGMA foreign_keys;", [], |r| r.get(0))
            .unwrap();
        assert_eq!(fk, 1);
        assert_eq!(db2.get_setting("k").unwrap().as_deref(), Some("v"));
    }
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
        .unwrap_or_else(|| "linery.db".to_string());
    let ts = chrono::Utc::now().format("%Y%m%d%H%M%S").to_string();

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
