use std::f64::consts::{PI, SQRT_2};
use std::fs::File;
use std::path::{Path, PathBuf};
use std::process::Command;

use hound::{SampleFormat, WavSpec, WavWriter};
use rubato::{
    Resampler, SincFixedIn, SincInterpolationParameters, SincInterpolationType, WindowFunction,
};
use symphonia::core::audio::SampleBuffer;
use symphonia::core::codecs::{DecoderOptions, CODEC_TYPE_NULL};
use symphonia::core::errors::Error as SymphoniaError;
use symphonia::core::formats::FormatOptions;
use symphonia::core::io::MediaSourceStream;
use symphonia::core::meta::MetadataOptions;
use symphonia::core::probe::Hint;

use crate::error::{AppError, AppResult};

pub const TARGET_SAMPLE_RATE: u32 = 16_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AsrScenePreset {
    Standard,
    Live,
    Noisy,
}

impl AsrScenePreset {
    pub fn from_opt(scene: Option<&str>) -> Self {
        match scene.map(str::trim).unwrap_or("standard") {
            "live" => Self::Live,
            "noisy" => Self::Noisy,
            _ => Self::Standard,
        }
    }

    pub fn highpass_hz(self) -> f64 {
        match self {
            Self::Standard => 70.0,
            Self::Live => 95.0,
            Self::Noisy => 105.0,
        }
    }

    fn agc_params(self) -> AgcParams {
        match self {
            Self::Standard => AgcParams {
                target_rms: 0.125,     // ~ -18 dBFS
                noise_gate_rms: 0.004, // ~ -48 dBFS
                min_gain: 0.25,
                max_gain: 4.0, // +12 dB
                attack_coeff: 0.45,
                release_coeff: 0.06,
            },
            Self::Live => AgcParams {
                target_rms: 0.16,      // ~ -16 dBFS
                noise_gate_rms: 0.008, // ~ -42 dBFS (avoid pumping hall noise)
                min_gain: 0.15,        // tame sudden applause / shouts
                max_gain: 7.0,         // ~ +17 dB for soft stage dialogue
                attack_coeff: 0.60,    // fast attack on loud bursts
                release_coeff: 0.09,   // steady recovery after applause
            },
            Self::Noisy => AgcParams {
                target_rms: 0.15,      // ~ -16.5 dBFS
                noise_gate_rms: 0.010, // ~ -40 dBFS
                min_gain: 0.20,
                max_gain: 6.0, // ~ +15.5 dB
                attack_coeff: 0.50,
                release_coeff: 0.07,
            },
        }
    }

    fn ffmpeg_audio_filter(self) -> &'static str {
        match self {
            Self::Standard => "highpass=f=70,dynaudnorm=f=150:g=15:p=0.9:m=4:t=0.004",
            Self::Live => "highpass=f=95,dynaudnorm=f=150:g=15:p=0.9:m=7:t=0.008",
            Self::Noisy => "highpass=f=105,dynaudnorm=f=150:g=15:p=0.9:m=6:t=0.01",
        }
    }
}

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

/// Band-limited sinc resampler with built-in anti-aliasing low-pass filter.
struct AntiAliasedResampler {
    src_rate: u32,
    inner: Option<SincFixedIn<f32>>,
    pending: Vec<f32>,
}

impl AntiAliasedResampler {
    const CHUNK_SIZE: usize = 1024;

    fn new(src_rate: u32, dst_rate: u32) -> AppResult<Self> {
        let src_rate = src_rate.max(1);
        let dst_rate = dst_rate.max(1);
        if src_rate == dst_rate {
            return Ok(Self {
                src_rate,
                inner: None,
                pending: Vec::new(),
            });
        }

        let params = SincInterpolationParameters {
            sinc_len: 128,
            f_cutoff: 0.92,
            interpolation: SincInterpolationType::Linear,
            oversampling_factor: 128,
            window: WindowFunction::BlackmanHarris2,
        };
        let ratio = dst_rate as f64 / src_rate as f64;
        let resampler = SincFixedIn::<f32>::new(ratio, 1.1, params, Self::CHUNK_SIZE, 1)
            .map_err(|e| AppError::Asr(format!("初始化音频重采样器失败：{}", e)))?;

        Ok(Self {
            src_rate,
            inner: Some(resampler),
            pending: Vec::with_capacity(Self::CHUNK_SIZE * 2),
        })
    }

    fn src_rate(&self) -> u32 {
        self.src_rate
    }

    fn process(&mut self, input: &[f32], output: &mut Vec<f32>) -> AppResult<()> {
        if input.is_empty() {
            return Ok(());
        }
        let Some(resampler) = self.inner.as_mut() else {
            output.extend_from_slice(input);
            return Ok(());
        };

        self.pending.extend_from_slice(input);
        let mut offset = 0usize;
        while self.pending.len() - offset >= resampler.input_frames_next() {
            let needed = resampler.input_frames_next();
            let chunk = &self.pending[offset..offset + needed];
            let resampled = resampler
                .process(&[chunk], None)
                .map_err(|e| AppError::Asr(format!("音频重采样失败：{}", e)))?;
            if let Some(ch0) = resampled.first() {
                output.extend_from_slice(ch0);
            }
            offset += needed;
        }
        if offset > 0 {
            self.pending.drain(..offset);
        }
        Ok(())
    }

    fn finish(&mut self, output: &mut Vec<f32>) -> AppResult<()> {
        let Some(resampler) = self.inner.as_mut() else {
            return Ok(());
        };
        if self.pending.is_empty() {
            return Ok(());
        }
        let tail = std::mem::take(&mut self.pending);
        let resampled = resampler
            .process_partial(Some(&[tail.as_slice()]), None)
            .map_err(|e| AppError::Asr(format!("完成音频重采样失败：{}", e)))?;
        if let Some(ch0) = resampled.first() {
            output.extend_from_slice(ch0);
        }
        Ok(())
    }
}

/// 2nd-order Butterworth high-pass filter (Direct Form II Transposed)
/// Removes DC offset and sub-speech rumble (PA subwoofer, footsteps, mic thumps, AC hum).
struct BiquadHighPass {
    b0: f64,
    b1: f64,
    b2: f64,
    a1: f64,
    a2: f64,
    z1: f64,
    z2: f64,
}

impl BiquadHighPass {
    fn new(cutoff_hz: f64, sample_rate: f64) -> Self {
        let fc = cutoff_hz.clamp(10.0, sample_rate * 0.45);
        let w0 = 2.0 * PI * fc / sample_rate;
        let cos_w0 = w0.cos();
        let sin_w0 = w0.sin();
        let alpha = sin_w0 / SQRT_2; // Butterworth Q = 1 / sqrt(2)

        let a0 = 1.0 + alpha;
        let b0 = ((1.0 + cos_w0) * 0.5) / a0;
        let b1 = -(1.0 + cos_w0) / a0;
        let b2 = ((1.0 + cos_w0) * 0.5) / a0;
        let a1 = (-2.0 * cos_w0) / a0;
        let a2 = (1.0 - alpha) / a0;

        Self {
            b0,
            b1,
            b2,
            a1,
            a2,
            z1: 0.0,
            z2: 0.0,
        }
    }

    #[inline]
    fn process_sample(&mut self, x: f32) -> f32 {
        let x64 = x as f64;
        let y = self.b0 * x64 + self.z1;
        self.z1 = self.b1 * x64 - self.a1 * y + self.z2;
        self.z2 = self.b2 * x64 - self.a2 * y;
        y as f32
    }
}

#[derive(Debug, Clone, Copy)]
struct AgcParams {
    target_rms: f32,
    noise_gate_rms: f32,
    min_gain: f32,
    max_gain: f32,
    attack_coeff: f32,
    release_coeff: f32,
}

#[inline]
fn soft_limit(x: f32) -> f32 {
    const KNEE: f32 = 0.88;
    const HEADROOM: f32 = 0.11;
    let abs_x = x.abs();
    if abs_x <= KNEE {
        x
    } else {
        let excess = (abs_x - KNEE) / HEADROOM;
        x.signum() * (KNEE + HEADROOM * excess.tanh())
    }
}

/// Frame-based speech preprocessor: high-pass filter + noise-gated dynamic gain control + soft limiter.
/// Designed for recordings with wide dynamic range (e.g. live performances with soft speech and loud applause).
struct SpeechPreprocessor {
    hp: BiquadHighPass,
    params: AgcParams,
    frame_size: usize,
    frame_buf: Vec<f32>,
    current_gain: f32,
}

impl SpeechPreprocessor {
    fn new(preset: AsrScenePreset, sample_rate: u32) -> Self {
        let frame_size = ((sample_rate as usize) / 50).max(64); // 20 ms frames (320 samples @ 16 kHz)
        Self {
            hp: BiquadHighPass::new(preset.highpass_hz(), sample_rate as f64),
            params: preset.agc_params(),
            frame_size,
            frame_buf: Vec::with_capacity(frame_size * 2),
            current_gain: 1.0,
        }
    }

    fn process(&mut self, input: &[f32], output: &mut Vec<f32>) {
        for &s in input {
            let filtered = self.hp.process_sample(s);
            self.frame_buf.push(filtered);
            if self.frame_buf.len() >= self.frame_size {
                self.flush_frame(output);
            }
        }
    }

    fn finish(&mut self, output: &mut Vec<f32>) {
        if !self.frame_buf.is_empty() {
            self.flush_frame(output);
        }
    }

    fn flush_frame(&mut self, output: &mut Vec<f32>) {
        let n = self.frame_buf.len();
        if n == 0 {
            return;
        }

        let mut sum_sq = 0.0f64;
        let mut peak = 0.0f32;
        for &s in &self.frame_buf {
            let a = s.abs();
            if a > peak {
                peak = a;
            }
            sum_sq += (s as f64) * (s as f64);
        }
        let rms = (sum_sq / n as f64).sqrt() as f32;

        let desired_gain = if rms < self.params.noise_gate_rms {
            // Below noise floor: never amplify silence/room hiss; still protect against sharp pops.
            if peak > 0.85 {
                (0.85 / peak).clamp(self.params.min_gain, 1.0)
            } else {
                1.0
            }
        } else {
            let rms_gain = (self.params.target_rms / rms)
                .clamp(self.params.min_gain, self.params.max_gain);
            let peak_cap = if peak > 1e-6 {
                0.92 / peak
            } else {
                self.params.max_gain
            };
            rms_gain
                .min(peak_cap)
                .clamp(self.params.min_gain, self.params.max_gain)
        };

        let coeff = if desired_gain < self.current_gain {
            self.params.attack_coeff
        } else {
            self.params.release_coeff
        };
        let next_gain = self.current_gain + coeff * (desired_gain - self.current_gain);
        let start_gain = self.current_gain;
        let inv_n = 1.0 / n as f32;

        output.reserve(n);
        for (i, &s) in self.frame_buf.iter().enumerate() {
            let t = (i as f32 + 1.0) * inv_n;
            let g = start_gain + (next_gain - start_gain) * t;
            output.push(soft_limit(s * g));
        }

        self.current_gain = next_gain;
        self.frame_buf.clear();
    }
}

fn write_f32_samples(
    writer: &mut WavWriter<std::io::BufWriter<File>>,
    samples: &[f32],
) -> AppResult<u64> {
    for &s in samples {
        let clamped = s.clamp(-1.0, 1.0);
        let i16_val = (clamped * i16::MAX as f32).round() as i16;
        writer
            .write_sample(i16_val)
            .map_err(|e| AppError::Asr(format!("写入临时音频数据失败：{}", e)))?;
    }
    Ok(samples.len() as u64)
}

pub fn decode_with_symphonia(
    input_path: &Path,
    output_wav_path: &Path,
    preset: AsrScenePreset,
) -> AppResult<f64> {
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

    let mut resampler: Option<AntiAliasedResampler> = None;
    let mut preprocessor = SpeechPreprocessor::new(preset, TARGET_SAMPLE_RATE);
    let mut mono_buf: Vec<f32> = Vec::new();
    let mut resampled_buf: Vec<f32> = Vec::new();
    let mut processed_buf: Vec<f32> = Vec::new();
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

        let needs_new = resampler
            .as_ref()
            .map(|r| r.src_rate() != src_rate)
            .unwrap_or(true);
        if needs_new {
            if let Some(mut old) = resampler.take() {
                resampled_buf.clear();
                old.finish(&mut resampled_buf)?;
                processed_buf.clear();
                preprocessor.process(&resampled_buf, &mut processed_buf);
                total_out_samples = total_out_samples
                    .saturating_add(write_f32_samples(&mut writer, &processed_buf)?);
            }
            resampler = Some(AntiAliasedResampler::new(src_rate, TARGET_SAMPLE_RATE)?);
        }

        resampled_buf.clear();
        if let Some(rs) = resampler.as_mut() {
            rs.process(&mono_buf, &mut resampled_buf)?;
        }

        processed_buf.clear();
        preprocessor.process(&resampled_buf, &mut processed_buf);
        total_out_samples =
            total_out_samples.saturating_add(write_f32_samples(&mut writer, &processed_buf)?);
    }

    // Flush resampler and preprocessor tails
    if let Some(mut rs) = resampler.take() {
        resampled_buf.clear();
        rs.finish(&mut resampled_buf)?;
        processed_buf.clear();
        preprocessor.process(&resampled_buf, &mut processed_buf);
        total_out_samples =
            total_out_samples.saturating_add(write_f32_samples(&mut writer, &processed_buf)?);
    }
    processed_buf.clear();
    preprocessor.finish(&mut processed_buf);
    total_out_samples =
        total_out_samples.saturating_add(write_f32_samples(&mut writer, &processed_buf)?);

    writer
        .finalize()
        .map_err(|e| AppError::Asr(format!("完成临时音频写入失败：{}", e)))?;

    if total_out_samples == 0 {
        return Err(AppError::Asr("未从文件中提取到有效音频数据".to_string()));
    }

    Ok(total_out_samples as f64 / TARGET_SAMPLE_RATE as f64)
}

fn run_ffmpeg_decode(
    input_path: &Path,
    output_wav_path: &Path,
    ffmpeg_bin: &Path,
    audio_filter: Option<&str>,
) -> AppResult<()> {
    let mut cmd = Command::new(ffmpeg_bin);
    cmd.args(["-y", "-v", "error", "-i"])
        .arg(input_path)
        .args(["-vn", "-ac", "1", "-ar", "16000"]);
    if let Some(af) = audio_filter {
        cmd.args(["-af", af]);
    }
    cmd.args(["-c:a", "pcm_s16le"]).arg(output_wav_path);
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
    Ok(())
}

fn decode_with_ffmpeg(
    input_path: &Path,
    output_wav_path: &Path,
    ffmpeg_bin: &Path,
    preset: AsrScenePreset,
) -> AppResult<f64> {
    let af = preset.ffmpeg_audio_filter();
    if run_ffmpeg_decode(input_path, output_wav_path, ffmpeg_bin, Some(af)).is_err() {
        let _ = std::fs::remove_file(output_wav_path);
        run_ffmpeg_decode(input_path, output_wav_path, ffmpeg_bin, None)?;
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
    preset: AsrScenePreset,
) -> AppResult<DecodedAudioInfo> {
    if !input_path.is_file() {
        return Err(AppError::InvalidInput("所选音视频文件不存在".to_string()));
    }

    match decode_with_symphonia(input_path, output_wav_path, preset) {
        Ok(duration_sec) => Ok(DecodedAudioInfo {
            duration_sec,
            decoder_used: "builtin".to_string(),
        }),
        Err(_) => {
            let _ = std::fs::remove_file(output_wav_path);
            if let Some(ffmpeg_bin) = detect_ffmpeg(custom_ffmpeg_path) {
                let duration_sec =
                    decode_with_ffmpeg(input_path, output_wav_path, &ffmpeg_bin, preset)?;
                Ok(DecodedAudioInfo {
                    duration_sec,
                    decoder_used: "ffmpeg".to_string(),
                })
            } else {
                Err(AppError::Asr(
                    "暂不支持该音视频文件的编码格式，建议转换为常见格式（如 MP4、MP3、M4A、WAV）后重试"
                        .to_string(),
                ))
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::f32::consts::PI as PI32;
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
            let v = ((2.0 * PI32 * 440.0 * t).sin() * 0.5 * i16::MAX as f32) as i16;
            writer.write_sample(v).unwrap();
            writer.write_sample(v).unwrap();
        }
        writer.finalize().unwrap();

        let duration =
            decode_with_symphonia(&src_wav, &dst_wav, AsrScenePreset::Standard).unwrap();
        assert!((duration - 1.0).abs() < 0.08, "duration was {}", duration);

        let reader = hound::WavReader::open(&dst_wav).unwrap();
        assert_eq!(reader.spec().channels, 1);
        assert_eq!(reader.spec().sample_rate, 16_000);
        assert_eq!(reader.spec().bits_per_sample, 16);
    }

    #[test]
    fn test_anti_aliasing_suppresses_above_nyquist_tone() {
        // A 12 kHz tone sampled at 48 kHz must be heavily attenuated when downsampled to 16 kHz
        // (Nyquist = 8 kHz). Naive linear resampling would fold it to 4 kHz with high amplitude.
        let mut rs = AntiAliasedResampler::new(48_000, 16_000).unwrap();
        let mut input = Vec::with_capacity(48_000);
        for i in 0..48_000 {
            let t = i as f32 / 48_000.0;
            input.push((2.0 * PI32 * 12_000.0 * t).sin() * 0.8);
        }
        let mut output = Vec::new();
        rs.process(&input, &mut output).unwrap();
        rs.finish(&mut output).unwrap();

        // Ignore brief edge transient (first/last 200 samples)
        let mid = &output[200..output.len() - 200];
        let rms = (mid.iter().map(|&x| (x as f64) * (x as f64)).sum::<f64>() / mid.len() as f64)
            .sqrt();
        assert!(
            rms < 0.01,
            "12 kHz tone should be strongly attenuated (<0.01 RMS), got {}",
            rms
        );
    }

    #[test]
    fn test_live_preprocessor_boosts_soft_speech_and_tames_loud_burst_without_pumping_silence() {
        let mut pre = SpeechPreprocessor::new(AsrScenePreset::Live, 16_000);

        // Segment 1: 0.5s very quiet room noise (-54 dBFS)
        let mut samples = Vec::new();
        for i in 0..8_000 {
            let t = i as f32 / 16_000.0;
            samples.push((2.0 * PI32 * 500.0 * t).sin() * 0.002);
        }
        // Segment 2: 1.0s soft stage speech (-30 dBFS, ~0.03 RMS)
        for i in 0..16_000 {
            let t = i as f32 / 16_000.0;
            samples.push((2.0 * PI32 * 400.0 * t).sin() * 0.04);
        }
        // Segment 3: 0.5s loud applause / burst (0.95 amplitude)
        for i in 0..8_000 {
            let t = i as f32 / 16_000.0;
            samples.push((2.0 * PI32 * 1200.0 * t).sin() * 0.95);
        }

        let mut out = Vec::new();
        pre.process(&samples, &mut out);
        pre.finish(&mut out);

        let rms_of = |slice: &[f32]| -> f32 {
            (slice.iter().map(|&x| (x as f64).powi(2)).sum::<f64>() / slice.len() as f64).sqrt()
                as f32
        };

        let silence_rms = rms_of(&out[1_600..7_500]);
        let soft_speech_rms = rms_of(&out[16_000..23_500]);
        let burst_peak = out[24_000..]
            .iter()
            .fold(0.0f32, |acc, &x| acc.max(x.abs()));

        assert!(
            silence_rms < 0.01,
            "silence should not be pumped, got {}",
            silence_rms
        );
        assert!(
            soft_speech_rms > 0.09,
            "soft stage speech should be boosted (>0.09 RMS), got {}",
            soft_speech_rms
        );
        assert!(
            burst_peak <= 0.995,
            "loud burst should be safely limited, got {}",
            burst_peak
        );
    }

    #[test]
    fn test_highpass_attenuates_low_rumble_and_preserves_voice() {
        let mut hp = BiquadHighPass::new(95.0, 16_000.0);
        let mut rumble_out = Vec::new();
        for i in 0..16_000 {
            let t = i as f32 / 16_000.0;
            rumble_out.push(hp.process_sample((2.0 * PI32 * 30.0 * t).sin()));
        }
        let rumble_rms = (rumble_out[4_000..]
            .iter()
            .map(|&x| (x as f64).powi(2))
            .sum::<f64>()
            / 12_000.0)
            .sqrt();
        assert!(
            rumble_rms < 0.12,
            "30 Hz stage rumble should be strongly attenuated, got {}",
            rumble_rms
        );

        let mut hp2 = BiquadHighPass::new(95.0, 16_000.0);
        let mut voice_out = Vec::new();
        for i in 0..16_000 {
            let t = i as f32 / 16_000.0;
            voice_out.push(hp2.process_sample((2.0 * PI32 * 600.0 * t).sin()));
        }
        let voice_rms = (voice_out[4_000..]
            .iter()
            .map(|&x| (x as f64).powi(2))
            .sum::<f64>()
            / 12_000.0)
            .sqrt();
        assert!(
            voice_rms > 0.65,
            "600 Hz vocal fundamental should pass cleanly, got {}",
            voice_rms
        );
    }
}
