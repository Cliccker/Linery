use std::fs::{self, File};
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

use bzip2_rs::DecoderReader;
use tar::Archive;

use crate::asr::audio::detect_ffmpeg;
use crate::asr::{AsrAssetItemStatus, AsrDownloadProgress, AsrStatus};
use crate::error::{AppError, AppResult};

pub const SHERPA_ONNX_VERSION: &str = "v2.0.4";

const SENSE_VOICE_MODEL_REL: &str = "models/sense-voice-int8/model.int8.onnx";
const SENSE_VOICE_TOKENS_REL: &str = "models/sense-voice-int8/tokens.txt";
const SILERO_VAD_REL: &str = "models/vad/silero_vad.onnx";

pub fn engine_binary_filename() -> &'static str {
    if cfg!(target_os = "windows") {
        "sherpa-onnx-vad-with-offline-asr.exe"
    } else {
        "sherpa-onnx-vad-with-offline-asr"
    }
}

pub fn default_engine_path(asr_dir: &Path) -> PathBuf {
    asr_dir.join("bin").join(engine_binary_filename())
}

pub fn sense_voice_model_path(asr_dir: &Path) -> PathBuf {
    asr_dir.join(SENSE_VOICE_MODEL_REL)
}

pub fn sense_voice_tokens_path(asr_dir: &Path) -> PathBuf {
    asr_dir.join(SENSE_VOICE_TOKENS_REL)
}

pub fn silero_vad_path(asr_dir: &Path) -> PathBuf {
    asr_dir.join(SILERO_VAD_REL)
}

pub fn resolve_engine_path(asr_dir: &Path, custom_engine_path: Option<&str>) -> Option<PathBuf> {
    if let Some(custom) = custom_engine_path.map(str::trim).filter(|s| !s.is_empty()) {
        let p = PathBuf::from(custom);
        if p.is_file() {
            return Some(p);
        }
    }
    let default_p = default_engine_path(asr_dir);
    if default_p.is_file() {
        return Some(default_p);
    }
    None
}

pub fn platform_archive_name() -> AppResult<&'static str> {
    if cfg!(all(target_os = "windows", target_arch = "x86_64")) {
        Ok("sherpa-onnx-v2.0.4-win-x64-static-MT-Release-no-tts.tar.bz2")
    } else if cfg!(target_os = "macos") {
        Ok("sherpa-onnx-v2.0.4-osx-universal2-static-no-tts.tar.bz2")
    } else if cfg!(all(target_os = "linux", target_arch = "x86_64")) {
        Ok("sherpa-onnx-v2.0.4-linux-x64-static-no-tts.tar.bz2")
    } else if cfg!(all(target_os = "linux", target_arch = "aarch64")) {
        Ok("sherpa-onnx-v2.0.4-linux-aarch64-static.tar.bz2")
    } else {
        Err(AppError::Asr(
            "当前系统架构暂无预编译推理引擎，请在设置中手动指定 sherpa-onnx-vad-with-offline-asr 路径".to_string(),
        ))
    }
}

fn file_size_if_nonempty(path: &Path) -> (bool, u64) {
    match fs::metadata(path) {
        Ok(meta) if meta.is_file() && meta.len() > 0 => (true, meta.len()),
        _ => (false, 0),
    }
}

pub fn get_asr_status(
    asr_dir: &Path,
    custom_engine_path: Option<&str>,
    custom_ffmpeg_path: Option<&str>,
) -> AsrStatus {
    let resolved_engine = resolve_engine_path(asr_dir, custom_engine_path);
    let engine_display_path = resolved_engine
        .clone()
        .unwrap_or_else(|| default_engine_path(asr_dir));
    let (engine_ready, engine_size) = file_size_if_nonempty(&engine_display_path);

    let model_path = sense_voice_model_path(asr_dir);
    let (model_bin_ready, model_size) = file_size_if_nonempty(&model_path);

    let tokens_path = sense_voice_tokens_path(asr_dir);
    let (tokens_ready, tokens_size) = file_size_if_nonempty(&tokens_path);

    let vad_path = silero_vad_path(asr_dir);
    let (vad_ready, vad_size) = file_size_if_nonempty(&vad_path);

    let model_ready = model_bin_ready && tokens_ready;
    let total_bytes = engine_size + model_size + tokens_size + vad_size;

    let ffmpeg = detect_ffmpeg(custom_ffmpeg_path);

    let items = vec![
        AsrAssetItemStatus {
            id: "engine".to_string(),
            name: format!("推理引擎（sherpa-onnx {}）", SHERPA_ONNX_VERSION),
            ready: engine_ready,
            size_bytes: engine_size,
            path: engine_display_path.to_string_lossy().to_string(),
        },
        AsrAssetItemStatus {
            id: "sense-voice-model".to_string(),
            name: "SenseVoice-Small (int8) 语音模型".to_string(),
            ready: model_bin_ready,
            size_bytes: model_size,
            path: model_path.to_string_lossy().to_string(),
        },
        AsrAssetItemStatus {
            id: "sense-voice-tokens".to_string(),
            name: "SenseVoice 词表（tokens.txt）".to_string(),
            ready: tokens_ready,
            size_bytes: tokens_size,
            path: tokens_path.to_string_lossy().to_string(),
        },
        AsrAssetItemStatus {
            id: "silero-vad".to_string(),
            name: "Silero VAD 语音切分模型".to_string(),
            ready: vad_ready,
            size_bytes: vad_size,
            path: vad_path.to_string_lossy().to_string(),
        },
    ];

    AsrStatus {
        ready: engine_ready && model_ready && vad_ready,
        engine_ready,
        model_ready,
        vad_ready,
        total_bytes,
        storage_dir: asr_dir.to_string_lossy().to_string(),
        engine_path: resolved_engine.map(|p| p.to_string_lossy().to_string()),
        ffmpeg_available: ffmpeg.is_some(),
        ffmpeg_path: ffmpeg.map(|p| p.to_string_lossy().to_string()),
        items,
    }
}

fn dir_size(path: &Path) -> u64 {
    let Ok(entries) = fs::read_dir(path) else {
        return 0;
    };
    let mut total = 0u64;
    for entry in entries.flatten() {
        let p = entry.path();
        if p.is_dir() {
            total = total.saturating_add(dir_size(&p));
        } else if let Ok(meta) = entry.metadata() {
            total = total.saturating_add(meta.len());
        }
    }
    total
}

pub fn delete_asr_assets(asr_dir: &Path) -> AppResult<u64> {
    if !asr_dir.exists() {
        return Ok(0);
    }
    let reclaimed = dir_size(asr_dir);
    fs::remove_dir_all(asr_dir)?;
    Ok(reclaimed)
}

struct DownloadTask {
    id: &'static str,
    name: &'static str,
    target_path: PathBuf,
    urls: Vec<String>,
    extract_engine: bool,
}

fn build_github_mirror_urls(raw_github_url: &str, custom_mirror_prefix: Option<&str>) -> Vec<String> {
    let mut urls = Vec::new();
    if let Some(prefix) = custom_mirror_prefix
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        let normalized = if prefix.ends_with('/') {
            prefix.to_string()
        } else {
            format!("{}/", prefix)
        };
        urls.push(format!("{}{}", normalized, raw_github_url));
    }
    urls.push(format!("https://gh-proxy.org/{}", raw_github_url));
    urls.push(format!("https://ghfast.top/{}", raw_github_url));
    urls.push(raw_github_url.to_string());
    urls
}

fn build_download_tasks(
    asr_dir: &Path,
    custom_engine_path: Option<&str>,
    custom_mirror_prefix: Option<&str>,
) -> AppResult<Vec<DownloadTask>> {
    let mut tasks = Vec::new();

    let tokens_path = sense_voice_tokens_path(asr_dir);
    if !file_size_if_nonempty(&tokens_path).0 {
        tasks.push(DownloadTask {
            id: "sense-voice-tokens",
            name: "SenseVoice 词表（tokens.txt）",
            target_path: tokens_path,
            urls: vec![
                "https://www.modelscope.cn/models/poloniumrock/SenseVoiceSmallOnnx/resolve/master/tokens.txt".to_string(),
                "https://hf-mirror.com/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17/resolve/main/tokens.txt".to_string(),
                "https://huggingface.co/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17/resolve/main/tokens.txt".to_string(),
            ],
            extract_engine: false,
        });
    }

    let vad_path = silero_vad_path(asr_dir);
    if !file_size_if_nonempty(&vad_path).0 {
        let mut vad_urls = vec![
            "https://hf-mirror.com/csukuangfj/vad/resolve/main/silero_vad.onnx".to_string(),
            "https://www.modelscope.cn/models/zhaochaoqun/sherpa-onnx-asr-models/resolve/master/silero_vad.onnx".to_string(),
        ];
        vad_urls.extend(build_github_mirror_urls(
            "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/silero_vad.onnx",
            custom_mirror_prefix,
        ));
        tasks.push(DownloadTask {
            id: "silero-vad",
            name: "Silero VAD 语音切分模型",
            target_path: vad_path,
            urls: vad_urls,
            extract_engine: false,
        });
    }

    let model_path = sense_voice_model_path(asr_dir);
    if !file_size_if_nonempty(&model_path).0 {
        tasks.push(DownloadTask {
            id: "sense-voice-model",
            name: "SenseVoice-Small (int8) 语音模型",
            target_path: model_path,
            urls: vec![
                "https://www.modelscope.cn/models/poloniumrock/SenseVoiceSmallOnnx/resolve/master/model.int8.onnx".to_string(),
                "https://hf-mirror.com/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17/resolve/main/model.int8.onnx".to_string(),
                "https://huggingface.co/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17/resolve/main/model.int8.onnx".to_string(),
            ],
            extract_engine: false,
        });
    }

    if resolve_engine_path(asr_dir, custom_engine_path).is_none() {
        let archive_name = platform_archive_name()?;
        let raw_url = format!(
            "https://github.com/k2-fsa/sherpa-onnx/releases/download/{}/{}",
            SHERPA_ONNX_VERSION, archive_name
        );
        let archive_path = asr_dir.join("tmp").join(archive_name);
        tasks.push(DownloadTask {
            id: "engine",
            name: "推理引擎（sherpa-onnx）",
            target_path: archive_path,
            urls: build_github_mirror_urls(&raw_url, custom_mirror_prefix),
            extract_engine: true,
        });
    }

    Ok(tasks)
}

async fn download_with_fallback<F>(
    client: &reqwest::Client,
    urls: &[String],
    dest: &Path,
    cancel_flag: &Arc<AtomicBool>,
    mut on_chunk: F,
) -> AppResult<()>
where
    F: FnMut(u64, Option<u64>),
{
    if let Some(parent) = dest.parent() {
        fs::create_dir_all(parent)?;
    }

    let part_path = dest.with_extension(format!(
        "{}.part",
        dest.extension()
            .and_then(|e| e.to_str())
            .unwrap_or("download")
    ));

    let mut last_err = String::new();

    for url in urls {
        if cancel_flag.load(Ordering::Relaxed) {
            let _ = fs::remove_file(&part_path);
            return Err(AppError::Asr("已取消下载".to_string()));
        }

        let resp = match client.get(url).send().await {
            Ok(r) if r.status().is_success() => r,
            Ok(r) => {
                last_err = format!("镜像返回状态 {}", r.status().as_u16());
                continue;
            }
            Err(e) => {
                last_err = format!("连接镜像失败（{}）", e);
                continue;
            }
        };

        let total_bytes = resp.content_length();
        let mut file = File::create(&part_path)?;
        let mut downloaded: u64 = 0;
        let mut resp = resp;
        let mut last_emit = Instant::now() - Duration::from_secs(1);
        let mut stream_failed = false;

        loop {
            if cancel_flag.load(Ordering::Relaxed) {
                drop(file);
                let _ = fs::remove_file(&part_path);
                return Err(AppError::Asr("已取消下载".to_string()));
            }
            match resp.chunk().await {
                Ok(Some(chunk)) => {
                    file.write_all(&chunk)?;
                    downloaded = downloaded.saturating_add(chunk.len() as u64);
                    if last_emit.elapsed() >= Duration::from_millis(120) {
                        on_chunk(downloaded, total_bytes);
                        last_emit = Instant::now();
                    }
                }
                Ok(None) => break,
                Err(e) => {
                    last_err = format!("下载中断（{}）", e);
                    stream_failed = true;
                    break;
                }
            }
        }

        if stream_failed || downloaded == 0 {
            drop(file);
            let _ = fs::remove_file(&part_path);
            if downloaded == 0 && !stream_failed {
                last_err = "下载文件为空".to_string();
            }
            continue;
        }

        file.flush()?;
        drop(file);
        on_chunk(downloaded, total_bytes.or(Some(downloaded)));

        if dest.exists() {
            let _ = fs::remove_file(dest);
        }
        fs::rename(&part_path, dest)?;
        return Ok(());
    }

    let _ = fs::remove_file(&part_path);
    Err(AppError::Asr(format!(
        "所有下载源均失败，请检查网络连接或在设置中配置自定义镜像前缀（最后错误：{}）",
        last_err
    )))
}

pub fn extract_engine_from_tar_bz2(archive_path: &Path, target_binary_path: &Path) -> AppResult<()> {
    let target_filename = engine_binary_filename();
    let file = File::open(archive_path)?;
    let decoder = DecoderReader::new(file);
    let mut archive = Archive::new(decoder);

    if let Some(parent) = target_binary_path.parent() {
        fs::create_dir_all(parent)?;
    }

    let entries = archive
        .entries()
        .map_err(|e| AppError::Asr(format!("读取引擎压缩包失败：{}", e)))?;

    for entry_res in entries {
        let mut entry = entry_res.map_err(|e| AppError::Asr(format!("解压引擎失败：{}", e)))?;
        let path = entry
            .path()
            .map_err(|e| AppError::Asr(format!("读取压缩包路径失败：{}", e)))?;
        let file_name = path.file_name().and_then(|n| n.to_str());
        if file_name == Some(target_filename) {
            let tmp_path = target_binary_path.with_extension("extracting");
            let mut out = File::create(&tmp_path)?;
            io::copy(&mut entry, &mut out)?;
            out.flush()?;
            drop(out);

            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                let mut perms = fs::metadata(&tmp_path)?.permissions();
                perms.set_mode(0o755);
                fs::set_permissions(&tmp_path, perms)?;
            }

            if target_binary_path.exists() {
                let _ = fs::remove_file(target_binary_path);
            }
            fs::rename(&tmp_path, target_binary_path)?;

            #[cfg(target_os = "macos")]
            {
                let _ = std::process::Command::new("xattr")
                    .args(["-dr", "com.apple.quarantine"])
                    .arg(target_binary_path)
                    .status();
            }

            return Ok(());
        }
    }

    Err(AppError::Asr(format!(
        "引擎压缩包中未找到可执行文件 {}",
        target_filename
    )))
}

pub async fn download_asr_assets<F>(
    asr_dir: &Path,
    custom_engine_path: Option<&str>,
    custom_mirror_prefix: Option<&str>,
    cancel_flag: Arc<AtomicBool>,
    on_progress: F,
) -> AppResult<AsrStatus>
where
    F: Fn(AsrDownloadProgress) + Send + Sync + 'static,
{
    cancel_flag.store(false, Ordering::Relaxed);
    fs::create_dir_all(asr_dir)?;

    let tasks = build_download_tasks(asr_dir, custom_engine_path, custom_mirror_prefix)?;
    if tasks.is_empty() {
        return Ok(get_asr_status(asr_dir, custom_engine_path, None));
    }

    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(20))
        .user_agent("Linery-Desktop/1.0")
        .build()?;

    let total = tasks.len();
    for (idx, task) in tasks.into_iter().enumerate() {
        let item_index = idx + 1;
        let item_id = task.id.to_string();
        let item_name = task.name.to_string();

        on_progress(AsrDownloadProgress {
            stage: "downloading".to_string(),
            item_id: item_id.clone(),
            item_name: item_name.clone(),
            item_index,
            item_total: total,
            downloaded_bytes: 0,
            total_bytes: None,
            message: format!("正在下载 {}（{}/{}）", item_name, item_index, total),
        });

        let item_id_cb = item_id.clone();
        let item_name_cb = item_name.clone();
        download_with_fallback(
            &client,
            &task.urls,
            &task.target_path,
            &cancel_flag,
            |downloaded, total_bytes| {
                on_progress(AsrDownloadProgress {
                    stage: "downloading".to_string(),
                    item_id: item_id_cb.clone(),
                    item_name: item_name_cb.clone(),
                    item_index,
                    item_total: total,
                    downloaded_bytes: downloaded,
                    total_bytes,
                    message: format!("正在下载 {}（{}/{}）", item_name_cb, item_index, total),
                });
            },
        )
        .await?;

        if task.extract_engine {
            on_progress(AsrDownloadProgress {
                stage: "extracting".to_string(),
                item_id: item_id.clone(),
                item_name: item_name.clone(),
                item_index,
                item_total: total,
                downloaded_bytes: 0,
                total_bytes: None,
                message: "正在解压推理引擎…".to_string(),
            });

            let archive_path = task.target_path.clone();
            let target_bin = default_engine_path(asr_dir);
            tokio::task::spawn_blocking(move || {
                let res = extract_engine_from_tar_bz2(&archive_path, &target_bin);
                let _ = fs::remove_file(&archive_path);
                res
            })
            .await
            .map_err(|e| AppError::Asr(format!("解压任务异常：{}", e)))??;
        }
    }

    let tmp_dir = asr_dir.join("tmp");
    if tmp_dir.exists() {
        let _ = fs::remove_dir_all(&tmp_dir);
    }

    on_progress(AsrDownloadProgress {
        stage: "done".to_string(),
        item_id: "all".to_string(),
        item_name: "全部资源".to_string(),
        item_index: total,
        item_total: total,
        downloaded_bytes: 0,
        total_bytes: None,
        message: "模型与推理引擎已就绪".to_string(),
    });

    Ok(get_asr_status(asr_dir, custom_engine_path, None))
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn test_asr_status_empty_and_populated() {
        let dir = tempdir().unwrap();
        let status = get_asr_status(dir.path(), None, None);
        assert!(!status.ready);
        assert!(!status.engine_ready);
        assert!(!status.model_ready);
        assert!(!status.vad_ready);
        assert_eq!(status.total_bytes, 0);

        let engine = default_engine_path(dir.path());
        fs::create_dir_all(engine.parent().unwrap()).unwrap();
        fs::write(&engine, b"fake-engine").unwrap();

        let model = sense_voice_model_path(dir.path());
        fs::create_dir_all(model.parent().unwrap()).unwrap();
        fs::write(&model, b"fake-model").unwrap();
        fs::write(sense_voice_tokens_path(dir.path()), b"0 <blk>\n").unwrap();

        let vad = silero_vad_path(dir.path());
        fs::create_dir_all(vad.parent().unwrap()).unwrap();
        fs::write(&vad, b"fake-vad").unwrap();

        let ready_status = get_asr_status(dir.path(), None, None);
        assert!(ready_status.ready);
        assert!(ready_status.engine_ready);
        assert!(ready_status.model_ready);
        assert!(ready_status.vad_ready);
        assert!(ready_status.total_bytes > 0);

        let reclaimed = delete_asr_assets(dir.path()).unwrap();
        assert_eq!(reclaimed, ready_status.total_bytes);
        assert!(!get_asr_status(dir.path(), None, None).ready);
    }

    #[test]
    fn test_github_mirror_urls_priority() {
        let urls = build_github_mirror_urls(
            "https://github.com/k2-fsa/sherpa-onnx/releases/download/v2.0.4/a.tar.bz2",
            Some("https://mirror.example.com"),
        );
        assert_eq!(
            urls[0],
            "https://mirror.example.com/https://github.com/k2-fsa/sherpa-onnx/releases/download/v2.0.4/a.tar.bz2"
        );
        assert!(urls.last().unwrap().starts_with("https://github.com/"));
    }
}
