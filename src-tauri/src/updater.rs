use std::fs::{self, File};
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

use semver::Version;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Emitter};
use tauri_plugin_updater::UpdaterExt;
use tokio::sync::{Mutex as AsyncMutex, Notify};

use crate::error::{AppError, AppResult};

pub const GITHUB_RELEASES_URL: &str = "https://github.com/Cliccker/Linery/releases";
pub const OSS_PORTABLE_MANIFEST_URL: &str =
    "https://linery.oss-cn-beijing.aliyuncs.com/portable-latest.json";
pub const PORTABLE_MANIFEST_URL: &str =
    "https://github.com/Cliccker/Linery/releases/latest/download/portable-latest.json";
pub const PORTABLE_MANIFEST_URLS: &[&str] = &[OSS_PORTABLE_MANIFEST_URL, PORTABLE_MANIFEST_URL];
pub const GITHUB_LATEST_RELEASE_API: &str =
    "https://api.github.com/repos/Cliccker/Linery/releases/latest";

const USER_AGENT: &str = concat!("Linery/", env!("CARGO_PKG_VERSION"));

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdaterEnvInfo {
    pub current_version: String,
    pub is_portable: bool,
    pub platform: String,
    pub can_auto_update: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateCheckResult {
    pub available: bool,
    pub current_version: String,
    pub latest_version: String,
    pub published_at: Option<String>,
    pub notes: Option<String>,
    pub release_url: String,
    pub is_portable: bool,
    pub download_size: Option<u64>,
    pub can_auto_install: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateProgressEvent {
    pub stage: String,
    pub downloaded_bytes: u64,
    pub total_bytes: Option<u64>,
    pub percent: Option<u8>,
    pub message: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(untagged)]
enum NotesField {
    Text(String),
    Lines(Vec<String>),
}

fn deserialize_optional_notes<'de, D>(deserializer: D) -> Result<Option<String>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    let raw = Option::<NotesField>::deserialize(deserializer)?;
    Ok(raw.map(|v| match v {
        NotesField::Text(s) => s,
        NotesField::Lines(lines) => lines.join("\n"),
    }))
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PortableManifest {
    pub version: String,
    #[serde(default)]
    pub pub_date: Option<String>,
    #[serde(default, deserialize_with = "deserialize_optional_notes")]
    pub notes: Option<String>,
    pub url: String,
    #[serde(default)]
    pub sha256: Option<String>,
    #[serde(default)]
    pub size: Option<u64>,
    #[serde(default)]
    pub release_url: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
struct GithubReleaseAsset {
    name: String,
    browser_download_url: String,
    size: u64,
}

#[derive(Debug, Clone, Deserialize)]
struct GithubLatestRelease {
    tag_name: String,
    html_url: String,
    published_at: Option<String>,
    body: Option<String>,
    #[serde(default)]
    assets: Vec<GithubReleaseAsset>,
}

#[derive(Debug, Clone)]
pub struct PortableUpdateAsset {
    pub version: String,
    pub published_at: Option<String>,
    pub notes: Option<String>,
    pub url: String,
    pub sha256: Option<String>,
    pub size: Option<u64>,
    pub release_url: String,
}

pub enum PendingUpdate {
    Official(tauri_plugin_updater::Update),
    Portable(PortableUpdateAsset),
}

pub struct UpdaterState {
    pending: AsyncMutex<Option<PendingUpdate>>,
    in_progress: AtomicBool,
    cancel_flag: Arc<AtomicBool>,
    cancel_notify: Arc<Notify>,
}

impl Default for UpdaterState {
    fn default() -> Self {
        Self {
            pending: AsyncMutex::new(None),
            in_progress: AtomicBool::new(false),
            cancel_flag: Arc::new(AtomicBool::new(false)),
            cancel_notify: Arc::new(Notify::new()),
        }
    }
}

impl UpdaterState {
    pub fn cancel(&self) {
        self.cancel_flag.store(true, Ordering::SeqCst);
        self.cancel_notify.notify_waiters();
    }

    fn reset_cancel(&self) {
        self.cancel_flag.store(false, Ordering::SeqCst);
    }
}

struct InProgressGuard<'a>(&'a AtomicBool);

impl Drop for InProgressGuard<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
    }
}

pub fn get_updater_env(current_version: &str, is_portable: bool) -> UpdaterEnvInfo {
    let can_auto_update = if is_portable {
        cfg!(target_os = "windows")
    } else {
        true
    };
    UpdaterEnvInfo {
        current_version: current_version.to_string(),
        is_portable,
        platform: std::env::consts::OS.to_string(),
        can_auto_update,
    }
}

pub fn parse_semver(raw: &str) -> Option<Version> {
    let trimmed = raw.trim().trim_start_matches(['v', 'V']);
    Version::parse(trimmed).ok()
}

pub fn is_newer_version(current: &str, latest: &str) -> bool {
    match (parse_semver(current), parse_semver(latest)) {
        (Some(cur), Some(lat)) => lat > cur,
        _ => false,
    }
}

pub fn normalize_date_display(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if let Some(prefix) = trimmed.get(..10) {
        if prefix.bytes().enumerate().all(|(i, b)| match i {
            4 | 7 => b == b'-',
            _ => b.is_ascii_digit(),
        }) {
            return Some(prefix.to_string());
        }
    }
    if trimmed.is_empty() {
        None
    } else {
        Some(trimmed.to_string())
    }
}

fn build_http_client(timeout_secs: u64) -> AppResult<reqwest::Client> {
    reqwest::Client::builder()
        .user_agent(USER_AGENT)
        .connect_timeout(Duration::from_secs(12))
        .timeout(Duration::from_secs(timeout_secs))
        .build()
        .map_err(|e| AppError::Updater(format!("初始化网络客户端失败：{}", e)))
}

fn map_reqwest_error(err: &reqwest::Error) -> AppError {
    if err.is_timeout() {
        AppError::Updater(
            "连接更新服务器超时，请检查网络后重试，或前往下载页手动获取。".to_string(),
        )
    } else if err.is_connect() {
        AppError::Updater(
            "无法连接更新服务器，请检查网络连接后重试，或前往下载页手动获取。".to_string(),
        )
    } else if let Some(status) = err.status() {
        if status.as_u16() == 404 {
            AppError::Updater(
                "暂未找到适用于当前系统的更新信息，请前往下载页查看最新版本。".to_string(),
            )
        } else if status.as_u16() == 403 || status.as_u16() == 429 {
            AppError::Updater(
                "更新服务请求过于频繁，请稍后重试，或前往下载页手动获取。".to_string(),
            )
        } else {
            AppError::Updater(format!(
                "更新服务器暂时不可用（状态码 {}），请稍后重试或前往下载页手动获取。",
                status.as_u16()
            ))
        }
    } else {
        AppError::Updater(
            "检查或下载更新时网络连接中断，请检查网络后重试，或前往下载页手动获取。".to_string(),
        )
    }
}

fn map_updater_error(err: tauri_plugin_updater::Error) -> AppError {
    let raw = err.to_string();
    let lower = raw.to_ascii_lowercase();
    tracing::warn!("tauri updater error: {}", raw);

    if lower.contains("signature") || lower.contains("pubkey") || lower.contains("verify") {
        AppError::Updater(
            "更新包安全校验未通过，已中止安装。请稍后重试，或前往下载页手动获取。".to_string(),
        )
    } else if lower.contains("timed out") || lower.contains("timeout") {
        AppError::Updater(
            "连接更新服务器超时，请检查网络后重试，或前往下载页手动获取。".to_string(),
        )
    } else if lower.contains("404") || lower.contains("not found") || lower.contains("target") {
        AppError::Updater(
            "暂未找到适用于当前系统的自动更新包，请前往下载页查看最新版本。".to_string(),
        )
    } else if lower.contains("dns")
        || lower.contains("connect")
        || lower.contains("network")
        || lower.contains("error sending request")
    {
        AppError::Updater(
            "无法连接更新服务器，请检查网络连接后重试，或前往下载页手动获取。".to_string(),
        )
    } else {
        AppError::Updater(
            "检查或安装更新时遇到问题，请稍后重试，或前往下载页手动获取。".to_string(),
        )
    }
}

fn parse_github_release_to_portable(
    release: GithubLatestRelease,
) -> AppResult<PortableUpdateAsset> {
    let version = release
        .tag_name
        .trim()
        .trim_start_matches(['v', 'V'])
        .to_string();
    let asset = release
        .assets
        .into_iter()
        .find(|a| {
            let lower = a.name.to_ascii_lowercase();
            lower.ends_with("_portable.zip") || (lower.contains("portable") && lower.ends_with(".zip"))
        })
        .ok_or_else(|| {
            AppError::Updater(
                "最新版本暂未提供绿色便携版压缩包，请前往下载页查看。".to_string(),
            )
        })?;

    Ok(PortableUpdateAsset {
        version,
        published_at: release
            .published_at
            .as_deref()
            .and_then(normalize_date_display),
        notes: release.body.filter(|b| !b.trim().is_empty()),
        url: asset.browser_download_url,
        sha256: None,
        size: Some(asset.size),
        release_url: if release.html_url.trim().is_empty() {
            GITHUB_RELEASES_URL.to_string()
        } else {
            release.html_url
        },
    })
}

pub async fn fetch_portable_asset_from_candidates(
    manifest_urls: &[&str],
    fallback_api_url: Option<&str>,
) -> AppResult<PortableUpdateAsset> {
    let client = build_http_client(20)?;
    let mut last_error: Option<AppError> = None;

    for (idx, manifest_url) in manifest_urls.iter().enumerate() {
        let has_more_candidates = idx + 1 < manifest_urls.len() || fallback_api_url.is_some();

        match client.get(*manifest_url).send().await {
            Ok(resp) if resp.status().is_success() => {
                match resp.json::<PortableManifest>().await {
                    Ok(manifest) => {
                        let version = manifest
                            .version
                            .trim()
                            .trim_start_matches(['v', 'V'])
                            .to_string();
                        let release_url = manifest
                            .release_url
                            .filter(|s| !s.trim().is_empty())
                            .unwrap_or_else(|| format!("{}/tag/v{}", GITHUB_RELEASES_URL, version));
                        return Ok(PortableUpdateAsset {
                            version,
                            published_at: manifest
                                .pub_date
                                .as_deref()
                                .and_then(normalize_date_display),
                            notes: manifest.notes.filter(|n| !n.trim().is_empty()),
                            url: manifest.url,
                            sha256: manifest
                                .sha256
                                .map(|s| s.trim().to_ascii_lowercase())
                                .filter(|s| !s.is_empty()),
                            size: manifest.size,
                            release_url,
                        });
                    }
                    Err(_) => {
                        let err = AppError::Updater(
                            "更新清单格式无效，请稍后重试或前往下载页查看。".to_string(),
                        );
                        if !has_more_candidates {
                            return Err(err);
                        }
                        tracing::warn!(
                            "portable manifest {} returned invalid JSON, trying next candidate",
                            manifest_url
                        );
                        last_error = Some(err);
                    }
                }
            }
            Ok(resp) if resp.status().as_u16() == 404 => {
                tracing::info!(
                    "portable-latest.json not found at {} (404), trying fallback",
                    manifest_url
                );
            }
            Ok(resp) => {
                let status = resp.status();
                let err = AppError::Updater(format!(
                    "更新服务器暂时不可用（状态码 {}），请稍后重试或前往下载页手动获取。",
                    status.as_u16()
                ));
                if !has_more_candidates {
                    return Err(err);
                }
                tracing::warn!(
                    "portable manifest request {} returned {}, trying fallback",
                    manifest_url,
                    status
                );
                last_error = Some(err);
            }
            Err(err) => {
                let mapped = map_reqwest_error(&err);
                if !has_more_candidates {
                    return Err(mapped);
                }
                tracing::warn!(
                    "portable manifest request {} failed: {}, trying fallback",
                    manifest_url,
                    err
                );
                last_error = Some(mapped);
            }
        }
    }

    let api_url = match fallback_api_url {
        Some(url) => url,
        None => {
            return Err(last_error.unwrap_or_else(|| {
                AppError::Updater("暂未找到更新清单，请前往下载页查看最新版本。".to_string())
            }));
        }
    };
    let resp = client
        .get(api_url)
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
        .map_err(|e| map_reqwest_error(&e))?;

    if !resp.status().is_success() {
        let code = resp.status().as_u16();
        return Err(if code == 403 || code == 429 {
            AppError::Updater(
                "更新服务请求过于频繁，请稍后重试，或前往下载页手动获取。".to_string(),
            )
        } else {
            AppError::Updater(format!(
                "获取最新版本信息失败（状态码 {}），请稍后重试或前往下载页查看。",
                code
            ))
        });
    }

    let release: GithubLatestRelease = resp.json().await.map_err(|_| {
        AppError::Updater("无法解析版本信息，请稍后重试或前往下载页查看。".to_string())
    })?;

    parse_github_release_to_portable(release)
}

#[cfg(test)]
pub async fn check_portable_update_from_urls(
    current_version: &str,
    manifest_url: &str,
    fallback_api_url: Option<&str>,
) -> AppResult<(UpdateCheckResult, Option<PortableUpdateAsset>)> {
    check_portable_update_from_candidates(current_version, &[manifest_url], fallback_api_url).await
}

pub async fn check_portable_update_from_candidates(
    current_version: &str,
    manifest_urls: &[&str],
    fallback_api_url: Option<&str>,
) -> AppResult<(UpdateCheckResult, Option<PortableUpdateAsset>)> {
    let asset = fetch_portable_asset_from_candidates(manifest_urls, fallback_api_url).await?;
    let available = is_newer_version(current_version, &asset.version);
    let result = UpdateCheckResult {
        available,
        current_version: current_version.to_string(),
        latest_version: asset.version.clone(),
        published_at: asset.published_at.clone(),
        notes: asset.notes.clone(),
        release_url: asset.release_url.clone(),
        is_portable: true,
        download_size: asset.size,
        can_auto_install: cfg!(target_os = "windows"),
    };
    Ok((result, if available { Some(asset) } else { None }))
}

pub async fn check_for_update(
    app: &AppHandle,
    updater_state: &UpdaterState,
    is_portable: bool,
) -> AppResult<UpdateCheckResult> {
    let current_version = app.package_info().version.to_string();

    if is_portable && cfg!(target_os = "windows") {
        let (result, maybe_asset) = check_portable_update_from_candidates(
            &current_version,
            PORTABLE_MANIFEST_URLS,
            Some(GITHUB_LATEST_RELEASE_API),
        )
        .await?;
        let mut pending = updater_state.pending.lock().await;
        *pending = maybe_asset.map(PendingUpdate::Portable);
        return Ok(result);
    }

    let updater = app.updater().map_err(map_updater_error)?;
    match updater.check().await.map_err(map_updater_error)? {
        Some(update) => {
            let latest_version = update.version.clone();
            let published_at = update
                .date
                .as_ref()
                .and_then(|d| normalize_date_display(&d.to_string()));
            let notes = update.body.clone().filter(|b| !b.trim().is_empty());
            let release_url = format!("{}/tag/v{}", GITHUB_RELEASES_URL, latest_version);

            let mut pending = updater_state.pending.lock().await;
            *pending = Some(PendingUpdate::Official(update));

            Ok(UpdateCheckResult {
                available: true,
                current_version,
                latest_version,
                published_at,
                notes,
                release_url,
                is_portable,
                download_size: None,
                can_auto_install: !is_portable,
            })
        }
        None => {
            let mut pending = updater_state.pending.lock().await;
            *pending = None;
            Ok(UpdateCheckResult {
                available: false,
                current_version: current_version.clone(),
                latest_version: current_version,
                published_at: None,
                notes: None,
                release_url: GITHUB_RELEASES_URL.to_string(),
                is_portable,
                download_size: None,
                can_auto_install: !is_portable,
            })
        }
    }
}

fn emit_progress(app: &AppHandle, ev: UpdateProgressEvent) {
    let _ = app.emit("updater:progress", ev);
}

fn calc_percent(downloaded: u64, total: Option<u64>) -> Option<u8> {
    total.and_then(|t| {
        if t == 0 {
            None
        } else {
            Some(((downloaded.saturating_mul(100)) / t).min(100) as u8)
        }
    })
}

pub async fn download_and_prepare_portable_exe<F>(
    updates_dir: &Path,
    asset: &PortableUpdateAsset,
    cancel_flag: Arc<AtomicBool>,
    cancel_notify: Arc<Notify>,
    mut on_progress: F,
) -> AppResult<(PathBuf, PathBuf)>
where
    F: FnMut(UpdateProgressEvent),
{
    fs::create_dir_all(updates_dir)?;
    let safe_ver: String = asset
        .version
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '.' || c == '-' { c } else { '_' })
        .collect();
    let zip_part_path = updates_dir.join(format!("Linery_v{}_portable.zip.part", safe_ver));
    let zip_path = updates_dir.join(format!("Linery_v{}_portable.zip", safe_ver));
    let new_exe_path = updates_dir.join("Linery.new.exe");

    let _ = fs::remove_file(&zip_part_path);
    let _ = fs::remove_file(&zip_path);
    let _ = fs::remove_file(&new_exe_path);

    let client = build_http_client(600)?;
    let resp = {
        let cancel_wait = cancel_notify.notified();
        tokio::pin!(cancel_wait);
        cancel_wait.as_mut().enable();
        if cancel_flag.load(Ordering::SeqCst) {
            return Err(AppError::Updater("已取消下载更新".to_string()));
        }
        tokio::select! {
            res = client.get(&asset.url).send() => res.map_err(|e| map_reqwest_error(&e))?,
            _ = &mut cancel_wait => {
                return Err(AppError::Updater("已取消下载更新".to_string()));
            }
        }
    };

    if !resp.status().is_success() {
        return Err(AppError::Updater(format!(
            "下载便携版更新包失败（状态码 {}），请稍后重试或前往下载页手动下载。",
            resp.status().as_u16()
        )));
    }

    let total_bytes = resp.content_length().or(asset.size);
    let mut file = File::create(&zip_part_path)?;
    let mut hasher = Sha256::new();
    let mut downloaded: u64 = 0;
    let mut last_emit = Instant::now() - Duration::from_secs(1);

    on_progress(UpdateProgressEvent {
        stage: "downloading".to_string(),
        downloaded_bytes: 0,
        total_bytes,
        percent: calc_percent(0, total_bytes),
        message: "正在下载更新包…".to_string(),
    });

    let mut resp = resp;
    loop {
        let cancel_wait = cancel_notify.notified();
        tokio::pin!(cancel_wait);
        cancel_wait.as_mut().enable();
        if cancel_flag.load(Ordering::SeqCst) {
            drop(file);
            let _ = fs::remove_file(&zip_part_path);
            return Err(AppError::Updater("已取消下载更新".to_string()));
        }

        let maybe_chunk = tokio::select! {
            res = resp.chunk() => res.map_err(|e| {
                let _ = fs::remove_file(&zip_part_path);
                map_reqwest_error(&e)
            })?,
            _ = &mut cancel_wait => {
                drop(file);
                let _ = fs::remove_file(&zip_part_path);
                return Err(AppError::Updater("已取消下载更新".to_string()));
            }
        };

        let Some(chunk) = maybe_chunk else {
            break;
        };

        file.write_all(&chunk)?;
        hasher.update(&chunk);
        downloaded = downloaded.saturating_add(chunk.len() as u64);

        if last_emit.elapsed() >= Duration::from_millis(100) {
            last_emit = Instant::now();
            on_progress(UpdateProgressEvent {
                stage: "downloading".to_string(),
                downloaded_bytes: downloaded,
                total_bytes,
                percent: calc_percent(downloaded, total_bytes),
                message: "正在下载更新包…".to_string(),
            });
        }
    }

    file.flush()?;
    drop(file);

    on_progress(UpdateProgressEvent {
        stage: "verifying".to_string(),
        downloaded_bytes: downloaded,
        total_bytes: total_bytes.or(Some(downloaded)),
        percent: Some(100),
        message: "正在校验更新包…".to_string(),
    });

    if let Some(expected_sha) = asset.sha256.as_deref() {
        let actual_sha = hex::encode(hasher.finalize());
        if !actual_sha.eq_ignore_ascii_case(expected_sha.trim()) {
            let _ = fs::remove_file(&zip_part_path);
            return Err(AppError::Updater(
                "更新包完整性校验未通过，已中止安装。请稍后重试，或前往下载页手动下载。".to_string(),
            ));
        }
    }

    fs::rename(&zip_part_path, &zip_path)?;
    if let Err(err) = extract_portable_exe_from_zip(&zip_path, &new_exe_path) {
        let _ = fs::remove_file(&zip_path);
        let _ = fs::remove_file(&new_exe_path);
        return Err(err);
    }

    Ok((zip_path, new_exe_path))
}

pub fn extract_portable_exe_from_zip(zip_path: &Path, dest_exe_path: &Path) -> AppResult<()> {
    let file = File::open(zip_path)?;
    let mut archive = zip::ZipArchive::new(file)?;

    let mut target_index: Option<usize> = None;
    for i in 0..archive.len() {
        let entry = archive.by_index(i)?;
        if entry.is_dir() {
            continue;
        }
        let name = entry.name().replace('\\', "/");
        let file_name = name.rsplit('/').next().unwrap_or("");
        if file_name.eq_ignore_ascii_case("linery.exe") {
            target_index = Some(i);
            break;
        }
    }

    let idx = target_index.ok_or_else(|| {
        AppError::Updater("更新压缩包中未找到 Linery.exe，请前往下载页手动获取。".to_string())
    })?;

    let mut entry = archive.by_index(idx)?;
    let mut out = File::create(dest_exe_path)?;
    let mut first_two = [0u8; 2];
    let n = entry.read(&mut first_two)?;
    if n < 2 || &first_two != b"MZ" {
        drop(out);
        let _ = fs::remove_file(dest_exe_path);
        return Err(AppError::Updater(
            "更新包内的主程序文件格式异常，已中止安装。".to_string(),
        ));
    }
    out.write_all(&first_two)?;
    io::copy(&mut entry, &mut out)?;
    out.flush()?;
    Ok(())
}

#[cfg(any(target_os = "windows", test))]
pub fn write_portable_swap_script(script_path: &Path) -> AppResult<()> {
    let script = r#"param(
  [int]$ParentPid,
  [string]$TargetExe,
  [string]$NewExe,
  [string]$BackupExe,
  [string]$TempZip
)

$ErrorActionPreference = 'Stop'

for ($i = 0; $i -lt 50; $i++) {
  if (-not (Get-Process -Id $ParentPid -ErrorAction SilentlyContinue)) {
    break
  }
  Start-Sleep -Milliseconds 300
}

$swapped = $false
for ($i = 0; $i -lt 20; $i++) {
  try {
    if (Test-Path -LiteralPath $BackupExe) {
      Remove-Item -LiteralPath $BackupExe -Force -ErrorAction SilentlyContinue
    }
    Move-Item -LiteralPath $TargetExe -Destination $BackupExe -Force
    Move-Item -LiteralPath $NewExe -Destination $TargetExe -Force
    $swapped = $true
    break
  } catch {
    if ((Test-Path -LiteralPath $BackupExe) -and -not (Test-Path -LiteralPath $TargetExe)) {
      Move-Item -LiteralPath $BackupExe -Destination $TargetExe -Force -ErrorAction SilentlyContinue
    }
    Start-Sleep -Milliseconds 300
  }
}

if (Test-Path -LiteralPath $TargetExe) {
  Start-Process -FilePath $TargetExe
}

if ($swapped -and (Test-Path -LiteralPath $BackupExe)) {
  Remove-Item -LiteralPath $BackupExe -Force -ErrorAction SilentlyContinue
}
if ($TempZip -and (Test-Path -LiteralPath $TempZip)) {
  Remove-Item -LiteralPath $TempZip -Force -ErrorAction SilentlyContinue
}
Remove-Item -LiteralPath $PSCommandPath -Force -ErrorAction SilentlyContinue
"#;

    // Write with UTF-8 BOM so Windows PowerShell 5.1 always decodes Unicode cleanly
    let mut bytes = Vec::with_capacity(script.len() + 3);
    bytes.extend_from_slice(&[0xEF, 0xBB, 0xBF]);
    bytes.extend_from_slice(script.as_bytes());
    fs::write(script_path, bytes)?;
    Ok(())
}

#[cfg(target_os = "windows")]
fn spawn_portable_swap_helper(
    updates_dir: &Path,
    target_exe: &Path,
    new_exe: &Path,
    temp_zip: &Path,
) -> AppResult<()> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;

    let script_path = updates_dir.join("apply-portable-update.ps1");
    write_portable_swap_script(&script_path)?;

    let backup_exe = target_exe.with_extension("exe.bak");
    let pid = std::process::id().to_string();

    std::process::Command::new("powershell.exe")
        .creation_flags(CREATE_NO_WINDOW)
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-ExecutionPolicy",
            "Bypass",
            "-WindowStyle",
            "Hidden",
            "-File",
        ])
        .arg(&script_path)
        .arg("-ParentPid")
        .arg(&pid)
        .arg("-TargetExe")
        .arg(target_exe)
        .arg("-NewExe")
        .arg(new_exe)
        .arg("-BackupExe")
        .arg(&backup_exe)
        .arg("-TempZip")
        .arg(temp_zip)
        .spawn()
        .map_err(|e| AppError::Updater(format!("无法启动便携版更新程序：{}", e)))?;

    Ok(())
}

#[cfg(not(target_os = "windows"))]
fn spawn_portable_swap_helper(
    _updates_dir: &Path,
    _target_exe: &Path,
    _new_exe: &Path,
    _temp_zip: &Path,
) -> AppResult<()> {
    Err(AppError::Updater(
        "当前系统暂不支持便携版自动替换，请前往下载页手动更新。".to_string(),
    ))
}

pub async fn install_pending_update(
    app: &AppHandle,
    updater_state: &UpdaterState,
    app_data: &Path,
    is_portable: bool,
) -> AppResult<()> {
    if updater_state
        .in_progress
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        return Err(AppError::Updater("更新正在进行中，请稍候。".to_string()));
    }
    let _guard = InProgressGuard(&updater_state.in_progress);
    updater_state.reset_cancel();

    let mut pending = {
        let mut lock = updater_state.pending.lock().await;
        lock.take()
    };

    if pending.is_none() {
        let check = check_for_update(app, updater_state, is_portable).await?;
        if !check.available {
            return Err(AppError::Updater("当前已是最新版本，无需更新。".to_string()));
        }
        let mut lock = updater_state.pending.lock().await;
        pending = lock.take();
    }

    let Some(target) = pending else {
        return Err(AppError::Updater("未找到可安装的更新包，请重新检查更新。".to_string()));
    };

    match target {
        PendingUpdate::Official(update) => {
            let app_chunk = app.clone();
            let app_finish = app.clone();
            let downloaded = Arc::new(std::sync::atomic::AtomicU64::new(0));
            let last_emit = Arc::new(std::sync::Mutex::new(Instant::now() - Duration::from_secs(1)));

            emit_progress(
                app,
                UpdateProgressEvent {
                    stage: "downloading".to_string(),
                    downloaded_bytes: 0,
                    total_bytes: None,
                    percent: None,
                    message: "正在下载更新包…".to_string(),
                },
            );

            let dl_counter = downloaded.clone();
            let dl_emit_time = last_emit.clone();
            let download_fut = update.download(
                move |chunk_length, content_length| {
                    let total_dl = dl_counter
                        .fetch_add(chunk_length as u64, Ordering::Relaxed)
                        + chunk_length as u64;
                    let should_emit = dl_emit_time
                        .lock()
                        .map(|mut t| {
                            if t.elapsed() >= Duration::from_millis(100) {
                                *t = Instant::now();
                                true
                            } else {
                                false
                            }
                        })
                        .unwrap_or(true);
                    if should_emit {
                        emit_progress(
                            &app_chunk,
                            UpdateProgressEvent {
                                stage: "downloading".to_string(),
                                downloaded_bytes: total_dl,
                                total_bytes: content_length,
                                percent: calc_percent(total_dl, content_length),
                                message: "正在下载更新包…".to_string(),
                            },
                        );
                    }
                },
                move || {
                    let final_dl = downloaded.load(Ordering::Relaxed);
                    emit_progress(
                        &app_finish,
                        UpdateProgressEvent {
                            stage: "verifying".to_string(),
                            downloaded_bytes: final_dl,
                            total_bytes: Some(final_dl),
                            percent: Some(100),
                            message: "下载完成，正在校验更新包…".to_string(),
                        },
                    );
                },
            );

            let bytes = tokio::select! {
                res = download_fut => res.map_err(map_updater_error)?,
                _ = updater_state.cancel_notify.notified() => {
                    return Err(AppError::Updater("已取消下载更新".to_string()));
                }
            };

            if updater_state.cancel_flag.load(Ordering::SeqCst) {
                return Err(AppError::Updater("已取消下载更新".to_string()));
            }

            emit_progress(
                app,
                UpdateProgressEvent {
                    stage: "installing".to_string(),
                    downloaded_bytes: bytes.len() as u64,
                    total_bytes: Some(bytes.len() as u64),
                    percent: Some(100),
                    message: "正在安装更新，完成后将自动重启…".to_string(),
                },
            );

            update.install(&bytes).map_err(map_updater_error)?;

            emit_progress(
                app,
                UpdateProgressEvent {
                    stage: "restarting".to_string(),
                    downloaded_bytes: bytes.len() as u64,
                    total_bytes: Some(bytes.len() as u64),
                    percent: Some(100),
                    message: "安装完成，即将重启 Linery…".to_string(),
                },
            );

            let app_restart = app.clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(Duration::from_millis(350)).await;
                app_restart.restart();
            });

            Ok(())
        }
        PendingUpdate::Portable(asset) => {
            let updates_dir = app_data.join("updates");
            let app_prog = app.clone();
            let (zip_path, new_exe_path) = match download_and_prepare_portable_exe(
                &updates_dir,
                &asset,
                updater_state.cancel_flag.clone(),
                updater_state.cancel_notify.clone(),
                move |ev| emit_progress(&app_prog, ev),
            )
            .await
            {
                Ok(paths) => paths,
                Err(err) => {
                    // Restore pending asset so user can retry immediately without re-checking
                    let mut lock = updater_state.pending.lock().await;
                    *lock = Some(PendingUpdate::Portable(asset));
                    return Err(err);
                }
            };

            let current_exe = std::env::current_exe().map_err(|_| {
                AppError::Updater("无法定位当前程序路径，请前往下载页手动更新。".to_string())
            })?;

            emit_progress(
                app,
                UpdateProgressEvent {
                    stage: "installing".to_string(),
                    downloaded_bytes: asset.size.unwrap_or(0),
                    total_bytes: asset.size,
                    percent: Some(100),
                    message: "正在应用便携版更新，完成后将自动重启…".to_string(),
                },
            );

            spawn_portable_swap_helper(&updates_dir, &current_exe, &new_exe_path, &zip_path)?;

            emit_progress(
                app,
                UpdateProgressEvent {
                    stage: "restarting".to_string(),
                    downloaded_bytes: asset.size.unwrap_or(0),
                    total_bytes: asset.size,
                    percent: Some(100),
                    message: "正在重启 Linery…".to_string(),
                },
            );

            let app_exit = app.clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(Duration::from_millis(350)).await;
                app_exit.exit(0);
            });

            Ok(())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    fn create_test_portable_zip(exe_bytes: &[u8]) -> Vec<u8> {
        let mut buf = io::Cursor::new(Vec::new());
        {
            let mut zip = zip::ZipWriter::new(&mut buf);
            let opts = zip::write::SimpleFileOptions::default();
            zip.start_file("Linery_v0.5.0_x64_portable/Linery.exe", opts)
                .unwrap();
            zip.write_all(exe_bytes).unwrap();
            zip.start_file("Linery_v0.5.0_x64_portable/README.txt", opts)
                .unwrap();
            zip.write_all(b"readme").unwrap();
            zip.finish().unwrap();
        }
        buf.into_inner()
    }

    async fn spawn_mock_http_server(
        routes: Vec<(&'static str, &'static str, Vec<u8>, u64)>,
    ) -> String {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let routes = Arc::new(routes);

        tokio::spawn(async move {
            loop {
                let Ok((mut socket, _)) = listener.accept().await else {
                    break;
                };
                let routes = routes.clone();
                tokio::spawn(async move {
                    let mut req_buf = [0u8; 4096];
                    let Ok(n) = socket.read(&mut req_buf).await else {
                        return;
                    };
                    let req_str = String::from_utf8_lossy(&req_buf[..n]);
                    let path = req_str
                        .lines()
                        .next()
                        .and_then(|line| line.split_whitespace().nth(1))
                        .unwrap_or("/");

                    if let Some((_, content_type, body, delay_ms)) =
                        routes.iter().find(|(p, _, _, _)| *p == path)
                    {
                        let header = format!(
                            "HTTP/1.1 200 OK\r\nContent-Type: {}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                            content_type,
                            body.len()
                        );
                        let _ = socket.write_all(header.as_bytes()).await;
                        if *delay_ms > 0 {
                            for chunk in body.chunks(8) {
                                tokio::time::sleep(Duration::from_millis(*delay_ms)).await;
                                if socket.write_all(chunk).await.is_err() {
                                    return;
                                }
                            }
                        } else {
                            let _ = socket.write_all(body).await;
                        }
                    } else {
                        let resp = "HTTP/1.1 404 Not Found\r\nContent-Length: 9\r\nConnection: close\r\n\r\nNot Found";
                        let _ = socket.write_all(resp.as_bytes()).await;
                    }
                });
            }
        });

        format!("http://{}", addr)
    }

    #[test]
    fn semver_comparison_handles_prefixes_and_prerelease() {
        assert!(is_newer_version("0.4.0", "0.4.1"));
        assert!(is_newer_version("0.4.0", "v0.5.0"));
        assert!(is_newer_version("v0.4.0-beta.1", "0.4.0"));
        assert!(!is_newer_version("0.4.0", "0.4.0"));
        assert!(!is_newer_version("0.4.0", "v0.3.9"));
        assert!(!is_newer_version("invalid", "0.5.0"));
    }

    #[test]
    fn normalize_date_display_extracts_iso_date() {
        assert_eq!(
            normalize_date_display("2026-12-22T08:00:00Z"),
            Some("2026-12-22".to_string())
        );
        assert_eq!(
            normalize_date_display("2026-12-22 08:00:00.0 +00:00:00"),
            Some("2026-12-22".to_string())
        );
        assert_eq!(
            normalize_date_display("2026年12月25日"),
            Some("2026年12月25日".to_string())
        );
        assert_eq!(
            normalize_date_display("2026年1月1日发布"),
            Some("2026年1月1日发布".to_string())
        );
        assert_eq!(normalize_date_display("   "), None);
    }

    #[test]
    fn portable_manifest_accepts_string_or_line_array_notes() {
        let single: PortableManifest = serde_json::from_value(serde_json::json!({
            "version": "0.5.0",
            "notes": "line1\nline2",
            "url": "https://example.com/a.zip"
        }))
        .unwrap();
        assert_eq!(single.notes.as_deref(), Some("line1\nline2"));

        let array: PortableManifest = serde_json::from_value(serde_json::json!({
            "version": "0.5.0",
            "notes": ["### 新增功能", "- **极简计时器**"],
            "url": "https://example.com/a.zip"
        }))
        .unwrap();
        assert_eq!(
            array.notes.as_deref(),
            Some("### 新增功能\n- **极简计时器**")
        );
    }

    #[test]
    fn write_portable_swap_script_writes_utf8_bom_and_params() {
        let dir = tempfile::tempdir().unwrap();
        let script_path = dir.path().join("apply.ps1");
        write_portable_swap_script(&script_path).unwrap();
        let raw = fs::read(&script_path).unwrap();
        assert!(raw.starts_with(&[0xEF, 0xBB, 0xBF]));
        let text = String::from_utf8(raw[3..].to_vec()).unwrap();
        assert!(text.contains("$ParentPid"));
        assert!(text.contains("$TargetExe"));
        assert!(text.contains("$BackupExe"));
    }

    #[tokio::test]
    async fn portable_check_manifest_and_fallback_work_offline() {
        let manifest_body = serde_json::json!({
            "version": "0.5.0",
            "pub_date": "2026-12-22T08:00:00Z",
            "notes": "新增自动更新功能",
            "url": "http://127.0.0.1/portable.zip",
            "sha256": "abc123",
            "size": 1024
        })
        .to_string()
        .into_bytes();

        let api_body = serde_json::json!({
            "tag_name": "v0.6.0",
            "html_url": "https://github.com/Cliccker/Linery/releases/tag/v0.6.0",
            "published_at": "2026-12-25T10:00:00Z",
            "body": "回退接口更新日志",
            "assets": [
                { "name": "Linery_0.6.0_x64-setup.exe", "browser_download_url": "http://example/setup.exe", "size": 2000 },
                { "name": "Linery_v0.6.0_x64_portable.zip", "browser_download_url": "http://example/portable.zip", "size": 1500 }
            ]
        })
        .to_string()
        .into_bytes();

        let base = spawn_mock_http_server(vec![
            ("/portable-latest.json", "application/json", manifest_body, 0),
            ("/api-latest", "application/json", api_body, 0),
        ])
        .await;

        let (res_newer, asset) = check_portable_update_from_urls(
            "0.4.0",
            &format!("{}/portable-latest.json", base),
            None,
        )
        .await
        .unwrap();
        assert!(res_newer.available);
        assert_eq!(res_newer.latest_version, "0.5.0");
        assert_eq!(res_newer.published_at.as_deref(), Some("2026-12-22"));
        assert!(asset.is_some());

        let (res_same, asset_same) = check_portable_update_from_urls(
            "0.5.0",
            &format!("{}/portable-latest.json", base),
            None,
        )
        .await
        .unwrap();
        assert!(!res_same.available);
        assert!(asset_same.is_none());

        // 404 on manifest should fall back to GitHub Releases API JSON
        let (res_fallback, asset_fb) = check_portable_update_from_urls(
            "0.4.0",
            &format!("{}/missing.json", base),
            Some(&format!("{}/api-latest", base)),
        )
        .await
        .unwrap();
        assert!(res_fallback.available);
        assert_eq!(res_fallback.latest_version, "0.6.0");
        assert_eq!(asset_fb.unwrap().url, "http://example/portable.zip");

        // Primary OSS manifest missing (404) should fall back to secondary manifest before API
        let missing = format!("{}/oss-missing.json", base);
        let secondary = format!("{}/portable-latest.json", base);
        let (res_secondary, asset_secondary) = check_portable_update_from_candidates(
            "0.4.0",
            &[missing.as_str(), secondary.as_str()],
            Some(&format!("{}/api-latest", base)),
        )
        .await
        .unwrap();
        assert!(res_secondary.available);
        assert_eq!(res_secondary.latest_version, "0.5.0");
        assert_eq!(asset_secondary.unwrap().url, "http://127.0.0.1/portable.zip");
    }

    #[tokio::test]
    async fn portable_download_verifies_sha256_and_extracts_pe_exe() {
        let fake_exe = b"MZ\x90\x00fake-linery-portable-binary-payload";
        let zip_bytes = create_test_portable_zip(fake_exe);
        let good_sha = hex::encode(Sha256::digest(&zip_bytes));

        let base = spawn_mock_http_server(vec![
            ("/good.zip", "application/zip", zip_bytes.clone(), 0),
            ("/slow.zip", "application/zip", vec![b'A'; 256], 25),
        ])
        .await;

        let tmp = tempfile::tempdir().unwrap();
        let asset_ok = PortableUpdateAsset {
            version: "0.5.0".to_string(),
            published_at: None,
            notes: None,
            url: format!("{}/good.zip", base),
            sha256: Some(good_sha),
            size: Some(zip_bytes.len() as u64),
            release_url: GITHUB_RELEASES_URL.to_string(),
        };

        let mut stages = Vec::new();
        let (zip_path, exe_path) = download_and_prepare_portable_exe(
            tmp.path(),
            &asset_ok,
            Arc::new(AtomicBool::new(false)),
            Arc::new(Notify::new()),
            |ev| stages.push(ev.stage),
        )
        .await
        .unwrap();

        assert!(zip_path.is_file());
        assert_eq!(fs::read(&exe_path).unwrap(), fake_exe);
        assert!(stages.contains(&"downloading".to_string()));
        assert!(stages.contains(&"verifying".to_string()));

        // Tampered SHA-256 must fail and clean up partial file
        let mut asset_bad_sha = asset_ok.clone();
        asset_bad_sha.sha256 = Some("00000000000000000000000000000000".to_string());
        let err = download_and_prepare_portable_exe(
            tmp.path(),
            &asset_bad_sha,
            Arc::new(AtomicBool::new(false)),
            Arc::new(Notify::new()),
            |_| {},
        )
        .await
        .unwrap_err();
        assert!(err.to_string().contains("校验未通过"));
        assert!(!tmp.path().join("Linery_v0.5.0_portable.zip.part").exists());

        // Cancellation mid-download must abort cleanly and delete .part file
        let cancel_flag = Arc::new(AtomicBool::new(false));
        let cancel_notify = Arc::new(Notify::new());
        let cf_bg = cancel_flag.clone();
        let cn_bg = cancel_notify.clone();
        tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(60)).await;
            cf_bg.store(true, Ordering::SeqCst);
            cn_bg.notify_waiters();
        });
        let asset_slow = PortableUpdateAsset {
            version: "0.5.1".to_string(),
            published_at: None,
            notes: None,
            url: format!("{}/slow.zip", base),
            sha256: None,
            size: Some(256),
            release_url: GITHUB_RELEASES_URL.to_string(),
        };
        let cancel_err = download_and_prepare_portable_exe(
            tmp.path(),
            &asset_slow,
            cancel_flag,
            cancel_notify,
            |_| {},
        )
        .await
        .unwrap_err();
        assert!(cancel_err.to_string().contains("已取消"));
        assert!(!tmp.path().join("Linery_v0.5.1_portable.zip.part").exists());
    }

    #[tokio::test]
    async fn portable_download_respects_pre_set_cancel_flag_before_send() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();

        // Stalled server: accepts TCP connection and holds it open without sending headers
        let server_task = tokio::spawn(async move {
            if let Ok((_stream, _)) = listener.accept().await {
                tokio::time::sleep(Duration::from_secs(5)).await;
            }
        });

        let tmp = tempfile::tempdir().unwrap();
        let asset = PortableUpdateAsset {
            version: "0.5.2".to_string(),
            published_at: None,
            notes: None,
            url: format!("http://{}/stalled.zip", addr),
            sha256: None,
            size: Some(1024),
            release_url: GITHUB_RELEASES_URL.to_string(),
        };

        let cancel_flag = Arc::new(AtomicBool::new(true));
        let cancel_notify = Arc::new(Notify::new());
        // Simulate notify_waiters() firing before download_and_prepare_portable_exe registers a waiter
        cancel_notify.notify_waiters();

        let res = tokio::time::timeout(
            Duration::from_millis(500),
            download_and_prepare_portable_exe(
                tmp.path(),
                &asset,
                cancel_flag,
                cancel_notify,
                |_| {},
            ),
        )
        .await
        .expect("download_and_prepare_portable_exe must return promptly when cancel_flag is pre-set");

        let err = res.unwrap_err();
        assert!(err.to_string().contains("已取消"));
        server_task.abort();
    }
}
