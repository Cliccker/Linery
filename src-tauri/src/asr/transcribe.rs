use std::fs;
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, OnceLock};
use std::time::Instant;

use regex::Regex;
use uuid::Uuid;

use crate::asr::assets::{
    resolve_engine_path, sense_voice_model_path, sense_voice_tokens_path, silero_vad_path,
};
use crate::asr::audio::{decode_to_wav_16k_mono, AsrScenePreset};
use crate::asr::{
    AsrTranscribeProgress, AsrTranscribeRequest, AsrTranscribeResult, AsrTranscribeSegment,
};
use crate::error::{AppError, AppResult};

struct TempFileGuard(PathBuf);

impl Drop for TempFileGuard {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct VadTuning {
    pub threshold: f32,
    pub min_silence_duration: f32,
    pub min_speech_duration: f32,
    pub max_speech_duration: f32,
}

pub fn vad_tuning_for_scene(scene: AsrScenePreset) -> VadTuning {
    match scene {
        AsrScenePreset::Standard => VadTuning {
            threshold: 0.40,
            min_silence_duration: 0.75,
            min_speech_duration: 0.25,
            max_speech_duration: 15.0,
        },
        AsrScenePreset::Live => VadTuning {
            threshold: 0.48,
            min_silence_duration: 0.65,
            min_speech_duration: 0.30,
            max_speech_duration: 14.0,
        },
        AsrScenePreset::Noisy => VadTuning {
            threshold: 0.55,
            min_silence_duration: 0.60,
            min_speech_duration: 0.30,
            max_speech_duration: 12.0,
        },
    }
}

fn vad_line_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"^(\d+(?:\.\d+)?)\s*--\s*(\d+(?:\.\d+)?)\s*:\s*(.+)$")
            .expect("valid vad line regex")
    })
}

fn sense_voice_tag_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"<\|[^|>]+\|>").expect("valid sensevoice tag regex"))
}

pub fn clean_asr_text(raw: &str) -> String {
    let stripped = sense_voice_tag_regex().replace_all(raw, "");
    stripped.trim().to_string()
}

pub fn parse_vad_asr_line(line: &str) -> Option<AsrTranscribeSegment> {
    let trimmed = line.trim();
    if trimmed.is_empty() {
        return None;
    }
    // Format from sherpa-onnx-vad-with-offline-asr:
    // "%.3f -- %.3f: %s"
    let caps = vad_line_regex().captures(trimmed)?;
    let start_sec = caps.get(1)?.as_str().parse::<f64>().ok()?;
    let end_sec = caps.get(2)?.as_str().parse::<f64>().ok()?;
    let text = clean_asr_text(caps.get(3)?.as_str());
    if text.is_empty() {
        return None;
    }
    Some(AsrTranscribeSegment {
        start_sec,
        end_sec,
        text,
    })
}

pub fn format_timestamp(sec: f64) -> String {
    let total = sec.max(0.0).floor() as u64;
    let hours = total / 3600;
    let mins = (total % 3600) / 60;
    let secs = total % 60;
    if hours > 0 {
        format!("{:02}:{:02}:{:02}", hours, mins, secs)
    } else {
        format!("{:02}:{:02}", mins, secs)
    }
}

fn ends_with_punctuation(s: &str) -> bool {
    matches!(
        s.chars().last(),
        Some(
            '。' | '！'
                | '？'
                | '，'
                | '、'
                | '；'
                | '：'
                | '…'
                | '—'
                | '”'
                | '’'
                | '）'
                | '》'
                | '】'
                | '.'
                | '!'
                | '?'
                | ','
                | ';'
                | ':'
                | ')'
                | '"'
                | '\''
        )
    )
}

fn is_cjk_char(c: char) -> bool {
    matches!(
        c as u32,
        0x3400..=0x4DBF
            | 0x4E00..=0x9FFF
            | 0xF900..=0xFAFF
            | 0x3040..=0x30FF
            | 0xAC00..=0xD7AF
    )
}

pub fn format_segments_markdown(segments: &[AsrTranscribeSegment], output_format: &str) -> String {
    if segments.is_empty() {
        return String::new();
    }

    if output_format == "timestamps" {
        return segments
            .iter()
            .map(|seg| format!("[{}] {}", format_timestamp(seg.start_sec), seg.text))
            .collect::<Vec<_>>()
            .join("\n\n");
    }

    // Natural paragraphs: start a new paragraph on pauses > 2.2s or when current paragraph >= 140 chars
    let mut paragraphs: Vec<String> = Vec::new();
    let mut current = String::new();
    let mut prev_end: Option<f64> = None;

    for seg in segments {
        let gap = prev_end.map(|e| seg.start_sec - e).unwrap_or(0.0);
        let should_break =
            !current.is_empty() && (gap > 2.2 || current.chars().count() >= 140);

        if should_break {
            paragraphs.push(current.trim().to_string());
            current.clear();
        }

        if !current.is_empty() {
            let last_char = current.chars().last();
            let next_char = seg.text.chars().next();
            let last_is_ascii = last_char.map(|c| c.is_ascii_alphanumeric()).unwrap_or(false);
            let next_is_ascii = next_char.map(|c| c.is_ascii_alphanumeric()).unwrap_or(false);

            if !ends_with_punctuation(&current) {
                if last_char.map(is_cjk_char).unwrap_or(false)
                    || next_char.map(is_cjk_char).unwrap_or(false)
                {
                    if gap >= 0.45 {
                        current.push('，');
                    }
                } else if last_is_ascii && next_is_ascii {
                    if gap >= 0.7 {
                        current.push_str(", ");
                    } else {
                        current.push(' ');
                    }
                }
            } else if last_is_ascii && next_is_ascii {
                current.push(' ');
            } else if matches!(last_char, Some('.' | '!' | '?' | ',' | ';' | ':'))
                && next_is_ascii
            {
                current.push(' ');
            }
        }
        current.push_str(&seg.text);
        prev_end = Some(seg.end_sec);
    }

    if !current.trim().is_empty() {
        paragraphs.push(current.trim().to_string());
    }

    paragraphs.join("\n\n")
}

fn default_num_threads() -> u32 {
    std::thread::available_parallelism()
        .map(|n| (n.get() as u32).clamp(1, 6))
        .unwrap_or(4)
}

fn normalize_language(lang: Option<&str>) -> String {
    match lang.map(str::trim).unwrap_or("auto") {
        "zh" => "zh".to_string(),
        "en" => "en".to_string(),
        "yue" => "yue".to_string(),
        "ja" => "ja".to_string(),
        "ko" => "ko".to_string(),
        _ => "auto".to_string(),
    }
}

pub fn run_transcription<F>(
    asr_dir: &Path,
    req: &AsrTranscribeRequest,
    cancel_flag: Arc<AtomicBool>,
    on_progress: F,
) -> AppResult<AsrTranscribeResult>
where
    F: Fn(AsrTranscribeProgress),
{
    cancel_flag.store(false, Ordering::Relaxed);
    let started_at = Instant::now();

    let engine_bin = resolve_engine_path(asr_dir, req.custom_engine_path.as_deref()).ok_or_else(
        || AppError::Asr("尚未下载语音识别包，请先完成下载".to_string()),
    )?;
    let model_path = sense_voice_model_path(asr_dir);
    let tokens_path = sense_voice_tokens_path(asr_dir);
    let vad_path = silero_vad_path(asr_dir);

    if !model_path.is_file() || !tokens_path.is_file() || !vad_path.is_file() {
        return Err(AppError::Asr(
            "语音识别包不完整，请先重新下载".to_string(),
        ));
    }

    let input_path = PathBuf::from(&req.file_path);
    if !input_path.is_file() {
        return Err(AppError::InvalidInput("所选音视频文件不存在".to_string()));
    }

    let scene = AsrScenePreset::from_opt(req.scene.as_deref());
    let vad = vad_tuning_for_scene(scene);

    on_progress(AsrTranscribeProgress {
        stage: "decoding".to_string(),
        percent: 5.0,
        duration_sec: None,
        latest_segment: None,
        message: match scene {
            AsrScenePreset::Live => "正在解码并增强现场人声…".to_string(),
            AsrScenePreset::Noisy => "正在解码并优化远场人声…".to_string(),
            AsrScenePreset::Standard => "正在解码并预处理音频…".to_string(),
        },
    });

    let temp_wav = std::env::temp_dir().join(format!("linery-asr-{}.wav", Uuid::new_v4()));
    let _temp_guard = TempFileGuard(temp_wav.clone());

    let decoded = decode_to_wav_16k_mono(
        &input_path,
        &temp_wav,
        req.custom_ffmpeg_path.as_deref(),
        scene,
    )?;

    if cancel_flag.load(Ordering::Relaxed) {
        return Err(AppError::Asr("已取消转写".to_string()));
    }

    on_progress(AsrTranscribeProgress {
        stage: "transcribing".to_string(),
        percent: 10.0,
        duration_sec: Some(decoded.duration_sec),
        latest_segment: None,
        message: format!(
            "文件读取完成（时长 {}），正在本地转写…",
            format_timestamp(decoded.duration_sec)
        ),
    });

    let threads = req
        .num_threads
        .filter(|&n| n >= 1)
        .unwrap_or_else(default_num_threads)
        .clamp(1, 16);
    let language = normalize_language(req.language.as_deref());

    let mut cmd = Command::new(&engine_bin);
    cmd.arg(format!("--silero-vad-model={}", vad_path.display()))
        .arg(format!("--silero-vad-threshold={:.2}", vad.threshold))
        .arg(format!(
            "--silero-vad-min-silence-duration={:.2}",
            vad.min_silence_duration
        ))
        .arg(format!(
            "--silero-vad-min-speech-duration={:.2}",
            vad.min_speech_duration
        ))
        .arg(format!(
            "--silero-vad-max-speech-duration={:.1}",
            vad.max_speech_duration
        ))
        .arg(format!("--sense-voice-model={}", model_path.display()))
        .arg(format!("--tokens={}", tokens_path.display()))
        .arg("--sense-voice-use-itn=1")
        .arg(format!("--sense-voice-language={}", language))
        .arg(format!("--num-threads={}", threads))
        .arg(&temp_wav)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }

    let mut child = cmd
        .spawn()
        .map_err(|e| AppError::Asr(format!("启动本地识别引擎失败：{}", e)))?;

    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| AppError::Asr("无法读取识别引擎输出流".to_string()))?;
    let stderr = child.stderr.take();

    let stderr_handle = std::thread::spawn(move || {
        let mut buf = String::new();
        if let Some(err_stream) = stderr {
            let mut reader = BufReader::new(err_stream);
            let _ = std::io::Read::read_to_string(&mut reader, &mut buf);
        }
        buf
    });

    let mut segments: Vec<AsrTranscribeSegment> = Vec::new();
    let reader = BufReader::new(stdout);
    let duration_for_pct = decoded.duration_sec.max(0.1);

    for line_res in reader.lines() {
        if cancel_flag.load(Ordering::Relaxed) {
            let _ = child.kill();
            let _ = child.wait();
            return Err(AppError::Asr("已取消转写".to_string()));
        }

        let line = match line_res {
            Ok(l) => l,
            Err(_) => break,
        };

        if let Some(seg) = parse_vad_asr_line(&line) {
            let pct = (10.0 + (seg.end_sec / duration_for_pct) * 89.0).clamp(10.0, 99.0);
            segments.push(seg.clone());
            on_progress(AsrTranscribeProgress {
                stage: "transcribing".to_string(),
                percent: pct,
                duration_sec: Some(decoded.duration_sec),
                latest_segment: Some(seg),
                message: format!("已识别 {} 段语音…", segments.len()),
            });
        }
    }

    if cancel_flag.load(Ordering::Relaxed) {
        let _ = child.kill();
        let _ = child.wait();
        return Err(AppError::Asr("已取消转写".to_string()));
    }

    let status = child
        .wait()
        .map_err(|e| AppError::Asr(format!("等待识别引擎退出失败：{}", e)))?;
    let stderr_text = stderr_handle.join().unwrap_or_default();

    if !status.success() {
        let tail = stderr_text
            .lines()
            .rev()
            .find(|l| !l.trim().is_empty())
            .unwrap_or("引擎异常退出");
        return Err(AppError::Asr(format!("本地识别引擎运行失败：{}", tail)));
    }

    let output_format = req
        .output_format
        .as_deref()
        .unwrap_or("paragraphs");
    let markdown = format_segments_markdown(&segments, output_format);
    let elapsed_sec = started_at.elapsed().as_secs_f64();

    on_progress(AsrTranscribeProgress {
        stage: "done".to_string(),
        percent: 100.0,
        duration_sec: Some(decoded.duration_sec),
        latest_segment: None,
        message: format!("转写完成，共 {} 段", segments.len()),
    });

    Ok(AsrTranscribeResult {
        markdown,
        segments,
        duration_sec: decoded.duration_sec,
        elapsed_sec,
        decoder_used: decoded.decoder_used,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_parse_vad_asr_line() {
        let seg = parse_vad_asr_line("0.320 -- 3.840: 大家好，欢迎来到今天的分享。").unwrap();
        assert!((seg.start_sec - 0.32).abs() < 1e-6);
        assert!((seg.end_sec - 3.84).abs() < 1e-6);
        assert_eq!(seg.text, "大家好，欢迎来到今天的分享。");

        let with_colon = parse_vad_asr_line("12.500 -- 15.000: 时间：10:30 开始").unwrap();
        assert_eq!(with_colon.text, "时间：10:30 开始");

        let with_tags = parse_vad_asr_line(
            "20.000 -- 23.500: <|zh|><|HAPPY|><|Applause|><|withitn|>谢谢大家的掌声！",
        )
        .unwrap();
        assert_eq!(with_tags.text, "谢谢大家的掌声！");

        assert!(parse_vad_asr_line("25.000 -- 26.000: <|Applause|><|Laughter|>").is_none());
        assert!(parse_vad_asr_line("Creating recognizer ...").is_none());
        assert!(parse_vad_asr_line("   ").is_none());
    }

    #[test]
    fn test_format_timestamp() {
        assert_eq!(format_timestamp(0.0), "00:00");
        assert_eq!(format_timestamp(65.8), "01:05");
        assert_eq!(format_timestamp(3661.2), "01:01:01");
    }

    #[test]
    fn test_format_segments_markdown_modes() {
        let segs = vec![
            AsrTranscribeSegment {
                start_sec: 0.5,
                end_sec: 3.0,
                text: "第一句话。".to_string(),
            },
            AsrTranscribeSegment {
                start_sec: 3.6,
                end_sec: 6.0,
                text: "紧接着第二句话。".to_string(),
            },
            AsrTranscribeSegment {
                start_sec: 10.5,
                end_sec: 13.0,
                text: "停顿较长后的新段落。".to_string(),
            },
        ];

        let ts = format_segments_markdown(&segs, "timestamps");
        assert_eq!(
            ts,
            "[00:00] 第一句话。\n\n[00:03] 紧接着第二句话。\n\n[00:10] 停顿较长后的新段落。"
        );

        let para = format_segments_markdown(&segs, "paragraphs");
        assert_eq!(
            para,
            "第一句话。紧接着第二句话。\n\n停顿较长后的新段落。"
        );
    }

    #[test]
    fn test_format_segments_inserts_comma_between_unpunctuated_cjk_segments() {
        let segs = vec![
            AsrTranscribeSegment {
                start_sec: 0.0,
                end_sec: 2.0,
                text: "今天现场来了很多朋友".to_string(),
            },
            AsrTranscribeSegment {
                start_sec: 2.8,
                end_sec: 5.0,
                text: "特别感谢大家".to_string(),
            },
        ];
        assert_eq!(
            format_segments_markdown(&segs, "paragraphs"),
            "今天现场来了很多朋友，特别感谢大家"
        );
    }

    #[test]
    fn test_vad_tuning_presets() {
        let std_cfg = vad_tuning_for_scene(AsrScenePreset::Standard);
        let live_cfg = vad_tuning_for_scene(AsrScenePreset::Live);
        let noisy_cfg = vad_tuning_for_scene(AsrScenePreset::Noisy);

        assert!(std_cfg.threshold < live_cfg.threshold);
        assert!(live_cfg.threshold < noisy_cfg.threshold);
        assert!(live_cfg.max_speech_duration <= 15.0);
    }
}
