use serde::Serialize;
use thiserror::Error;

#[derive(Debug, Error)]
pub enum AppError {
    #[error("文件读写失败：{0}")]
    Io(#[from] std::io::Error),

    #[error("本地数据读取失败：{0}")]
    Db(#[from] rusqlite::Error),

    #[error("压缩包解析失败：{0}")]
    Zip(#[from] zip::result::ZipError),

    #[error("网络请求失败：{0}")]
    Http(#[from] reqwest::Error),

    #[error("数据解析失败：{0}")]
    Json(#[from] serde_json::Error),

    #[error("导出失败：{0}")]
    Pandoc(String),

    #[error("语音转写失败：{0}")]
    Asr(String),

    #[error("{0}")]
    Updater(String),

    #[error("授权验证失败：{0}")]
    McpAuth(String),

    #[error("同步通信失败：{0}")]
    McpProtocol(String),

    #[error("文档冲突：{0}")]
    Conflict(String),

    #[error("参数无效：{0}")]
    InvalidInput(String),

    #[error("内部错误：{0}")]
    Internal(String),
}

#[derive(Debug, Serialize)]
struct SerializedError {
    code: &'static str,
    message: String,
}

impl Serialize for AppError {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: serde::Serializer,
    {
        let code = match self {
            AppError::Io(_) => "IO_ERROR",
            AppError::Db(_) => "DB_ERROR",
            AppError::Zip(_) => "ZIP_ERROR",
            AppError::Http(_) => "HTTP_ERROR",
            AppError::Json(_) => "JSON_ERROR",
            AppError::Pandoc(_) => "PANDOC_ERROR",
            AppError::Asr(_) => "ASR_ERROR",
            AppError::Updater(_) => "UPDATER_ERROR",
            AppError::McpAuth(_) => "MCP_AUTH_ERROR",
            AppError::McpProtocol(_) => "MCP_PROTOCOL_ERROR",
            AppError::Conflict(_) => "CONFLICT",
            AppError::InvalidInput(_) => "INVALID_INPUT",
            AppError::Internal(_) => "INTERNAL_ERROR",
        };
        let payload = SerializedError {
            code,
            message: self.to_string(),
        };
        payload.serialize(serializer)
    }
}

pub type AppResult<T> = Result<T, AppError>;
