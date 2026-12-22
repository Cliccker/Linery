pub mod assets;
pub mod audio;
pub mod transcribe;

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AsrAssetItemStatus {
    pub id: String,
    pub name: String,
    pub ready: bool,
    pub size_bytes: u64,
    pub path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AsrStatus {
    pub ready: bool,
    pub engine_ready: bool,
    pub model_ready: bool,
    pub vad_ready: bool,
    pub total_bytes: u64,
    pub storage_dir: String,
    pub engine_path: Option<String>,
    pub ffmpeg_available: bool,
    pub ffmpeg_path: Option<String>,
    pub items: Vec<AsrAssetItemStatus>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AsrDownloadProgress {
    pub stage: String,
    pub item_id: String,
    pub item_name: String,
    pub item_index: usize,
    pub item_total: usize,
    pub downloaded_bytes: u64,
    pub total_bytes: Option<u64>,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AsrTranscribeRequest {
    pub file_path: String,
    pub language: Option<String>,
    pub output_format: Option<String>,
    pub scene: Option<String>,
    pub num_threads: Option<u32>,
    pub custom_engine_path: Option<String>,
    pub custom_ffmpeg_path: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AsrTranscribeSegment {
    pub start_sec: f64,
    pub end_sec: f64,
    pub text: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AsrTranscribeProgress {
    pub stage: String,
    pub percent: f64,
    pub duration_sec: Option<f64>,
    pub latest_segment: Option<AsrTranscribeSegment>,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AsrTranscribeResult {
    pub markdown: String,
    pub segments: Vec<AsrTranscribeSegment>,
    pub duration_sec: f64,
    pub elapsed_sec: f64,
    pub decoder_used: String,
}
