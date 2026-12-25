use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;

use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
use rand::RngCore;
use reqwest::header::{ACCEPT, AUTHORIZATION, CONTENT_TYPE};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;
use url::Url;

use crate::error::{AppError, AppResult};

pub const DEFAULT_FLOMO_MCP_URL: &str = "https://flomoapp.com/mcp";
const KEYRING_SERVICE: &str = "com.linery.writer";
const LEGACY_KEYRING_SERVICE: &str = "com.fullhouse.writer";
const KEYRING_ACCOUNT_TOKEN: &str = "flomo_mcp_token";
const KEYRING_ACCOUNT_REFRESH_TOKEN: &str = "flomo_mcp_refresh_token";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OAuthTokenBundle {
    pub access_token: String,
    pub refresh_token: Option<String>,
    pub expires_at_unix: Option<i64>,
    pub token_endpoint: String,
    pub client_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpToolInfo {
    pub name: String,
    pub description: Option<String>,
    pub input_schema: Option<Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpConnectionTestResult {
    pub connected: bool,
    pub endpoint: String,
    pub server_name: Option<String>,
    pub server_version: Option<String>,
    pub tools: Vec<McpToolInfo>,
}

/// Internal helper for secret persistence & legacy cleanup (testable without touching OS keyring).
fn save_secret_with_ops(
    secret: &str,
    mut set_primary: impl FnMut(&str) -> Result<(), String>,
    mut get_primary: impl FnMut() -> Result<String, String>,
    mut delete_primary: impl FnMut(),
    mut delete_legacy: impl FnMut(),
) -> Result<(), String> {
    let trimmed = secret.trim();
    if trimmed.is_empty() {
        delete_primary();
        delete_legacy();
        return Ok(());
    }
    set_primary(trimmed)?;
    // Verify the credential actually persisted and reads back identically
    match get_primary() {
        Ok(read_back) if read_back.trim() == trimmed => {
            // Best-effort cleanup of stale legacy entry so old migrated credentials cannot resurrect
            delete_legacy();
            Ok(())
        }
        Ok(_) => Err("keyring read-back mismatch".to_string()),
        Err(e) => Err(format!("keyring read-back failed: {}", e)),
    }
}

/// Store a secret in OS keyring if available, verifying read-back.
pub fn save_secret_secure(account: &str, secret: &str) -> Result<(), String> {
    let entry = keyring::Entry::new(KEYRING_SERVICE, account).map_err(|e| e.to_string())?;
    let legacy_entry = keyring::Entry::new(LEGACY_KEYRING_SERVICE, account).ok();
    save_secret_with_ops(
        secret,
        |val| entry.set_password(val).map_err(|e| e.to_string()),
        || entry.get_password().map_err(|e| e.to_string()),
        || {
            let _ = entry.delete_credential();
        },
        || {
            if let Some(ref legacy) = legacy_entry {
                let _ = legacy.delete_credential();
            }
        },
    )
}

pub fn load_secret_secure(account: &str) -> Option<String> {
    for service in [KEYRING_SERVICE, LEGACY_KEYRING_SERVICE] {
        if let Ok(entry) = keyring::Entry::new(service, account) {
            if let Some(secret) = entry
                .get_password()
                .ok()
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
            {
                return Some(secret);
            }
        }
    }
    None
}

/// Store access token in OS keyring if available.
pub fn save_token_secure(token: &str) -> Result<(), String> {
    save_secret_secure(KEYRING_ACCOUNT_TOKEN, token)
}

pub fn load_token_secure() -> Option<String> {
    load_secret_secure(KEYRING_ACCOUNT_TOKEN)
}

pub fn save_refresh_token_secure(token: &str) -> Result<(), String> {
    save_secret_secure(KEYRING_ACCOUNT_REFRESH_TOKEN, token)
}

pub fn load_refresh_token_secure() -> Option<String> {
    load_secret_secure(KEYRING_ACCOUNT_REFRESH_TOKEN)
}

pub struct McpStreamableClient {
    http: reqwest::Client,
    endpoint: String,
    bearer_token: Option<String>,
    session_id: Option<String>,
    next_id: AtomicU64,
}

impl McpStreamableClient {
    pub fn new(endpoint: impl Into<String>, bearer_token: Option<String>) -> AppResult<Self> {
        let http = reqwest::Client::builder()
            .timeout(Duration::from_secs(45))
            .user_agent(concat!("Linery-Writer/", env!("CARGO_PKG_VERSION")))
            .build()?;
        Ok(Self {
            http,
            endpoint: endpoint.into(),
            bearer_token: bearer_token
                .map(|t| t.trim().to_string())
                .filter(|t| !t.is_empty()),
            session_id: None,
            next_id: AtomicU64::new(1),
        })
    }

    pub async fn initialize(&mut self) -> AppResult<(Option<String>, Option<String>)> {
        let params = json!({
            "protocolVersion": "2025-03-26",
            "capabilities": {
                "tools": {}
            },
            "clientInfo": {
                "name": "Linery",
                "version": env!("CARGO_PKG_VERSION")
            }
        });

        let result = self.rpc_request("initialize", Some(params)).await?;
        let server_name = result
            .pointer("/serverInfo/name")
            .and_then(|v| v.as_str())
            .map(String::from);
        let server_version = result
            .pointer("/serverInfo/version")
            .and_then(|v| v.as_str())
            .map(String::from);

        // Best-effort initialized notification
        let _ = self.rpc_notify("notifications/initialized", None).await;

        Ok((server_name, server_version))
    }

    pub async fn list_tools(&mut self) -> AppResult<Vec<McpToolInfo>> {
        let result = self.rpc_request("tools/list", Some(json!({}))).await?;
        let tools_arr = result
            .get("tools")
            .and_then(|v| v.as_array())
            .cloned()
            .unwrap_or_default();

        let mut tools = Vec::new();
        for item in tools_arr {
            if let Some(name) = item.get("name").and_then(|v| v.as_str()) {
                tools.push(McpToolInfo {
                    name: name.to_string(),
                    description: item
                        .get("description")
                        .and_then(|v| v.as_str())
                        .map(String::from),
                    input_schema: item.get("inputSchema").cloned(),
                });
            }
        }
        Ok(tools)
    }

    pub async fn call_tool(&mut self, name: &str, arguments: Value) -> AppResult<Value> {
        self.rpc_request(
            "tools/call",
            Some(json!({
                "name": name,
                "arguments": arguments
            })),
        )
        .await
    }

    async fn rpc_notify(&mut self, method: &str, params: Option<Value>) -> AppResult<()> {
        let mut body = json!({
            "jsonrpc": "2.0",
            "method": method
        });
        if let Some(p) = params {
            body["params"] = p;
        }
        let mut req = self
            .http
            .post(&self.endpoint)
            .header(CONTENT_TYPE, "application/json")
            .header(ACCEPT, "application/json, text/event-stream");
        if let Some(tok) = &self.bearer_token {
            req = req.header(AUTHORIZATION, format!("Bearer {}", tok));
        }
        if let Some(sid) = &self.session_id {
            req = req.header("Mcp-Session-Id", sid);
        }
        let _ = req.json(&body).send().await?;
        Ok(())
    }

    async fn rpc_request(&mut self, method: &str, params: Option<Value>) -> AppResult<Value> {
        let id = self.next_id.fetch_add(1, Ordering::SeqCst);
        let mut body = json!({
            "jsonrpc": "2.0",
            "id": id,
            "method": method
        });
        if let Some(p) = params {
            body["params"] = p;
        }

        let mut req = self
            .http
            .post(&self.endpoint)
            .header(CONTENT_TYPE, "application/json")
            .header(ACCEPT, "application/json, text/event-stream");

        if let Some(tok) = &self.bearer_token {
            req = req.header(AUTHORIZATION, format!("Bearer {}", tok));
        }
        if let Some(sid) = &self.session_id {
            req = req.header("Mcp-Session-Id", sid);
        }

        let resp = req.json(&body).send().await?;
        let status = resp.status();

        if status.as_u16() == 401 || status.as_u16() == 403 {
            let detail = resp.text().await.unwrap_or_default();
            tracing::warn!(
                "flomo auth verification failed (HTTP {}): {}",
                status.as_u16(),
                detail.chars().take(200).collect::<String>()
            );
            return Err(AppError::McpAuth(
                "flomo 登录状态已失效，请重新授权或检查访问凭证".to_string(),
            ));
        }

        if let Some(sid) = resp
            .headers()
            .get("mcp-session-id")
            .and_then(|v| v.to_str().ok())
        {
            self.session_id = Some(sid.to_string());
        }

        let content_type = resp
            .headers()
            .get(CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .unwrap_or("")
            .to_ascii_lowercase();

        let text = resp.text().await?;
        if !status.is_success() {
            tracing::warn!(
                "flomo service returned error HTTP {}: {}",
                status.as_u16(),
                text.chars().take(300).collect::<String>()
            );
            return Err(AppError::McpProtocol(
                "无法连接 flomo 服务，请检查网络或服务地址后重试".to_string(),
            ));
        }

        let rpc_value = if content_type.contains("text/event-stream") || text.starts_with("event:") || text.starts_with("data:") {
            parse_sse_jsonrpc(&text, id)?
        } else {
            serde_json::from_str::<Value>(&text).map_err(|e| {
                tracing::warn!(
                    "failed to parse flomo service response: {} (snippet: {})",
                    e,
                    text.chars().take(200).collect::<String>()
                );
                AppError::McpProtocol("flomo 服务返回了无法识别的数据，请稍后重试".to_string())
            })?
        };

        if let Some(err) = rpc_value.get("error") {
            let msg = err
                .get("message")
                .and_then(|v| v.as_str())
                .unwrap_or("未知服务错误");
            tracing::warn!("flomo service JSON-RPC error: {}", msg);
            return Err(AppError::McpProtocol(
                "flomo 服务暂时无法处理当前请求，请稍后重试".to_string(),
            ));
        }

        rpc_value.get("result").cloned().ok_or_else(|| {
            AppError::McpProtocol("同步服务响应缺少有效结果".to_string())
        })
    }
}

/// Extract the matching JSON-RPC message from a `text/event-stream` response body.
fn parse_sse_jsonrpc(sse_body: &str, expected_id: u64) -> AppResult<Value> {
    let mut last_valid: Option<Value> = None;
    let mut data_buf = String::new();

    for line in sse_body.lines().chain(std::iter::once("")) {
        if let Some(rest) = line.strip_prefix("data:") {
            if !data_buf.is_empty() {
                data_buf.push('\n');
            }
            data_buf.push_str(rest.trim());
        } else if line.trim().is_empty() && !data_buf.is_empty() {
            if let Ok(val) = serde_json::from_str::<Value>(&data_buf) {
                if val.get("id").and_then(|v| v.as_u64()) == Some(expected_id) {
                    return Ok(val);
                }
                if val.get("result").is_some() || val.get("error").is_some() {
                    last_valid = Some(val);
                }
            }
            data_buf.clear();
        }
    }

    last_valid.ok_or_else(|| {
        AppError::McpProtocol("未能从同步服务响应流中解析出有效数据".to_string())
    })
}

/// Perform OAuth 2.1 + PKCE discovery & browser authorization for a Remote MCP server.
pub async fn run_oauth_pkce_flow(
    endpoint: &str,
    open_browser: impl FnOnce(&str) -> AppResult<()>,
) -> AppResult<OAuthTokenBundle> {
    let http = reqwest::Client::builder()
        .timeout(Duration::from_secs(30))
        .build()?;
    let base_url = Url::parse(endpoint).map_err(|e| {
        tracing::warn!("invalid flomo service URL: {}", e);
        AppError::InvalidInput("flomo 服务地址格式无效，请检查后重试".to_string())
    })?;
    let origin = format!(
        "{}://{}{}",
        base_url.scheme(),
        base_url.host_str().unwrap_or(""),
        base_url.port().map(|p| format!(":{}", p)).unwrap_or_default()
    );

    // 1. Discover protected resource metadata (RFC 9728) -> authorization server metadata (RFC 8414)
    let prm_url = format!("{}/.well-known/oauth-protected-resource", origin);
    let auth_server_origin = match http.get(&prm_url).send().await {
        Ok(r) if r.status().is_success() => {
            let v: Value = r.json().await.unwrap_or(Value::Null);
            v.get("authorization_servers")
                .and_then(|a| a.as_array())
                .and_then(|a| a.first())
                .and_then(|s| s.as_str())
                .map(|s| s.trim_end_matches('/').to_string())
                .unwrap_or_else(|| origin.clone())
        }
        _ => origin.clone(),
    };

    let as_meta_url = format!(
        "{}/.well-known/oauth-authorization-server",
        auth_server_origin
    );
    let as_meta: Value = http
        .get(&as_meta_url)
        .send()
        .await?
        .error_for_status()
        .map_err(|e| {
            tracing::warn!("flomo OAuth metadata discovery failed: {}", e);
            AppError::McpAuth("无法连接 flomo 服务，请检查网络或服务地址后重试".to_string())
        })?
        .json()
        .await?;

    let auth_endpoint = as_meta
        .get("authorization_endpoint")
        .and_then(|v| v.as_str())
        .ok_or_else(|| {
            tracing::warn!("flomo OAuth metadata missing authorization_endpoint");
            AppError::McpAuth("flomo 授权服务配置异常，请稍后重试或改用访问凭证连接".to_string())
        })?;
    let token_endpoint = as_meta
        .get("token_endpoint")
        .and_then(|v| v.as_str())
        .ok_or_else(|| {
            tracing::warn!("flomo OAuth metadata missing token_endpoint");
            AppError::McpAuth("flomo 授权服务配置异常，请稍后重试或改用访问凭证连接".to_string())
        })?;
    let reg_endpoint = as_meta
        .get("registration_endpoint")
        .and_then(|v| v.as_str());

    // 2. Bind local loopback callback server
    let listener = TcpListener::bind("127.0.0.1:0").await?;
    let port = listener.local_addr()?.port();
    let redirect_uri = format!("http://127.0.0.1:{}/callback", port);

    // 3. Dynamic Client Registration (RFC 7591)
    let client_id = if let Some(reg_url) = reg_endpoint {
        let reg_resp: Value = http
            .post(reg_url)
            .json(&json!({
                "client_name": "Linery Writer",
                "redirect_uris": [redirect_uri],
                "grant_types": ["authorization_code", "refresh_token"],
                "response_types": ["code"],
                "token_endpoint_auth_method": "none"
            }))
            .send()
            .await?
            .error_for_status()
            .map_err(|e| {
                tracing::warn!("flomo OAuth dynamic client registration failed: {}", e);
                AppError::McpAuth(
                    "无法向 flomo 服务注册授权客户端，请稍后重试或改用访问凭证连接".to_string(),
                )
            })?
            .json()
            .await?;
        reg_resp
            .get("client_id")
            .and_then(|v| v.as_str())
            .ok_or_else(|| {
                tracing::warn!("flomo OAuth dynamic client registration missing client_id");
                AppError::McpAuth("flomo 授权服务响应异常，请稍后重试或改用访问凭证连接".to_string())
            })?
            .to_string()
    } else {
        tracing::warn!("flomo OAuth server does not provide registration_endpoint");
        return Err(AppError::McpAuth(
            "当前 flomo 服务暂不支持浏览器快捷授权，请改用访问凭证连接".to_string(),
        ));
    };

    // 4. Generate PKCE verifier/challenge & state
    let mut verifier_bytes = [0u8; 32];
    rand::thread_rng().fill_bytes(&mut verifier_bytes);
    let code_verifier = URL_SAFE_NO_PAD.encode(verifier_bytes);
    let challenge_hash = Sha256::digest(code_verifier.as_bytes());
    let code_challenge = URL_SAFE_NO_PAD.encode(challenge_hash);

    let mut state_bytes = [0u8; 16];
    rand::thread_rng().fill_bytes(&mut state_bytes);
    let state = URL_SAFE_NO_PAD.encode(state_bytes);

    let mut authorize_url = Url::parse(auth_endpoint).map_err(|e| {
        tracing::warn!("invalid flomo authorization URL: {}", e);
        AppError::McpAuth("flomo 授权地址格式异常，请稍后重试或改用访问凭证连接".to_string())
    })?;
    authorize_url
        .query_pairs_mut()
        .append_pair("response_type", "code")
        .append_pair("client_id", &client_id)
        .append_pair("redirect_uri", &redirect_uri)
        .append_pair("code_challenge", &code_challenge)
        .append_pair("code_challenge_method", "S256")
        .append_pair("state", &state);

    open_browser(authorize_url.as_str())?;

    // 5. Wait up to 180s for callback
    let code = wait_for_oauth_callback(&listener, &state, Duration::from_secs(180)).await?;

    // 6. Exchange code for access token
    let token_resp: Value = http
        .post(token_endpoint)
        .form(&[
            ("grant_type", "authorization_code"),
            ("code", code.as_str()),
            ("redirect_uri", redirect_uri.as_str()),
            ("client_id", client_id.as_str()),
            ("code_verifier", code_verifier.as_str()),
        ])
        .send()
        .await?
        .error_for_status()
        .map_err(|e| {
            tracing::warn!("flomo OAuth token exchange failed: {}", e);
            AppError::McpAuth("flomo 授权凭证获取失败，请重新发起授权".to_string())
        })?
        .json()
        .await?;

    let access_token = token_resp
        .get("access_token")
        .and_then(|v| v.as_str())
        .ok_or_else(|| {
            tracing::warn!("flomo OAuth token response missing access_token");
            AppError::McpAuth("flomo 授权凭证无效，请重新发起授权".to_string())
        })?
        .to_string();

    let refresh_token = token_resp
        .get("refresh_token")
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    let expires_at_unix = token_resp
        .get("expires_in")
        .and_then(|v| v.as_i64())
        .map(|secs| chrono::Utc::now().timestamp() + secs);

    Ok(OAuthTokenBundle {
        access_token,
        refresh_token,
        expires_at_unix,
        token_endpoint: token_endpoint.to_string(),
        client_id,
    })
}

/// Refresh an expired OAuth 2.1 access token using the stored refresh token.
pub async fn refresh_oauth_token(
    token_endpoint: &str,
    client_id: &str,
    refresh_token: &str,
) -> AppResult<OAuthTokenBundle> {
    let http = reqwest::Client::builder()
        .timeout(Duration::from_secs(30))
        .build()?;

    let token_resp: Value = http
        .post(token_endpoint)
        .form(&[
            ("grant_type", "refresh_token"),
            ("refresh_token", refresh_token),
            ("client_id", client_id),
        ])
        .send()
        .await?
        .error_for_status()
        .map_err(|e| {
            tracing::warn!("flomo OAuth token refresh failed: {}", e);
            AppError::McpAuth("flomo 登录状态已失效，请重新授权".to_string())
        })?
        .json()
        .await?;

    let access_token = token_resp
        .get("access_token")
        .and_then(|v| v.as_str())
        .ok_or_else(|| {
            tracing::warn!("flomo OAuth refresh response missing access_token");
            AppError::McpAuth("flomo 登录状态已失效，请重新授权".to_string())
        })?
        .to_string();

    let next_refresh = token_resp
        .get("refresh_token")
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .or_else(|| Some(refresh_token.to_string()));

    let expires_at_unix = token_resp
        .get("expires_in")
        .and_then(|v| v.as_i64())
        .map(|secs| chrono::Utc::now().timestamp() + secs);

    Ok(OAuthTokenBundle {
        access_token,
        refresh_token: next_refresh,
        expires_at_unix,
        token_endpoint: token_endpoint.to_string(),
        client_id: client_id.to_string(),
    })
}

async fn wait_for_oauth_callback(
    listener: &TcpListener,
    expected_state: &str,
    timeout: Duration,
) -> AppResult<String> {
    const HTML_SUCCESS: &str = "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nConnection: close\r\n\r\n<!doctype html><html lang=\"zh-CN\"><head><meta charset=\"utf-8\"><title>授权成功 — Linery</title></head><body style='font-family:sans-serif;background:#FAF8F4;color:#23211E;display:flex;align-items:center;justify-content:center;height:100vh'><div><h2>授权成功</h2><p>可以关闭此页面，返回 Linery 继续使用。</p></div></body></html>";
    const HTML_FAILURE: &str = "HTTP/1.1 400 Bad Request\r\nContent-Type: text/html; charset=utf-8\r\nConnection: close\r\n\r\n<!doctype html><html lang=\"zh-CN\"><head><meta charset=\"utf-8\"><title>授权失败 — Linery</title></head><body style='font-family:sans-serif;background:#FAF8F4;color:#23211E;display:flex;align-items:center;justify-content:center;height:100vh'><div><h2>授权失败</h2><p>授权已被取消或校验未通过，请关闭此页面并返回 Linery 重试。</p></div></body></html>";
    const HTTP_NOT_FOUND: &str = "HTTP/1.1 404 Not Found\r\nContent-Type: text/plain; charset=utf-8\r\nConnection: close\r\n\r\nNot Found";

    let deadline = tokio::time::Instant::now() + timeout;
    let timeout_msg = || {
        AppError::McpAuth(format!(
            "等待浏览器授权超时（{} 秒），请重新发起授权",
            timeout.as_secs()
        ))
    };

    loop {
        let remaining = deadline.saturating_duration_since(tokio::time::Instant::now());
        if remaining.is_zero() {
            return Err(timeout_msg());
        }

        let (mut stream, _) = tokio::time::timeout(remaining, listener.accept())
            .await
            .map_err(|_| timeout_msg())??;

        let mut req_buf = vec![0u8; 4096];
        let read_remaining = deadline
            .saturating_duration_since(tokio::time::Instant::now())
            .min(Duration::from_secs(5));
        let n = match tokio::time::timeout(read_remaining, stream.read(&mut req_buf)).await {
            Ok(Ok(0)) | Ok(Err(_)) | Err(_) => continue,
            Ok(Ok(n)) => n,
        };

        let req_str = String::from_utf8_lossy(&req_buf[..n]);
        let req_line = req_str.lines().next().unwrap_or("");
        let path_and_query = req_line.split_whitespace().nth(1).unwrap_or("/");
        let Ok(callback_url) = Url::parse(&format!("http://127.0.0.1{}", path_and_query)) else {
            let _ = stream.write_all(HTTP_NOT_FOUND.as_bytes()).await;
            let _ = stream.shutdown().await;
            continue;
        };

        if callback_url.path() != "/callback" {
            let _ = stream.write_all(HTTP_NOT_FOUND.as_bytes()).await;
            let _ = stream.shutdown().await;
            continue;
        }

        let query_map: HashMap<String, String> = callback_url.query_pairs().into_owned().collect();

        if let Some(err) = query_map.get("error") {
            let _ = stream.write_all(HTML_FAILURE.as_bytes()).await;
            let _ = stream.shutdown().await;
            tracing::warn!("flomo OAuth callback returned error: {}", err);
            return Err(AppError::McpAuth(
                "flomo 授权已取消，如需同步可重新发起授权".to_string(),
            ));
        }

        if query_map.get("state").map(String::as_str) != Some(expected_state) {
            let _ = stream.write_all(HTML_FAILURE.as_bytes()).await;
            let _ = stream.shutdown().await;
            tracing::warn!("flomo OAuth callback state mismatch");
            return Err(AppError::McpAuth(
                "flomo 授权校验未通过，请重新发起授权".to_string(),
            ));
        }

        let Some(code) = query_map
            .get("code")
            .map(|c| c.trim().to_string())
            .filter(|c| !c.is_empty())
        else {
            let _ = stream.write_all(HTML_FAILURE.as_bytes()).await;
            let _ = stream.shutdown().await;
            tracing::warn!("flomo OAuth callback missing authorization code");
            return Err(AppError::McpAuth(
                "未收到完整的 flomo 授权确认信息，请重新发起授权".to_string(),
            ));
        };

        let _ = stream.write_all(HTML_SUCCESS.as_bytes()).await;
        let _ = stream.shutdown().await;
        return Ok(code);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;
    use tokio::net::TcpStream;

    async fn send_raw_http_request(addr: std::net::SocketAddr, req: &str) -> String {
        let mut stream = TcpStream::connect(addr).await.unwrap();
        stream.write_all(req.as_bytes()).await.unwrap();
        let mut resp = Vec::new();
        stream.read_to_end(&mut resp).await.unwrap();
        String::from_utf8_lossy(&resp).to_string()
    }

    #[tokio::test]
    async fn test_oauth_callback_ignores_preconnect_and_favicon_then_succeeds() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();

        let server = tokio::spawn(async move {
            wait_for_oauth_callback(&listener, "state_ok_123", Duration::from_secs(5)).await
        });

        // 1. 0-byte pre-connection closed immediately
        {
            let _preconnect = TcpStream::connect(addr).await.unwrap();
        }

        // 2. Non-/callback request (e.g. /favicon.ico) must receive 404 and keep waiting
        let fav_resp = send_raw_http_request(
            addr,
            "GET /favicon.ico HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n",
        )
        .await;
        assert!(fav_resp.starts_with("HTTP/1.1 404 Not Found"));

        // 3. Valid /callback must receive 200 OK with 授权成功 and return the code
        let ok_resp = send_raw_http_request(
            addr,
            "GET /callback?state=state_ok_123&code=auth_code_999 HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n",
        )
        .await;
        assert!(ok_resp.starts_with("HTTP/1.1 200 OK"));
        assert!(ok_resp.contains("授权成功"));

        let code = server.await.unwrap().unwrap();
        assert_eq!(code, "auth_code_999");
    }

    #[tokio::test]
    async fn test_oauth_callback_error_and_state_mismatch_return_failure_html() {
        // Case 1: error=access_denied
        {
            let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
            let addr = listener.local_addr().unwrap();
            let server = tokio::spawn(async move {
                wait_for_oauth_callback(&listener, "expected_state", Duration::from_secs(5)).await
            });

            let resp = send_raw_http_request(
                addr,
                "GET /callback?error=access_denied&state=expected_state HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n",
            )
            .await;
            assert!(resp.starts_with("HTTP/1.1 400 Bad Request"));
            assert!(resp.contains("授权失败"));
            assert!(!resp.contains("授权成功"));

            let err = server.await.unwrap().unwrap_err();
            let msg = err.to_string();
            assert!(msg.contains("授权已取消"));
            assert!(!msg.contains("OAuth"));
            assert!(!msg.contains("access_denied"));
        }

        // Case 2: mismatched state
        {
            let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
            let addr = listener.local_addr().unwrap();
            let server = tokio::spawn(async move {
                wait_for_oauth_callback(&listener, "expected_state", Duration::from_secs(5)).await
            });

            let resp = send_raw_http_request(
                addr,
                "GET /callback?state=wrong_state&code=abc HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n",
            )
            .await;
            assert!(resp.starts_with("HTTP/1.1 400 Bad Request"));
            assert!(resp.contains("授权失败"));
            assert!(!resp.contains("授权成功"));

            let err = server.await.unwrap().unwrap_err();
            let msg = err.to_string();
            assert!(msg.contains("授权校验未通过"));
            assert!(!msg.contains("OAuth"));
            assert!(!msg.contains("state"));
        }

        // Case 3: missing code
        {
            let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
            let addr = listener.local_addr().unwrap();
            let server = tokio::spawn(async move {
                wait_for_oauth_callback(&listener, "expected_state", Duration::from_secs(5)).await
            });

            let resp = send_raw_http_request(
                addr,
                "GET /callback?state=expected_state HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n",
            )
            .await;
            assert!(resp.starts_with("HTTP/1.1 400 Bad Request"));
            assert!(resp.contains("授权失败"));
            assert!(!resp.contains("授权成功"));

            let err = server.await.unwrap().unwrap_err();
            let msg = err.to_string();
            assert!(msg.contains("授权确认信息"));
            assert!(!msg.contains("OAuth"));
            assert!(!msg.contains("code"));
        }
    }

    #[test]
    fn test_save_secret_clears_and_migrates_legacy_service() {
        let primary = RefCell::new(Some("primary_tok".to_string()));
        let legacy = RefCell::new(Some("legacy_tok".to_string()));

        // Clearing with empty/whitespace secret must delete BOTH primary and legacy
        save_secret_with_ops(
            "   ",
            |v| {
                *primary.borrow_mut() = Some(v.to_string());
                Ok(())
            },
            || primary.borrow().clone().ok_or_else(|| "missing".to_string()),
            || {
                *primary.borrow_mut() = None;
            },
            || {
                *legacy.borrow_mut() = None;
            },
        )
        .unwrap();
        assert!(primary.borrow().is_none());
        assert!(legacy.borrow().is_none());

        // Saving a new secret to primary must also clean up stale legacy credential
        *legacy.borrow_mut() = Some("stale_legacy_tok".to_string());
        save_secret_with_ops(
            "new_primary_tok",
            |v| {
                *primary.borrow_mut() = Some(v.to_string());
                Ok(())
            },
            || primary.borrow().clone().ok_or_else(|| "missing".to_string()),
            || {
                *primary.borrow_mut() = None;
            },
            || {
                *legacy.borrow_mut() = None;
            },
        )
        .unwrap();
        assert_eq!(primary.borrow().as_deref(), Some("new_primary_tok"));
        assert!(legacy.borrow().is_none());
    }
}
