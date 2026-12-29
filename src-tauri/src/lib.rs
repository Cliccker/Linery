mod asr;
mod error;
mod flomo;
mod history;
mod pandoc;
mod recovery;
mod updater;
mod workspace;

use std::collections::BTreeMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use notify::{Event, RecommendedWatcher, RecursiveMode, Watcher};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_opener::OpenerExt;

use crate::asr::assets::{delete_asr_assets, download_asr_assets, get_asr_status};
use crate::asr::transcribe::run_transcription;
use crate::asr::{AsrStatus, AsrTranscribeRequest, AsrTranscribeResult};
use crate::error::{AppError, AppResult};
use crate::flomo::db::{FlomoDb, FlomoMemo, FlomoStats, FlomoTagCount};
use crate::flomo::importer::{import_flomo_file, ImportSummary};
use crate::flomo::mcp_client::{
    load_refresh_token_secure, load_token_secure, refresh_oauth_token, run_oauth_pkce_flow,
    save_refresh_token_secure, save_token_secure, McpConnectionTestResult, OAuthTokenBundle,
    DEFAULT_FLOMO_MCP_URL,
};
use crate::flomo::sync::{
    create_flomo_memo, reconcile_deleted_memos, sync_flomo_incremental, test_mcp_connection,
    update_flomo_memo, FlomoReconcileSummary, FlomoSyncSummary, FlomoUpdateResult,
};
use crate::history::{
    DocumentVersionDetail, DocumentVersionMeta, HistoryClearDataResult, HistoryDb,
    HistoryLocalDataInfo, RecordVersionOutcome, RecordVersionRequest, HISTORY_DB_FILENAME,
};
use crate::pandoc::{detect_pandoc_env, export_with_pandoc, PandocEnvInfo, PandocExportRequest, PandocExportResult};
use crate::recovery::{
    load_recovery_snapshot, RecoveryCoordinator, RecoverySnapshot,
};
use crate::updater::{
    check_for_update, get_updater_env, install_pending_update, UpdateCheckResult, UpdaterEnvInfo,
    UpdaterState,
};
use crate::workspace::{
    create_file, create_folder, delete_entry, open_workspace, read_document, rename_entry,
    resolve_local_assets, should_emit_watch_event, stat_document_modified_ms,
    write_document_checked, DocumentPayload, ResolvedLocalAsset, SaveResult, WatchDebouncer,
    WorkspaceSnapshot,
};

const DB_FILENAME: &str = "linery.db";
const LEGACY_DB_FILENAME: &str = "fullhouse.db";
const SECRET_SETTING_KEYS: &[&str] = &[
    "flomo_mcp_token_fallback",
    "flomo_oauth_refresh_token_fallback",
];

fn is_internal_secret_setting_key(key: &str) -> bool {
    let trimmed = key.trim();
    SECRET_SETTING_KEYS.contains(&trimmed) || trimmed.ends_with("_token_fallback")
}

fn get_public_settings(db: &FlomoDb) -> AppResult<BTreeMap<String, String>> {
    let mut all = db.get_all_settings()?;
    all.retain(|k, _| !is_internal_secret_setting_key(k));
    Ok(all)
}

fn set_public_setting(db: &FlomoDb, key: &str, value: &str) -> AppResult<()> {
    if is_internal_secret_setting_key(key) {
        return Err(AppError::InvalidInput(
            "该系统安全配置不支持直接修改".to_string(),
        ));
    }
    db.set_setting(key, value)
}

fn db_lock_error() -> AppError {
    AppError::Internal("本地数据库访问异常，请重试".to_string())
}

struct AppState {
    db: Mutex<FlomoDb>,
    app_data: PathBuf,
    is_portable: bool,
    db_path: PathBuf,
    db_recovered: bool,
    assets_dir: PathBuf,
    asr_dir: PathBuf,
    history_dir: PathBuf,
    history_db: Mutex<Option<HistoryDb>>,
    asr_download_cancel: Arc<AtomicBool>,
    asr_transcribe_cancel: Arc<AtomicBool>,
    updater: Arc<UpdaterState>,
    watcher: Mutex<Option<(PathBuf, RecommendedWatcher)>>,
    recovery: Mutex<RecoveryCoordinator>,
}

fn migrate_legacy_db_if_needed(app_data: &std::path::Path) {
    let target = app_data.join(DB_FILENAME);
    let legacy = app_data.join(LEGACY_DB_FILENAME);
    if !target.exists() && legacy.exists() {
        let _ = std::fs::rename(&legacy, &target);
        for suffix in ["-wal", "-shm"] {
            let legacy_side = app_data.join(format!("{}{}", LEGACY_DB_FILENAME, suffix));
            let target_side = app_data.join(format!("{}{}", DB_FILENAME, suffix));
            if legacy_side.exists() && !target_side.exists() {
                let _ = std::fs::rename(&legacy_side, &target_side);
            }
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct BootstrapPayload {
    settings: BTreeMap<String, String>,
    updater_env: UpdaterEnvInfo,
    db_recovered: bool,
    recovery_snapshot: Option<RecoverySnapshot>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct FlomoMcpConfig {
    endpoint: String,
    has_token: bool,
    fallback_days: i64,
}

#[tauri::command]
async fn cmd_bootstrap(
    app: AppHandle,
    state: State<'_, AppState>,
) -> AppResult<BootstrapPayload> {
    let settings = {
        let db = state.db.lock().map_err(|_| db_lock_error())?;
        get_public_settings(&db)?
    };
    let ver = app.package_info().version.to_string();
    let updater_env = get_updater_env(&ver, state.is_portable);
    let recovery_snapshot = load_recovery_snapshot(&state.app_data);
    Ok(BootstrapPayload {
        settings,
        updater_env,
        db_recovered: state.db_recovered,
        recovery_snapshot,
    })
}

#[tauri::command]
fn cmd_save_recovery_snapshot(
    state: State<'_, AppState>,
    snapshot: RecoverySnapshot,
    seq: Option<u64>,
) -> AppResult<()> {
    let mut coordinator = state
        .recovery
        .lock()
        .map_err(|_| AppError::Internal("恢复快照状态访问异常，请重试".to_string()))?;
    coordinator.save(&state.app_data, &snapshot, seq)?;
    Ok(())
}

#[tauri::command]
fn cmd_clear_recovery_snapshot(state: State<'_, AppState>, seq: Option<u64>) -> AppResult<()> {
    let mut coordinator = state
        .recovery
        .lock()
        .map_err(|_| AppError::Internal("恢复快照状态访问异常，请重试".to_string()))?;
    coordinator.clear(&state.app_data, seq)?;
    Ok(())
}

#[tauri::command]
async fn cmd_open_workspace(
    app: AppHandle,
    state: State<'_, AppState>,
    path: String,
) -> AppResult<WorkspaceSnapshot> {
    let snapshot = tokio::task::spawn_blocking(move || open_workspace(&path))
        .await
        .map_err(|e| AppError::Internal(e.to_string()))??;

    if let Ok(db) = state.db.lock() {
        let _ = db.set_setting("last_workspace", &snapshot.root_path);
    }

    // Only create/replace filesystem watcher when the workspace root actually changes
    let root_for_watch = PathBuf::from(&snapshot.root_path);
    let already_watching = state
        .watcher
        .lock()
        .ok()
        .and_then(|guard| guard.as_ref().map(|(p, _)| p == &root_for_watch))
        .unwrap_or(false);

    if !already_watching {
        let app_clone = app.clone();
        let filter_root = root_for_watch.clone();
        let debouncer = WatchDebouncer::new(Duration::from_millis(250));
        if let Ok(mut watcher) =
            notify::recommended_watcher(move |res: Result<Event, notify::Error>| {
                if let Ok(ev) = res {
                    if should_emit_watch_event(&filter_root, &ev) {
                        let emit_app = app_clone.clone();
                        debouncer.trigger(move || {
                            let _ = emit_app.emit("workspace:changed", ());
                        });
                    }
                }
            })
        {
            if watcher
                .watch(&root_for_watch, RecursiveMode::Recursive)
                .is_ok()
            {
                if let Ok(mut guard) = state.watcher.lock() {
                    *guard = Some((root_for_watch, watcher));
                }
            }
        }
    }

    Ok(snapshot)
}

#[tauri::command]
async fn cmd_refresh_workspace(path: String) -> AppResult<WorkspaceSnapshot> {
    tokio::task::spawn_blocking(move || open_workspace(&path))
        .await
        .map_err(|e| AppError::Internal(e.to_string()))?
}

#[tauri::command]
fn cmd_read_document(path: String) -> AppResult<DocumentPayload> {
    read_document(&path)
}

#[tauri::command]
fn cmd_stat_document(path: String) -> Option<u64> {
    stat_document_modified_ms(&path)
}

#[tauri::command]
fn cmd_write_document(
    path: String,
    content: String,
    expected_modified_ms: Option<u64>,
    force: Option<bool>,
) -> AppResult<SaveResult> {
    write_document_checked(&path, &content, expected_modified_ms, force.unwrap_or(false))
}

#[tauri::command]
fn cmd_create_file(parent_dir: String, name: String) -> AppResult<DocumentPayload> {
    create_file(&parent_dir, &name)
}

#[tauri::command]
fn cmd_create_folder(parent_dir: String, name: String) -> AppResult<String> {
    create_folder(&parent_dir, &name)
}

fn history_db_path(history_dir: &std::path::Path) -> PathBuf {
    history_dir.join(HISTORY_DB_FILENAME)
}

fn ensure_history_db_open<'a>(
    guard: &'a mut Option<HistoryDb>,
    history_dir: &std::path::Path,
    create_if_missing: bool,
) -> AppResult<Option<&'a mut HistoryDb>> {
    let db_path = history_db_path(history_dir);
    if guard.is_none() {
        if !create_if_missing && !db_path.is_file() {
            return Ok(None);
        }
        let opened = HistoryDb::open_with_recovery(&db_path)?;
        *guard = Some(opened);
    }
    Ok(guard.as_mut())
}

fn history_lock_error() -> AppError {
    AppError::Internal("版本历史数据库访问异常，请重试".to_string())
}

#[tauri::command]
fn cmd_rename_entry(
    state: State<'_, AppState>,
    old_path: String,
    new_name: String,
) -> AppResult<String> {
    let new_path = rename_entry(&old_path, &new_name)?;
    if history_db_path(&state.history_dir).is_file() {
        if let Ok(mut guard) = state.history_db.lock() {
            if let Ok(Some(db)) = ensure_history_db_open(&mut guard, &state.history_dir, false) {
                let _ = db.rebase_paths(&old_path, &new_path);
            }
        }
    }
    Ok(new_path)
}

#[tauri::command]
fn cmd_delete_entry(path: String) -> AppResult<()> {
    delete_entry(&path)
}

#[tauri::command]
fn cmd_resolve_local_images(
    base_file_path: Option<String>,
    sources: Vec<String>,
) -> Vec<ResolvedLocalAsset> {
    resolve_local_assets(base_file_path.as_deref(), &sources)
}

#[tauri::command]
fn cmd_get_settings(state: State<'_, AppState>) -> AppResult<BTreeMap<String, String>> {
    let db = state
        .db
        .lock()
        .map_err(|_| db_lock_error())?;
    get_public_settings(&db)
}

#[tauri::command]
fn cmd_set_setting(state: State<'_, AppState>, key: String, value: String) -> AppResult<()> {
    let db = state
        .db
        .lock()
        .map_err(|_| db_lock_error())?;
    set_public_setting(&db, &key, &value)
}

#[tauri::command]
async fn cmd_detect_pandoc(custom_path: Option<String>) -> AppResult<PandocEnvInfo> {
    tokio::task::spawn_blocking(move || detect_pandoc_env(custom_path.as_deref()))
        .await
        .map_err(|e| AppError::Internal(e.to_string()))
}

#[tauri::command]
async fn cmd_export_pandoc(req: PandocExportRequest) -> AppResult<PandocExportResult> {
    tokio::task::spawn_blocking(move || export_with_pandoc(&req))
        .await
        .map_err(|e| AppError::Internal(e.to_string()))?
}

#[tauri::command]
fn cmd_flomo_import_file(
    state: State<'_, AppState>,
    file_path: String,
) -> AppResult<ImportSummary> {
    std::fs::create_dir_all(&state.assets_dir)?;
    let mut db = state
        .db
        .lock()
        .map_err(|_| db_lock_error())?;
    import_flomo_file(&mut db, &PathBuf::from(file_path), &state.assets_dir)
}

#[tauri::command]
fn cmd_flomo_query_memos(
    state: State<'_, AppState>,
    query: Option<String>,
    tag: Option<String>,
    limit: Option<usize>,
    offset: Option<usize>,
) -> AppResult<Vec<FlomoMemo>> {
    let db = state
        .db
        .lock()
        .map_err(|_| db_lock_error())?;
    db.query_memos(
        query.as_deref(),
        tag.as_deref(),
        limit.unwrap_or(60),
        offset.unwrap_or(0),
    )
}

#[tauri::command]
fn cmd_flomo_list_tags(state: State<'_, AppState>) -> AppResult<Vec<FlomoTagCount>> {
    let db = state
        .db
        .lock()
        .map_err(|_| db_lock_error())?;
    db.list_tags()
}

#[tauri::command]
fn cmd_flomo_get_stats(state: State<'_, AppState>) -> AppResult<FlomoStats> {
    let db = state
        .db
        .lock()
        .map_err(|_| db_lock_error())?;
    db.get_stats()
}

fn load_effective_token(db: &FlomoDb) -> Option<String> {
    load_token_secure().or_else(|| {
        db.get_setting("flomo_mcp_token_fallback")
            .ok()
            .flatten()
            .filter(|s| !s.trim().is_empty())
    })
}

fn save_effective_token(db: &FlomoDb, token: &str) -> AppResult<()> {
    let trimmed = token.trim();
    if trimmed.is_empty() {
        let _ = save_token_secure("");
        db.set_setting("flomo_mcp_token_fallback", "")?;
        return Ok(());
    }
    if save_token_secure(trimmed).is_err() {
        db.set_setting("flomo_mcp_token_fallback", trimmed)?;
    } else {
        // Clear fallback only after verified native keyring persistence
        let _ = db.set_setting("flomo_mcp_token_fallback", "");
    }
    Ok(())
}

fn load_effective_refresh_token(db: &FlomoDb) -> Option<String> {
    load_refresh_token_secure().or_else(|| {
        db.get_setting("flomo_oauth_refresh_token_fallback")
            .ok()
            .flatten()
            .filter(|s| !s.trim().is_empty())
    })
}

fn save_effective_refresh_token(db: &FlomoDb, token: &str) -> AppResult<()> {
    let trimmed = token.trim();
    if trimmed.is_empty() {
        let _ = save_refresh_token_secure("");
        db.set_setting("flomo_oauth_refresh_token_fallback", "")?;
        return Ok(());
    }
    if save_refresh_token_secure(trimmed).is_err() {
        db.set_setting("flomo_oauth_refresh_token_fallback", trimmed)?;
    } else {
        let _ = db.set_setting("flomo_oauth_refresh_token_fallback", "");
    }
    Ok(())
}

fn save_oauth_bundle(db: &FlomoDb, bundle: &OAuthTokenBundle) -> AppResult<()> {
    save_effective_token(db, &bundle.access_token)?;
    if let Some(rt) = &bundle.refresh_token {
        save_effective_refresh_token(db, rt)?;
    }
    db.set_setting("flomo_oauth_token_endpoint", &bundle.token_endpoint)?;
    db.set_setting("flomo_oauth_client_id", &bundle.client_id)?;
    if let Some(exp) = bundle.expires_at_unix {
        db.set_setting("flomo_oauth_expires_at", &exp.to_string())?;
    } else {
        db.set_setting("flomo_oauth_expires_at", "")?;
    }
    Ok(())
}

fn clear_oauth_metadata(db: &FlomoDb) -> AppResult<()> {
    save_effective_refresh_token(db, "")?;
    db.set_setting("flomo_oauth_token_endpoint", "")?;
    db.set_setting("flomo_oauth_client_id", "")?;
    db.set_setting("flomo_oauth_expires_at", "")?;
    Ok(())
}

/// Return a valid bearer token, automatically refreshing via OAuth refresh_token if expired.
async fn resolve_valid_token(state: &State<'_, AppState>) -> AppResult<Option<String>> {
    let (current_token, refresh_info) = {
        let db = state
            .db
            .lock()
            .map_err(|_| db_lock_error())?;
        let tok = load_effective_token(&db);
        let expires_at = db
            .get_setting("flomo_oauth_expires_at")
            .ok()
            .flatten()
            .and_then(|s| s.parse::<i64>().ok());
        let needs_refresh = expires_at
            .map(|exp| chrono::Utc::now().timestamp() >= exp - 60)
            .unwrap_or(false);
        let info = if needs_refresh {
            let te = db
                .get_setting("flomo_oauth_token_endpoint")
                .ok()
                .flatten()
                .filter(|s| !s.is_empty());
            let cid = db
                .get_setting("flomo_oauth_client_id")
                .ok()
                .flatten()
                .filter(|s| !s.is_empty());
            let rt = load_effective_refresh_token(&db);
            match (te, cid, rt) {
                (Some(t), Some(c), Some(r)) => Some((t, c, r)),
                _ => None,
            }
        } else {
            None
        };
        (tok, info)
    };

    if let Some((token_endpoint, client_id, refresh_token)) = refresh_info {
        if let Ok(bundle) = refresh_oauth_token(&token_endpoint, &client_id, &refresh_token).await {
            let db = state
                .db
                .lock()
                .map_err(|_| db_lock_error())?;
            save_oauth_bundle(&db, &bundle)?;
            return Ok(Some(bundle.access_token));
        }
    }

    Ok(current_token)
}

#[tauri::command]
async fn cmd_flomo_get_mcp_config(state: State<'_, AppState>) -> AppResult<FlomoMcpConfig> {
    let (endpoint, fallback_days, has_fallback_token) = {
        let db = state
            .db
            .lock()
            .map_err(|_| db_lock_error())?;
        let endpoint = db
            .get_setting("flomo_mcp_endpoint")?
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| DEFAULT_FLOMO_MCP_URL.to_string());
        let fallback_days = db
            .get_setting("flomo_mcp_fallback_days")?
            .and_then(|s| s.parse::<i64>().ok())
            .unwrap_or(30);
        let has_fallback_token = db
            .get_setting("flomo_mcp_token_fallback")
            .ok()
            .flatten()
            .filter(|s| !s.trim().is_empty())
            .is_some();
        (endpoint, fallback_days, has_fallback_token)
    };

    let has_token = if has_fallback_token {
        true
    } else {
        tokio::task::spawn_blocking(|| load_token_secure().is_some())
            .await
            .map_err(|e| AppError::Internal(e.to_string()))?
    };

    Ok(FlomoMcpConfig {
        endpoint,
        has_token,
        fallback_days,
    })
}

#[tauri::command]
fn cmd_flomo_save_mcp_config(
    state: State<'_, AppState>,
    endpoint: String,
    token: Option<String>,
    fallback_days: Option<i64>,
) -> AppResult<FlomoMcpConfig> {
    let db = state
        .db
        .lock()
        .map_err(|_| db_lock_error())?;
    let clean_ep = if endpoint.trim().is_empty() {
        DEFAULT_FLOMO_MCP_URL.to_string()
    } else {
        endpoint.trim().to_string()
    };
    db.set_setting("flomo_mcp_endpoint", &clean_ep)?;
    if let Some(days) = fallback_days {
        db.set_setting("flomo_mcp_fallback_days", &days.clamp(1, 3650).to_string())?;
    }
    if let Some(tok) = token {
        save_effective_token(&db, &tok)?;
        // Manual token overrides previous OAuth refresh metadata
        let _ = clear_oauth_metadata(&db);
    }
    let has_token = load_effective_token(&db).is_some();
    let days = db
        .get_setting("flomo_mcp_fallback_days")?
        .and_then(|s| s.parse::<i64>().ok())
        .unwrap_or(30);
    Ok(FlomoMcpConfig {
        endpoint: clean_ep,
        has_token,
        fallback_days: days,
    })
}

#[tauri::command]
async fn cmd_flomo_test_mcp(
    state: State<'_, AppState>,
    endpoint: Option<String>,
    token: Option<String>,
) -> AppResult<McpConnectionTestResult> {
    let ep = {
        let db = state
            .db
            .lock()
            .map_err(|_| db_lock_error())?;
        endpoint
            .filter(|s| !s.trim().is_empty())
            .or_else(|| db.get_setting("flomo_mcp_endpoint").ok().flatten())
            .unwrap_or_else(|| DEFAULT_FLOMO_MCP_URL.to_string())
    };
    let effective_token = match token.filter(|s| !s.trim().is_empty()) {
        Some(t) => Some(t),
        None => resolve_valid_token(&state).await?,
    };
    test_mcp_connection(&ep, effective_token).await
}

#[tauri::command]
async fn cmd_flomo_oauth_login(
    app: AppHandle,
    state: State<'_, AppState>,
    endpoint: Option<String>,
) -> AppResult<FlomoMcpConfig> {
    let ep = {
        let db = state
            .db
            .lock()
            .map_err(|_| db_lock_error())?;
        endpoint
            .filter(|s| !s.trim().is_empty())
            .or_else(|| db.get_setting("flomo_mcp_endpoint").ok().flatten())
            .unwrap_or_else(|| DEFAULT_FLOMO_MCP_URL.to_string())
    };

    let app_opener = app.clone();
    let bundle = run_oauth_pkce_flow(&ep, move |auth_url| {
        app_opener
            .opener()
            .open_url(auth_url, None::<&str>)
            .map_err(|_| {
                AppError::McpAuth(
                    "无法打开浏览器完成登录授权，请检查系统默认浏览器设置后重试".to_string(),
                )
            })
    })
    .await?;

    let db = state
        .db
        .lock()
        .map_err(|_| db_lock_error())?;
    db.set_setting("flomo_mcp_endpoint", &ep)?;
    save_oauth_bundle(&db, &bundle)?;
    let has_token = load_effective_token(&db).is_some();
    let fallback_days = db
        .get_setting("flomo_mcp_fallback_days")?
        .and_then(|s| s.parse::<i64>().ok())
        .unwrap_or(30);
    Ok(FlomoMcpConfig {
        endpoint: ep,
        has_token,
        fallback_days,
    })
}

#[tauri::command]
async fn cmd_flomo_sync_incremental(
    state: State<'_, AppState>,
) -> AppResult<FlomoSyncSummary> {
    let (ep, days) = {
        let db = state
            .db
            .lock()
            .map_err(|_| db_lock_error())?;
        let ep = db
            .get_setting("flomo_mcp_endpoint")?
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| DEFAULT_FLOMO_MCP_URL.to_string());
        let days = db
            .get_setting("flomo_mcp_fallback_days")?
            .and_then(|s| s.parse::<i64>().ok())
            .unwrap_or(30);
        (ep, days)
    };

    let tok = resolve_valid_token(&state).await?;

    // Perform network + DB sync; open a short-lived DB handle on the same SQLite WAL file
    let mut local_db = FlomoDb::open(&state.db_path)?;
    sync_flomo_incremental(&mut local_db, &ep, tok, days).await
}

#[tauri::command]
fn cmd_flomo_delete_local_memo(state: State<'_, AppState>, id: String) -> AppResult<bool> {
    let mut db = state
        .db
        .lock()
        .map_err(|_| db_lock_error())?;
    db.delete_memo_by_id(&id)
}

#[tauri::command]
async fn cmd_flomo_reconcile_deleted(
    state: State<'_, AppState>,
) -> AppResult<FlomoReconcileSummary> {
    let ep = {
        let db = state
            .db
            .lock()
            .map_err(|_| db_lock_error())?;
        db.get_setting("flomo_mcp_endpoint")?
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| DEFAULT_FLOMO_MCP_URL.to_string())
    };
    let tok = resolve_valid_token(&state).await?;
    let mut local_db = FlomoDb::open(&state.db_path)?;
    reconcile_deleted_memos(&mut local_db, &ep, tok).await
}

#[tauri::command]
async fn cmd_flomo_create_memo(
    state: State<'_, AppState>,
    content: String,
) -> AppResult<FlomoMemo> {
    let ep = {
        let db = state
            .db
            .lock()
            .map_err(|_| db_lock_error())?;
        db.get_setting("flomo_mcp_endpoint")?
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| DEFAULT_FLOMO_MCP_URL.to_string())
    };
    let tok = resolve_valid_token(&state).await?;
    let mut local_db = FlomoDb::open(&state.db_path)?;
    create_flomo_memo(&mut local_db, &ep, tok, &content).await
}

#[tauri::command]
async fn cmd_flomo_update_memo(
    state: State<'_, AppState>,
    id: String,
    content: String,
    sync_to_cloud: Option<bool>,
) -> AppResult<FlomoUpdateResult> {
    let ep = {
        let db = state
            .db
            .lock()
            .map_err(|_| db_lock_error())?;
        db.get_setting("flomo_mcp_endpoint")?
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| DEFAULT_FLOMO_MCP_URL.to_string())
    };
    let tok = resolve_valid_token(&state).await?;
    let mut local_db = FlomoDb::open(&state.db_path)?;
    update_flomo_memo(
        &mut local_db,
        &ep,
        tok,
        &id,
        &content,
        sync_to_cloud.unwrap_or(true),
    )
    .await
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct FlomoLocalDataInfo {
    memo_count: usize,
    attachment_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct FlomoClearDataResult {
    removed_memos: usize,
    reclaimed_bytes: u64,
}

fn dir_size_recursive(path: &std::path::Path) -> u64 {
    let Ok(entries) = std::fs::read_dir(path) else {
        return 0;
    };
    let mut total = 0u64;
    for entry in entries.flatten() {
        let p = entry.path();
        if p.is_dir() {
            total = total.saturating_add(dir_size_recursive(&p));
        } else if let Ok(meta) = entry.metadata() {
            total = total.saturating_add(meta.len());
        }
    }
    total
}

fn migrate_legacy_plugin_dir(legacy: &std::path::Path, target: &std::path::Path) {
    if legacy.is_dir() && !target.exists() {
        if let Some(parent) = target.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        let _ = std::fs::rename(legacy, target);
    }
}

#[tauri::command]
async fn cmd_flomo_get_local_data_info(state: State<'_, AppState>) -> AppResult<FlomoLocalDataInfo> {
    let memo_count = {
        let db = state.db.lock().map_err(|_| db_lock_error())?;
        db.get_stats()?.total_memos
    };
    let assets_dir = state.assets_dir.clone();
    let attachment_bytes = tokio::task::spawn_blocking(move || dir_size_recursive(&assets_dir))
        .await
        .map_err(|e| AppError::Internal(e.to_string()))?;
    Ok(FlomoLocalDataInfo {
        memo_count,
        attachment_bytes,
    })
}

#[tauri::command]
fn cmd_flomo_clear_local_data(state: State<'_, AppState>) -> AppResult<FlomoClearDataResult> {
    let mut db = state.db.lock().map_err(|_| db_lock_error())?;
    let removed_memos = db.clear_all_flomo_data()?;
    let reclaimed_bytes = dir_size_recursive(&state.assets_dir);
    if state.assets_dir.exists() {
        let _ = std::fs::remove_dir_all(&state.assets_dir);
    }
    Ok(FlomoClearDataResult {
        removed_memos,
        reclaimed_bytes,
    })
}

#[tauri::command]
async fn cmd_asr_get_status(
    state: State<'_, AppState>,
    custom_engine_path: Option<String>,
    custom_ffmpeg_path: Option<String>,
) -> AppResult<AsrStatus> {
    let asr_dir = state.asr_dir.clone();
    tokio::task::spawn_blocking(move || {
        get_asr_status(
            &asr_dir,
            custom_engine_path.as_deref(),
            custom_ffmpeg_path.as_deref(),
        )
    })
    .await
    .map_err(|e| AppError::Internal(e.to_string()))
}

#[tauri::command]
async fn cmd_asr_download_assets(
    app: AppHandle,
    state: State<'_, AppState>,
    custom_engine_path: Option<String>,
    custom_mirror_prefix: Option<String>,
) -> AppResult<AsrStatus> {
    let asr_dir = state.asr_dir.clone();
    let cancel_flag = state.asr_download_cancel.clone();
    let app_clone = app.clone();
    download_asr_assets(
        &asr_dir,
        custom_engine_path.as_deref(),
        custom_mirror_prefix.as_deref(),
        cancel_flag,
        move |progress| {
            let _ = app_clone.emit("asr:download-progress", progress);
        },
    )
    .await
}

#[tauri::command]
fn cmd_asr_cancel_download(state: State<'_, AppState>) {
    state.asr_download_cancel.store(true, Ordering::Relaxed);
}

#[tauri::command]
fn cmd_asr_delete_assets(state: State<'_, AppState>) -> AppResult<u64> {
    delete_asr_assets(&state.asr_dir)
}

#[tauri::command]
async fn cmd_asr_transcribe_file(
    app: AppHandle,
    state: State<'_, AppState>,
    req: AsrTranscribeRequest,
) -> AppResult<AsrTranscribeResult> {
    let asr_dir = state.asr_dir.clone();
    let cancel_flag = state.asr_transcribe_cancel.clone();
    let app_clone = app.clone();
    tokio::task::spawn_blocking(move || {
        run_transcription(&asr_dir, &req, cancel_flag, move |progress| {
            let _ = app_clone.emit("asr:transcribe-progress", progress);
        })
    })
    .await
    .map_err(|e| AppError::Asr(format!("转写任务未能正常完成：{}", e)))?
}

#[tauri::command]
fn cmd_asr_cancel_transcribe(state: State<'_, AppState>) {
    state.asr_transcribe_cancel.store(true, Ordering::Relaxed);
}

#[tauri::command]
fn cmd_updater_get_env(app: AppHandle, state: State<'_, AppState>) -> UpdaterEnvInfo {
    let ver = app.package_info().version.to_string();
    get_updater_env(&ver, state.is_portable)
}

#[tauri::command]
async fn cmd_updater_check(
    app: AppHandle,
    state: State<'_, AppState>,
) -> AppResult<UpdateCheckResult> {
    check_for_update(&app, &state.updater, state.is_portable).await
}

#[tauri::command]
async fn cmd_updater_install(app: AppHandle, state: State<'_, AppState>) -> AppResult<()> {
    install_pending_update(&app, &state.updater, &state.app_data, state.is_portable).await
}

#[tauri::command]
fn cmd_updater_cancel(state: State<'_, AppState>) {
    state.updater.cancel();
}

#[tauri::command]
fn cmd_history_record_version(
    state: State<'_, AppState>,
    req: RecordVersionRequest,
) -> AppResult<RecordVersionOutcome> {
    let mut guard = state.history_db.lock().map_err(|_| history_lock_error())?;
    let db = ensure_history_db_open(&mut guard, &state.history_dir, true)?
        .ok_or_else(history_lock_error)?;
    db.record_version(&req)
}

#[tauri::command]
fn cmd_history_list_versions(
    state: State<'_, AppState>,
    file_path: String,
    limit: Option<usize>,
) -> AppResult<Vec<DocumentVersionMeta>> {
    let mut guard = state.history_db.lock().map_err(|_| history_lock_error())?;
    let Some(db) = ensure_history_db_open(&mut guard, &state.history_dir, false)? else {
        return Ok(Vec::new());
    };
    db.list_versions(&file_path, limit.unwrap_or(100))
}

#[tauri::command]
fn cmd_history_get_version(
    state: State<'_, AppState>,
    id: String,
) -> AppResult<DocumentVersionDetail> {
    let mut guard = state.history_db.lock().map_err(|_| history_lock_error())?;
    let db = ensure_history_db_open(&mut guard, &state.history_dir, false)?
        .ok_or_else(|| AppError::InvalidInput("所选历史版本不存在或已被删除".to_string()))?;
    db.get_version_detail(&id)
}

#[tauri::command]
fn cmd_history_update_label(
    state: State<'_, AppState>,
    id: String,
    label: Option<String>,
) -> AppResult<DocumentVersionMeta> {
    let mut guard = state.history_db.lock().map_err(|_| history_lock_error())?;
    let db = ensure_history_db_open(&mut guard, &state.history_dir, false)?
        .ok_or_else(|| AppError::InvalidInput("所选历史版本不存在或已被删除".to_string()))?;
    db.update_version_label(&id, label.as_deref())
}

#[tauri::command]
fn cmd_history_delete_version(state: State<'_, AppState>, id: String) -> AppResult<bool> {
    let mut guard = state.history_db.lock().map_err(|_| history_lock_error())?;
    let Some(db) = ensure_history_db_open(&mut guard, &state.history_dir, false)? else {
        return Ok(false);
    };
    db.delete_version(&id)
}

#[tauri::command]
async fn cmd_history_get_local_data_info(
    state: State<'_, AppState>,
) -> AppResult<HistoryLocalDataInfo> {
    if !history_db_path(&state.history_dir).is_file() {
        return Ok(HistoryLocalDataInfo {
            document_count: 0,
            version_count: 0,
            total_bytes: 0,
        });
    }
    let (document_count, version_count) = {
        let mut guard = state.history_db.lock().map_err(|_| history_lock_error())?;
        match ensure_history_db_open(&mut guard, &state.history_dir, false)? {
            Some(db) => db.count_stats()?,
            None => (0, 0),
        }
    };
    let history_dir = state.history_dir.clone();
    let total_bytes = tokio::task::spawn_blocking(move || dir_size_recursive(&history_dir))
        .await
        .map_err(|e| AppError::Internal(e.to_string()))?;
    Ok(HistoryLocalDataInfo {
        document_count,
        version_count,
        total_bytes,
    })
}

#[tauri::command]
fn cmd_history_clear_local_data(state: State<'_, AppState>) -> AppResult<HistoryClearDataResult> {
    let mut guard = state.history_db.lock().map_err(|_| history_lock_error())?;
    let removed_versions = if let Some(db) =
        ensure_history_db_open(&mut guard, &state.history_dir, false)?
    {
        db.count_stats()?.1
    } else {
        0
    };
    // Release SQLite file handles before removing the directory (required on Windows)
    *guard = None;
    drop(guard);

    let reclaimed_bytes = dir_size_recursive(&state.history_dir);
    if state.history_dir.exists() {
        std::fs::remove_dir_all(&state.history_dir)?;
    }
    Ok(HistoryClearDataResult {
        removed_versions,
        reclaimed_bytes,
    })
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tracing_subscriber::fmt()
        .with_env_filter("linery_lib=info,warn")
        .init();

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|app| {
            // Portable mode: if a `data/` directory exists alongside the executable, store DB & assets there
            let portable_dir = std::env::current_exe()
                .ok()
                .and_then(|p| p.parent().map(|d| d.join("data")))
                .filter(|d| d.is_dir());
            let is_portable = portable_dir.is_some();
            let app_data = match portable_dir {
                Some(dir) => dir,
                None => app
                    .path()
                    .app_data_dir()
                    .expect("failed to resolve app_data_dir"),
            };
            std::fs::create_dir_all(&app_data)?;
            migrate_legacy_db_if_needed(&app_data);
            let db_path = app_data.join(DB_FILENAME);

            // Unified plugin local data root: <app_data>/plugins/<plugin-id>/
            // Defer creating plugin subdirectories until the plugin is actually used.
            let plugins_root = app_data.join("plugins");
            let assets_dir = plugins_root.join("flomo").join("assets");
            migrate_legacy_plugin_dir(&app_data.join("flomo_assets"), &assets_dir);

            let asr_dir = plugins_root.join("transcribe");
            migrate_legacy_plugin_dir(&app_data.join("asr"), &asr_dir);

            let history_dir = plugins_root.join("history");

            let (db, recovered_backup) = FlomoDb::open_with_recovery(&db_path)
                .map_err(|e| std::io::Error::new(std::io::ErrorKind::Other, e.to_string()))?;
            let db_recovered = recovered_backup.is_some();
            if let Some(backup_path) = recovered_backup {
                tracing::warn!(
                    "Recovered corrupted local database; backup saved to {:?}",
                    backup_path
                );
            }

            app.manage(AppState {
                db: Mutex::new(db),
                app_data,
                is_portable,
                db_path,
                db_recovered,
                assets_dir,
                asr_dir,
                history_dir,
                history_db: Mutex::new(None),
                asr_download_cancel: Arc::new(AtomicBool::new(false)),
                asr_transcribe_cancel: Arc::new(AtomicBool::new(false)),
                updater: Arc::new(UpdaterState::default()),
                watcher: Mutex::new(None),
                recovery: Mutex::new(RecoveryCoordinator::default()),
            });

            // Safety fallback: ensure main window cannot stay permanently hidden if frontend fails to reveal
            let fallback_handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(Duration::from_millis(1500)).await;
                if let Some(win) = fallback_handle.get_webview_window("main") {
                    if !win.is_visible().unwrap_or(true) {
                        let _ = win.show();
                    }
                }
            });

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            cmd_bootstrap,
            cmd_save_recovery_snapshot,
            cmd_clear_recovery_snapshot,
            cmd_open_workspace,
            cmd_refresh_workspace,
            cmd_read_document,
            cmd_stat_document,
            cmd_write_document,
            cmd_create_file,
            cmd_create_folder,
            cmd_rename_entry,
            cmd_delete_entry,
            cmd_resolve_local_images,
            cmd_get_settings,
            cmd_set_setting,
            cmd_detect_pandoc,
            cmd_export_pandoc,
            cmd_flomo_import_file,
            cmd_flomo_query_memos,
            cmd_flomo_list_tags,
            cmd_flomo_get_stats,
            cmd_flomo_get_mcp_config,
            cmd_flomo_save_mcp_config,
            cmd_flomo_test_mcp,
            cmd_flomo_oauth_login,
            cmd_flomo_sync_incremental,
            cmd_flomo_delete_local_memo,
            cmd_flomo_reconcile_deleted,
            cmd_flomo_create_memo,
            cmd_flomo_update_memo,
            cmd_flomo_get_local_data_info,
            cmd_flomo_clear_local_data,
            cmd_asr_get_status,
            cmd_asr_download_assets,
            cmd_asr_cancel_download,
            cmd_asr_delete_assets,
            cmd_asr_transcribe_file,
            cmd_asr_cancel_transcribe,
            cmd_updater_get_env,
            cmd_updater_check,
            cmd_updater_install,
            cmd_updater_cancel,
            cmd_history_record_version,
            cmd_history_list_versions,
            cmd_history_get_version,
            cmd_history_update_label,
            cmd_history_delete_version,
            cmd_history_get_local_data_info,
            cmd_history_clear_local_data,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Linery Tauri application");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn public_settings_filter_internal_secret_fallback_keys() {
        let db = FlomoDb::open_in_memory().unwrap();
        db.set_setting("theme", "paper").unwrap();
        db.set_setting("flomo_mcp_token_fallback", "secret-access-token")
            .unwrap();
        db.set_setting("flomo_oauth_refresh_token_fallback", "secret-refresh-token")
            .unwrap();

        let public = get_public_settings(&db).unwrap();
        assert_eq!(public.get("theme").map(String::as_str), Some("paper"));
        assert!(!public.contains_key("flomo_mcp_token_fallback"));
        assert!(!public.contains_key("flomo_oauth_refresh_token_fallback"));
    }

    #[test]
    fn public_settings_reject_writing_internal_secret_keys() {
        let db = FlomoDb::open_in_memory().unwrap();
        db.set_setting("flomo_mcp_token_fallback", "original-secret")
            .unwrap();

        let err1 = set_public_setting(&db, "flomo_mcp_token_fallback", "tampered").unwrap_err();
        assert!(matches!(err1, AppError::InvalidInput(_)));

        let err2 =
            set_public_setting(&db, "flomo_oauth_refresh_token_fallback", "tampered").unwrap_err();
        assert!(matches!(err2, AppError::InvalidInput(_)));

        let err3 =
            set_public_setting(&db, " flomo_mcp_token_fallback ", "tampered").unwrap_err();
        assert!(matches!(err3, AppError::InvalidInput(_)));

        assert_eq!(
            db.get_setting("flomo_mcp_token_fallback").unwrap().as_deref(),
            Some("original-secret")
        );

        set_public_setting(&db, "theme", "ink").unwrap();
        assert_eq!(db.get_setting("theme").unwrap().as_deref(), Some("ink"));
    }
}
