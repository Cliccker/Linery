use std::fs::File;
use std::path::{Path, PathBuf};
use std::process::Command;

use hound::{SampleFormat, WavSpec, WavWriter};
use symphonia::core::audio::SampleBuffer;
use symphonia::core::codecs::{DecoderOptions, CODEC_TYPE_NULL};
use symphonia::core::errors::Error as SymphoniaError;
use symphonia::core::formats::FormatOptions;
use symphonia::core::io::MediaSourceStream;
use symphonia::core::meta::MetadataOptions;
use symphonia::core::probe::Hint;

use crate::error::{AppError, AppResult};

pub const TARGET_SAMPLE_RATE: u32 = 16_000;

#[derive(Debug, Clone)]
pub struct DecodedAudioInfo {
    pub duration_sec: f64,
    pub decoder_used: String,
}

fn candidate_ffmpeg_paths(custom_path: Option<&str>) -> Vec<PathBuf> {
    let mut list = Vec::new();
    if let Some(p) = custom_path.map(str::trim).filter(|s| !s.is_empty()) {
        list.push(PathBuf::from(p));
    }
    list.push(PathBuf::from("ffmpeg"));
    if cfg!(target_os = "macos") {
        list.push(PathBuf::from("/opt/homebrew/bin/ffmpeg"));
        list.push(PathBuf::from("/usr/local/bin/ffmpeg"));
    }
    list
}

fn configure_hidden_command(cmd: &mut Command) {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = cmd;
    }
}

pub fn detect_ffmpeg(custom_path: Option<&str>) -> Option<PathBuf> {
    for candidate in candidate_ffmpeg_paths(custom_path) {
        let mut cmd = Command::new(&candidate);
        cmd.arg("-version");
        configure_hidden_command(&mut cmd);
        if let Ok(output) = cmd.output() {
            if output.status.success() {
                return Some(candidate);
            }
        }
    }
    None
}

struct LinearResampler {
    src_rate: f64,
    dst_rate: f64,
    step: f64,
    pos: f64,
    prev_sample: f32,
    has_prev: bool,
}

impl LinearResampler {
    fn new(src_rate: u32, dst_rate: u32) -> Self {
        let s = src_rate.max(1) as f64;
        let d = dst_rate.max(1) as f64;
        Self {
            src_rate: s,
            dst_rate: d,
            step: s / d,
            pos: 0.0,
            prev_sample: 0.0,
            has_prev: false,
        }
    }

    fn process(&mut self, input: &[f32], output: &mut Vec<f32>) {
        if input.is_empty() {
            return;
        }
        if (self.src_rate - self.dst_rate).abs() < f64::EPSILON {
            output.extend_from_slice(input);
            return;
        }

        let len = input.len();
        while self.pos < len as f64 {
            let idx_floor = self.pos.floor() as isize;
            let frac = (self.pos - idx_floor as f64) as f32;
            let s0 = if idx_floor < 0 {
                if self.has_prev {
                    self.prev_sample
                } else {
                    input[0]
                }
            } else {
                input[idx_floor as usize]
            };
            let next_idx = idx_floor + 1;
            let s1 = if next_idx >= len as isize {
                break;
            } else if next_idx < 0 {
                self.prev_sample
            } else {
                input[next_idx as usize]
            };
            output.push(s0 + (s1 - s0) * frac);
            self.pos += self.step;
        }

        self.prev_sample = input[len - 1];
        self.has_prev = true;
        self.pos -= len as f64;
    }
}

pub fn decode_with_symphonia(input_path: &Path, output_wav_path: &Path) -> AppResult<f64> {
    let file = File::open(input_path)?;
    let mss = MediaSourceStream::new(Box::new(file), Default::default());

    let mut hint = Hint::new();
    if let Some(ext) = input_path.extension().and_then(|e| e.to_str()) {
        hint.with_extension(ext);
    }

    let probed = symphonia::default::get_probe()
        .format(
            &hint,
            mss,
            &FormatOptions::default(),
            &MetadataOptions::default(),
        )
        .map_err(|e| AppError::Asr(format!("内置解码器不支持该格式：{}", e)))?;

    let mut format = probed.format;
    let track = format
        .tracks()
        .iter()
        .find(|t| t.codec_params.codec != CODEC_TYPE_NULL)
        .ok_or_else(|| AppError::Asr("文件中未找到可解析的音轨".to_string()))?;

    let track_id = track.id;
    let mut decoder = symphonia::default::get_codecs()
        .make(&track.codec_params, &DecoderOptions::default())
        .map_err(|e| AppError::Asr(format!("无法初始化音频解码器：{}", e)))?;

    let spec = WavSpec {
        channels: 1,
        sample_rate: TARGET_SAMPLE_RATE,
        bits_per_sample: 16,
        sample_format: SampleFormat::Int,
    };
    let mut writer = WavWriter::create(output_wav_path, spec)
        .map_err(|e| AppError::Asr(format!("创建临时音频文件失败：{}", e)))?;

    let mut resampler: Option<LinearResampler> = None;
    let mut mono_buf: Vec<f32> = Vec::new();
    let mut out_buf: Vec<f32> = Vec::new();
    let mut total_out_samples: u64 = 0;

    loop {
        let packet = match format.next_packet() {
            Ok(pkt) => pkt,
            Err(SymphoniaError::IoError(ref e))
                if e.kind() == std::io::ErrorKind::UnexpectedEof =>
            {
                break;
            }
            Err(SymphoniaError::ResetRequired) => {
                decoder.reset();
                continue;
            }
            Err(e) => {
                return Err(AppError::Asr(format!("读取音频数据包失败：{}", e)));
            }
        };

        if packet.track_id() != track_id {
            continue;
        }

        let decoded = match decoder.decode(&packet) {
            Ok(d) => d,
            Err(SymphoniaError::DecodeError(_)) => continue,
            Err(SymphoniaError::IoError(ref e))
                if e.kind() == std::io::ErrorKind::UnexpectedEof =>
            {
                break;
            }
            Err(e) => return Err(AppError::Asr(format!("解码音频帧失败：{}", e))),
        };

        let buf_spec = *decoded.spec();
        let channels = buf_spec.channels.count().max(1);
        let src_rate = buf_spec.rate;

        let mut sample_buf = SampleBuffer::<f32>::new(decoded.capacity() as u64, buf_spec);
        sample_buf.copy_interleaved_ref(decoded);
        let samples = sample_buf.samples();

        mono_buf.clear();
        if channels == 1 {
            mono_buf.extend_from_slice(samples);
        } else {
            let inv_ch = 1.0 / channels as f32;
            for frame in samples.chunks_exact(channels) {
                let sum: f32 = frame.iter().copied().sum();
                mono_buf.push(sum * inv_ch);
            }
        }

        let rs = resampler.get_or_insert_with(|| LinearResampler::new(src_rate, TARGET_SAMPLE_RATE));
        out_buf.clear();
        rs.process(&mono_buf, &mut out_buf);

        for &s in &out_buf {
            let clamped = s.clamp(-1.0, 1.0);
            let i16_val = (clamped * i16::MAX as f32).round() as i16;
            writer
                .write_sample(i16_val)
                .map_err(|e| AppError::Asr(format!("写入临时音频数据失败：{}", e)))?;
        }
        total_out_samples = total_out_samples.saturating_add(out_buf.len() as u64);
    }

    writer
        .finalize()
        .map_err(|e| AppError::Asr(format!("完成临时音频写入失败：{}", e)))?;

    if total_out_samples == 0 {
        return Err(AppError::Asr("未从文件中提取到有效音频数据".to_string()));
    }

    Ok(total_out_samples as f64 / TARGET_SAMPLE_RATE as f64)
}

fn decode_with_ffmpeg(
    input_path: &Path,
    output_wav_path: &Path,
    ffmpeg_bin: &Path,
) -> AppResult<f64> {
    let mut cmd = Command::new(ffmpeg_bin);
    cmd.args(["-y", "-v", "error", "-i"])
        .arg(input_path)
        .args(["-vn", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le"])
        .arg(output_wav_path);
    configure_hidden_command(&mut cmd);

    let output = cmd
        .output()
        .map_err(|e| AppError::Asr(format!("启动 ffmpeg 失败：{}", e)))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(AppError::Asr(format!(
            "ffmpeg 提取音频失败：{}",
            stderr.trim()
        )));
    }

    let reader = hound::WavReader::open(output_wav_path)
        .map_err(|e| AppError::Asr(format!("读取转换后的音频失败：{}", e)))?;
    let spec = reader.spec();
    let samples = reader.duration() as f64;
    if samples <= 0.0 || spec.sample_rate == 0 {
        return Err(AppError::Asr("转换后的音频为空".to_string()));
    }
    Ok(samples / spec.sample_rate as f64)
}

pub fn decode_to_wav_16k_mono(
    input_path: &Path,
    output_wav_path: &Path,
    custom_ffmpeg_path: Option<&str>,
) -> AppResult<DecodedAudioInfo> {
    if !input_path.is_file() {
        return Err(AppError::InvalidInput("所选音视频文件不存在".to_string()));
    }

    match decode_with_symphonia(input_path, output_wav_path) {
        Ok(duration_sec) => Ok(DecodedAudioInfo {
            duration_sec,
            decoder_used: "builtin".to_string(),
        }),
        Err(builtin_err) => {
            let _ = std::fs::remove_file(output_wav_path);
            if let Some(ffmpeg_bin) = detect_ffmpeg(custom_ffmpeg_path) {
                let duration_sec = decode_with_ffmpeg(input_path, output_wav_path, &ffmpeg_bin)?;
                Ok(DecodedAudioInfo {
                    duration_sec,
                    decoder_used: "ffmpeg".to_string(),
                })
            } else {
                Err(AppError::Asr(format!(
                    "{}。当前内置解码器支持 MP3/WAV/M4A/FLAC/OGG/MP4/MOV/MKV，如需解析其他视频编码请安装 ffmpeg 并在插件设置中配置路径",
                    builtin_err
                )))
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::f32::consts::PI;
    use tempfile::tempdir;

    #[test]
    fn test_symphonia_decode_and_resample_stereo_44100_to_mono_16000() {
        let dir = tempdir().unwrap();
        let src_wav = dir.path().join("input.wav");
        let dst_wav = dir.path().join("output.wav");

        let src_spec = WavSpec {
            channels: 2,
            sample_rate: 44_100,
            bits_per_sample: 16,
            sample_format: SampleFormat::Int,
        };
        let mut writer = WavWriter::create(&src_wav, src_spec).unwrap();
        for i in 0..44_100 {
            let t = i as f32 / 44_100.0;
            let v = ((2.0 * PI * 440.0 * t).sin() * 0.5 * i16::MAX as f32) as i16;
            writer.write_sample(v).unwrap();
            writer.write_sample(v).unwrap();
        }
        writer.finalize().unwrap();

        let duration = decode_with_symphonia(&src_wav, &dst_wav).unwrap();
        assert!((duration - 1.0).abs() < 0.05, "duration was {}", duration);

        let reader = hound::WavReader::open(&dst_wav).unwrap();
        assert_eq!(reader.spec().channels, 1);
        assert_eq!(reader.spec().sample_rate, 16_000);
        assert_eq!(reader.spec().bits_per_sample, 16);
    }
}
