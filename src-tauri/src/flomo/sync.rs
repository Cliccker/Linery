use std::collections::HashSet;

use chrono::{Duration, Local, NaiveDateTime};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::error::{AppError, AppResult};
use crate::flomo::db::{FlomoAttachment, FlomoDb, FlomoMemoInput};
use crate::flomo::importer::{extract_tags, html_fragment_to_markdown};
use crate::flomo::mcp_client::{McpConnectionTestResult, McpStreamableClient, McpToolInfo};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FlomoSyncSummary {
    pub fetched: usize,
    pub inserted: usize,
    pub updated: usize,
    pub skipped: usize,
    pub last_synced_at: String,
    pub discovered_tools: Vec<String>,
    pub used_tool: String,
}

pub async fn test_mcp_connection(
    endpoint: &str,
    token: Option<String>,
) -> AppResult<McpConnectionTestResult> {
    let mut client = McpStreamableClient::new(endpoint, token)?;
    let (server_name, server_version) = client.initialize().await?;
    let tools = client.list_tools().await?;
    Ok(McpConnectionTestResult {
        connected: true,
        endpoint: endpoint.to_string(),
        server_name,
        server_version,
        tools,
    })
}

/// Choose the best search/list tool exposed by the remote flomo MCP server.
fn select_search_tool<'a>(tools: &'a [McpToolInfo]) -> Option<&'a McpToolInfo> {
    let preferred = ["memo_search", "search_memos", "list_memos", "memo_list"];
    for name in preferred {
        if let Some(t) = tools.iter().find(|t| t.name == name) {
            return Some(t);
        }
    }
    tools
        .iter()
        .find(|t| t.name.contains("memo") && (t.name.contains("search") || t.name.contains("list")))
}

fn select_batch_get_tool<'a>(tools: &'a [McpToolInfo]) -> Option<&'a McpToolInfo> {
    let preferred = ["memo_batch_get", "get_memos", "memo_get"];
    for name in preferred {
        if let Some(t) = tools.iter().find(|t| t.name == name) {
            return Some(t);
        }
    }
    tools
        .iter()
        .find(|t| t.name.contains("memo") && t.name.contains("get"))
}

fn select_create_tool<'a>(tools: &'a [McpToolInfo]) -> Option<&'a McpToolInfo> {
    let preferred = ["memo_create", "create_memo", "add_memo", "write_memo"];
    for name in preferred {
        if let Some(t) = tools.iter().find(|t| t.name == name) {
            return Some(t);
        }
    }
    tools
        .iter()
        .find(|t| t.name.contains("memo") && (t.name.contains("create") || t.name.contains("add")))
}

fn select_update_tool<'a>(tools: &'a [McpToolInfo]) -> Option<&'a McpToolInfo> {
    let preferred = ["memo_update", "update_memo", "edit_memo"];
    for name in preferred {
        if let Some(t) = tools.iter().find(|t| t.name == name) {
            return Some(t);
        }
    }
    tools
        .iter()
        .find(|t| t.name.contains("memo") && (t.name.contains("update") || t.name.contains("edit")))
}

fn schema_has_prop(tool: &McpToolInfo, prop: &str) -> bool {
    tool.input_schema
        .as_ref()
        .and_then(|s| s.pointer(&format!("/properties/{}", prop)))
        .is_some()
}

fn build_search_args(tool: &McpToolInfo, start_time: Option<&str>, end_time: Option<&str>, limit: usize) -> Value {
    let mut map = serde_json::Map::new();
    if let Some(st) = start_time {
        if schema_has_prop(tool, "start_time") {
            map.insert("start_time".to_string(), json!(st));
        } else if schema_has_prop(tool, "start_date") {
            let start_date: String = st.chars().take(10).collect();
            map.insert("start_date".to_string(), json!(start_date));
        } else if schema_has_prop(tool, "updated_after") {
            map.insert("updated_after".to_string(), json!(st));
        }
    }
    if let Some(et) = end_time {
        if schema_has_prop(tool, "end_time") {
            map.insert("end_time".to_string(), json!(et));
        } else if schema_has_prop(tool, "end_date") {
            let end_date: String = et.chars().take(10).collect();
            map.insert("end_date".to_string(), json!(end_date));
        }
    }
    if schema_has_prop(tool, "limit") {
        map.insert("limit".to_string(), json!(limit));
    } else if schema_has_prop(tool, "page_size") {
        map.insert("page_size".to_string(), json!(limit));
    }
    if schema_has_prop(tool, "include_deleted") {
        map.insert("include_deleted".to_string(), json!(false));
    } else if schema_has_prop(tool, "with_deleted") {
        map.insert("with_deleted".to_string(), json!(false));
    }
    Value::Object(map)
}

fn extract_json_payloads_from_tool_result(result: &Value) -> Vec<Value> {
    let mut payloads = Vec::new();
    if let Some(structured) = result.get("structuredContent") {
        payloads.push(structured.clone());
    }
    if let Some(arr) = result.get("content").and_then(|c| c.as_array()) {
        for item in arr {
            if let Some(text) = item.get("text").and_then(|t| t.as_str()) {
                if let Ok(parsed) = serde_json::from_str::<Value>(text) {
                    payloads.push(parsed);
                } else if let Some(json_slice) = extract_embedded_json(text) {
                    if let Ok(parsed) = serde_json::from_str::<Value>(json_slice) {
                        payloads.push(parsed);
                    }
                }
            }
        }
    }
    payloads
}

fn extract_embedded_json(text: &str) -> Option<&str> {
    let trimmed = text.trim();
    if let (Some(start), Some(end)) = (trimmed.find('{'), trimmed.rfind('}')) {
        if end > start {
            return Some(&trimmed[start..=end]);
        }
    }
    if let (Some(start), Some(end)) = (trimmed.find('['), trimmed.rfind(']')) {
        if end > start {
            return Some(&trimmed[start..=end]);
        }
    }
    None
}

fn collect_memo_objects(val: &Value, out: &mut Vec<Value>) {
    match val {
        Value::Array(arr) => {
            for item in arr {
                if item.is_object()
                    && (item.get("content").is_some()
                        || item.get("text").is_some()
                        || item.get("slug").is_some()
                        || item.get("memo_id").is_some())
                {
                    out.push(item.clone());
                } else {
                    collect_memo_objects(item, out);
                }
            }
        }
        Value::Object(map) => {
            for key in ["memos", "items", "data", "results", "list"] {
                if let Some(child) = map.get(key) {
                    collect_memo_objects(child, out);
                    return;
                }
            }
            if map.contains_key("content") || map.contains_key("text") {
                out.push(val.clone());
            }
        }
        _ => {}
    }
}

fn is_memo_deleted(obj: &Value) -> bool {
    for key in ["deleted", "is_deleted", "isDeleted"] {
        if let Some(v) = obj.get(key) {
            if v.as_bool() == Some(true) || v.as_i64() == Some(1) {
                return true;
            }
        }
    }
    for key in ["deleted_at", "deletedAt"] {
        if let Some(v) = obj.get(key) {
            if let Some(s) = v.as_str() {
                let t = s.trim();
                if !t.is_empty() && t != "0" && !t.eq_ignore_ascii_case("null") && !t.eq_ignore_ascii_case("false") {
                    return true;
                }
            } else if let Some(n) = v.as_i64() {
                if n > 0 {
                    return true;
                }
            }
        }
    }
    for key in ["status", "state"] {
        if let Some(s) = obj.get(key).and_then(|v| v.as_str()) {
            let lower = s.trim().to_ascii_lowercase();
            if matches!(lower.as_str(), "deleted" | "trash" | "trashed" | "removed") {
                return true;
            }
        }
    }
    false
}

fn extract_memo_slug(obj: &Value) -> Option<String> {
    obj.get("slug")
        .or_else(|| obj.get("memo_id"))
        .or_else(|| obj.get("id"))
        .and_then(|v| v.as_str())
        .map(String::from)
}

fn parse_memo_object(obj: &Value) -> Option<(FlomoMemoInput, bool)> {
    if is_memo_deleted(obj) {
        return None;
    }

    let slug = extract_memo_slug(obj);

    let raw_content = obj
        .get("content")
        .or_else(|| obj.get("text"))
        .or_else(|| obj.get("snippet"))
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();

    if raw_content.trim().is_empty() {
        return None;
    }

    let is_truncated = obj
        .get("truncated")
        .or_else(|| obj.get("is_truncated"))
        .and_then(|v| v.as_bool())
        .unwrap_or(false)
        || raw_content.ends_with("...");

    let (content_html, content_md, content_plain) = if raw_content.contains('<') && raw_content.contains('>') {
        let (md, plain) = html_fragment_to_markdown(&raw_content);
        (raw_content.clone(), md, plain)
    } else {
        let html_escaped = format!("<p>{}</p>", raw_content.replace('\n', "<br/>"));
        (html_escaped, raw_content.clone(), raw_content.clone())
    };

    let created_at = obj
        .get("created_at")
        .or_else(|| obj.get("createdAt"))
        .or_else(|| obj.get("time"))
        .and_then(|v| v.as_str())
        .map(normalize_timestamp)
        .unwrap_or_else(|| Local::now().format("%Y-%m-%d %H:%M:%S").to_string());

    let updated_at = obj
        .get("updated_at")
        .or_else(|| obj.get("updatedAt"))
        .and_then(|v| v.as_str())
        .map(normalize_timestamp)
        .unwrap_or_else(|| created_at.clone());

    let mut tags: Vec<String> = obj
        .get("tags")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|t| t.as_str().map(|s| s.trim_start_matches('#').to_string()))
                .filter(|s| !s.is_empty())
                .collect()
        })
        .unwrap_or_default();

    for extracted in extract_tags(&content_plain) {
        if !tags.contains(&extracted) {
            tags.push(extracted);
        }
    }

    let attachments: Vec<FlomoAttachment> = obj
        .get("files")
        .or_else(|| obj.get("attachments"))
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|f| {
                    let url = f
                        .get("url")
                        .or_else(|| f.get("src"))
                        .and_then(|u| u.as_str())
                        .map(String::from)?;
                    let kind = f
                        .get("type")
                        .or_else(|| f.get("kind"))
                        .and_then(|k| k.as_str())
                        .unwrap_or("image")
                        .to_string();
                    Some(FlomoAttachment {
                        kind,
                        local_path: None,
                        url: Some(url),
                        name: f.get("name").and_then(|n| n.as_str()).map(String::from),
                    })
                })
                .collect()
        })
        .unwrap_or_default();

    Some((
        FlomoMemoInput {
            flomo_slug: slug,
            content_html,
            content_md,
            content_plain,
            created_at,
            updated_at,
            source: "mcp_sync".to_string(),
            tags,
            attachments,
        },
        is_truncated,
    ))
}

fn normalize_timestamp(raw: &str) -> String {
    let trimmed = raw.trim().replace('T', " ");
    let without_tz = trimmed
        .split('+')
        .next()
        .unwrap_or(&trimmed)
        .trim_end_matches('Z')
        .trim();
    let char_count = without_tz.chars().count();
    if char_count >= 19 {
        without_tz.chars().take(19).collect()
    } else if char_count == 10 {
        format!("{} 00:00:00", without_tz)
    } else {
        without_tz.to_string()
    }
}

fn compute_overlap_start(watermark: Option<&str>, fallback_days: i64) -> String {
    if let Some(wm) = watermark {
        if let Ok(dt) = NaiveDateTime::parse_from_str(wm.trim(), "%Y-%m-%d %H:%M:%S") {
            let shifted = dt - Duration::minutes(5);
            return shifted.format("%Y-%m-%d %H:%M:%S").to_string();
        }
    }
    let dt = Local::now().naive_local() - Duration::days(fallback_days.max(1));
    dt.format("%Y-%m-%d %H:%M:%S").to_string()
}

pub async fn sync_flomo_incremental(
    db: &mut FlomoDb,
    endpoint: &str,
    token: Option<String>,
    fallback_days: i64,
) -> AppResult<FlomoSyncSummary> {
    let mut client = McpStreamableClient::new(endpoint, token)?;
    client.initialize().await?;
    let tools = client.list_tools().await?;
    let discovered_tools: Vec<String> = tools.iter().map(|t| t.name.clone()).collect();

    let search_tool = select_search_tool(&tools)
        .ok_or_else(|| {
            tracing::warn!(
                "flomo MCP server did not expose a memo search tool (discovered_tools={:?})",
                discovered_tools
            );
            AppError::McpProtocol(
                "当前 flomo 服务暂不支持卡片同步，请确认服务配置或稍后重试".to_string(),
            )
        })?
        .clone();
    let batch_get_tool = select_batch_get_tool(&tools).cloned();

    let existing_watermark = db
        .get_sync_state("last_synced_at")?
        .or_else(|| db.get_stats().ok().and_then(|s| s.latest_memo_at));

    let now_str = Local::now().format("%Y-%m-%d %H:%M:%S").to_string();
    let start_str = compute_overlap_start(existing_watermark.as_deref(), fallback_days);

    // Fetch incrementally using time-window pagination (cap at 10 pages per sync to avoid runaway loops)
    let mut current_end = now_str.clone();
    let mut collected: Vec<FlomoMemoInput> = Vec::new();
    let mut deleted_slugs: Vec<String> = Vec::new();
    let mut truncated_ids: Vec<String> = Vec::new();
    let mut seen_keys: HashSet<String> = HashSet::new();

    for _page in 0..10 {
        let args = build_search_args(&search_tool, Some(&start_str), Some(&current_end), 50);
        let result = client.call_tool(&search_tool.name, args).await?;
        let payloads = extract_json_payloads_from_tool_result(&result);

        let mut raw_objs = Vec::new();
        for p in &payloads {
            collect_memo_objects(p, &mut raw_objs);
        }

        if raw_objs.is_empty() {
            break;
        }

        let page_count = raw_objs.len();
        let mut oldest_in_page: Option<String> = None;

        for obj in &raw_objs {
            if is_memo_deleted(obj) {
                if let Some(slug) = extract_memo_slug(obj) {
                    deleted_slugs.push(slug);
                }
                continue;
            }
            if let Some((memo, is_trunc)) = parse_memo_object(obj) {
                let dedup_key = memo
                    .flomo_slug
                    .clone()
                    .unwrap_or_else(|| format!("{}|{}", memo.created_at, memo.content_plain));
                if seen_keys.insert(dedup_key) {
                    if is_trunc {
                        if let Some(slug) = &memo.flomo_slug {
                            truncated_ids.push(slug.clone());
                        }
                    }
                    if oldest_in_page
                        .as_ref()
                        .map(|o| memo.created_at < *o)
                        .unwrap_or(true)
                    {
                        oldest_in_page = Some(memo.created_at.clone());
                    }
                    collected.push(memo);
                }
            }
        }

        // If fewer than page limit returned, we have reached the start of the incremental window
        if page_count < 50 {
            break;
        }

        match oldest_in_page {
            Some(oldest) if oldest < current_end && oldest > start_str => {
                current_end = oldest;
            }
            _ => break,
        }
    }

    // Hydrate truncated memos via `memo_batch_get` if available
    if !truncated_ids.is_empty() {
        if let Some(get_tool) = &batch_get_tool {
            for chunk in truncated_ids.chunks(20) {
                let id_prop = if schema_has_prop(get_tool, "ids") {
                    "ids"
                } else if schema_has_prop(get_tool, "slugs") {
                    "slugs"
                } else {
                    "ids"
                };
                if let Ok(full_res) = client
                    .call_tool(&get_tool.name, json!({ id_prop: chunk }))
                    .await
                {
                    let mut full_objs = Vec::new();
                    for p in &extract_json_payloads_from_tool_result(&full_res) {
                        collect_memo_objects(p, &mut full_objs);
                    }
                    for obj in &full_objs {
                        if let Some((full_memo, _)) = parse_memo_object(obj) {
                            if let Some(slug) = &full_memo.flomo_slug {
                                if let Some(slot) = collected
                                    .iter_mut()
                                    .find(|m| m.flomo_slug.as_deref() == Some(slug.as_str()))
                                {
                                    *slot = full_memo;
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    let fetched = collected.len();
    let (inserted, updated, skipped) = db.upsert_batch(&collected)?;
    if !deleted_slugs.is_empty() {
        let _ = db.mark_deleted_by_slugs(&deleted_slugs);
    }
    db.set_sync_state("last_synced_at", &now_str)?;

    Ok(FlomoSyncSummary {
        fetched,
        inserted,
        updated,
        skipped,
        last_synced_at: now_str,
        discovered_tools,
        used_tool: search_tool.name,
    })
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FlomoReconcileSummary {
    pub checked: usize,
    pub removed: usize,
}

/// Verify locally synced memos (with `flomo_slug`) against remote MCP via `memo_batch_get`,
/// marking any memos missing or flagged deleted on flomo cloud as deleted locally.
pub async fn reconcile_deleted_memos(
    db: &mut FlomoDb,
    endpoint: &str,
    token: Option<String>,
) -> AppResult<FlomoReconcileSummary> {
    let slugs = db.list_active_slugs()?;
    if slugs.is_empty() {
        return Ok(FlomoReconcileSummary {
            checked: 0,
            removed: 0,
        });
    }

    let mut client = McpStreamableClient::new(endpoint, token)?;
    client.initialize().await?;
    let tools = client.list_tools().await?;
    let get_tool = select_batch_get_tool(&tools).ok_or_else(|| {
        AppError::McpProtocol("flomo 服务暂不支持批量核对删除状态".to_string())
    })?;

    let id_prop = if schema_has_prop(get_tool, "ids") {
        "ids"
    } else if schema_has_prop(get_tool, "slugs") {
        "slugs"
    } else {
        "ids"
    };

    let mut missing_or_deleted: Vec<String> = Vec::new();
    for chunk in slugs.chunks(40) {
        let res = client
            .call_tool(&get_tool.name, json!({ id_prop: chunk }))
            .await?;
        let mut returned_objs = Vec::new();
        for p in &extract_json_payloads_from_tool_result(&res) {
            collect_memo_objects(p, &mut returned_objs);
        }

        let mut alive_in_chunk: HashSet<String> = HashSet::new();
        for obj in &returned_objs {
            if !is_memo_deleted(obj) {
                if let Some(s) = extract_memo_slug(obj) {
                    alive_in_chunk.insert(s);
                }
            }
        }

        for expected in chunk {
            if !alive_in_chunk.contains(expected) {
                missing_or_deleted.push(expected.clone());
            }
        }
    }

    let removed = db.mark_deleted_by_slugs(&missing_or_deleted)?;
    Ok(FlomoReconcileSummary {
        checked: slugs.len(),
        removed,
    })
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FlomoUpdateResult {
    pub memo: crate::flomo::db::FlomoMemo,
    pub synced_to_cloud: bool,
    pub note: Option<String>,
}

fn find_slug_in_value(val: &Value) -> Option<String> {
    match val {
        Value::Object(map) => {
            for k in ["slug", "memo_id", "id"] {
                if let Some(s) = map.get(k).and_then(|v| v.as_str()).filter(|s| !s.trim().is_empty()) {
                    return Some(s.trim().to_string());
                }
            }
            for k in ["memo", "data", "result"] {
                if let Some(child) = map.get(k) {
                    if let Some(found) = find_slug_in_value(child) {
                        return Some(found);
                    }
                }
            }
            None
        }
        Value::Array(arr) => arr.iter().find_map(find_slug_in_value),
        _ => None,
    }
}

fn plain_to_html(text: &str) -> String {
    text.split("\n\n")
        .map(|para| {
            let escaped = para
                .replace('&', "&amp;")
                .replace('<', "&lt;")
                .replace('>', "&gt;")
                .replace('\n', "<br/>");
            format!("<p>{}</p>", escaped)
        })
        .collect::<Vec<_>>()
        .join("")
}

/// Create a new memo in flomo cloud via MCP `memo_create` and immediately persist it locally.
pub async fn create_flomo_memo(
    db: &mut FlomoDb,
    endpoint: &str,
    token: Option<String>,
    raw_content: &str,
) -> AppResult<crate::flomo::db::FlomoMemo> {
    let content = raw_content.trim();
    if content.is_empty() {
        return Err(AppError::InvalidInput("请输入卡片内容后再发送".to_string()));
    }

    let mut client = McpStreamableClient::new(endpoint, token)?;
    client.initialize().await?;
    let tools = client.list_tools().await?;
    let create_tool = select_create_tool(&tools).ok_or_else(|| {
        AppError::McpProtocol("flomo 服务暂不支持新建卡片".to_string())
    })?;

    let tags = extract_tags(content);
    let mut args = serde_json::Map::new();
    args.insert("content".to_string(), json!(content));
    if !tags.is_empty() && schema_has_prop(create_tool, "tags") {
        let is_array = create_tool
            .input_schema
            .as_ref()
            .and_then(|s| s.pointer("/properties/tags/type"))
            .and_then(|v| v.as_str())
            .map(|t| t == "array")
            .unwrap_or(true);
        if is_array {
            args.insert("tags".to_string(), json!(tags));
        } else {
            args.insert("tags".to_string(), json!(tags.join(",")));
        }
    }

    let result = client.call_tool(&create_tool.name, Value::Object(args)).await?;
    let payloads = extract_json_payloads_from_tool_result(&result);
    let cloud_slug = payloads.iter().find_map(find_slug_in_value);

    let now_str = Local::now().format("%Y-%m-%d %H:%M:%S").to_string();
    let content_html = plain_to_html(content);
    let input = FlomoMemoInput {
        flomo_slug: cloud_slug.clone(),
        content_html,
        content_md: content.to_string(),
        content_plain: content.to_string(),
        created_at: now_str.clone(),
        updated_at: now_str,
        source: "mcp_sync".to_string(),
        tags,
        attachments: vec![],
    };

    db.upsert_memo(&input)?;

    let expected_id = cloud_slug.unwrap_or_else(|| {
        let hash = crate::flomo::db::compute_content_hash(&input.created_at, &input.content_plain);
        format!("zip_{}", &hash[..24])
    });

    db.get_memo_by_id(&expected_id)?.ok_or_else(|| {
        AppError::Internal("写入 flomo 后未能读取本地缓存记录".to_string())
    })
}

/// Update a single memo locally and (when it has a `flomo_slug` and `sync_to_cloud` is true) in flomo cloud.
pub async fn update_flomo_memo(
    db: &mut FlomoDb,
    endpoint: &str,
    token: Option<String>,
    id: &str,
    raw_content: &str,
    sync_to_cloud: bool,
) -> AppResult<FlomoUpdateResult> {
    let content = raw_content.trim();
    if content.is_empty() {
        return Err(AppError::InvalidInput("请输入卡片内容后再保存".to_string()));
    }

    let existing = db
        .get_memo_by_id(id)?
        .ok_or_else(|| AppError::InvalidInput("未找到要编辑的卡片".to_string()))?;

    let tags = extract_tags(content);
    let mut synced_to_cloud = false;
    let mut note: Option<String> = None;

    if sync_to_cloud {
        if let Some(slug) = &existing.flomo_slug {
            if token.is_some() {
                let mut client = McpStreamableClient::new(endpoint, token)?;
                client.initialize().await?;
                let tools = client.list_tools().await?;
                if let Some(update_tool) = select_update_tool(&tools) {
                    let mut args = serde_json::Map::new();
                    let id_key = if schema_has_prop(update_tool, "memo_id") {
                        "memo_id"
                    } else if schema_has_prop(update_tool, "slug") {
                        "slug"
                    } else if schema_has_prop(update_tool, "id") {
                        "id"
                    } else {
                        "memo_id"
                    };
                    args.insert(id_key.to_string(), json!(slug));
                    args.insert("content".to_string(), json!(content));
                    if schema_has_prop(update_tool, "tags") {
                        let is_array = update_tool
                            .input_schema
                            .as_ref()
                            .and_then(|s| s.pointer("/properties/tags/type"))
                            .and_then(|v| v.as_str())
                            .map(|t| t == "array")
                            .unwrap_or(true);
                        if is_array {
                            args.insert("tags".to_string(), json!(tags));
                        } else {
                            args.insert("tags".to_string(), json!(tags.join(",")));
                        }
                    }
                    client.call_tool(&update_tool.name, Value::Object(args)).await?;
                    synced_to_cloud = true;
                } else {
                    note = Some("flomo 服务暂不支持更新卡片，已仅更新本地内容".to_string());
                }
            } else {
                note = Some("尚未配置同步凭证，已仅更新本地内容".to_string());
            }
        } else {
            note = Some("该卡片未关联云端，已仅更新本地内容".to_string());
        }
    }

    let now_str = Local::now().format("%Y-%m-%d %H:%M:%S").to_string();
    let content_html = plain_to_html(content);
    let updated_memo = db.update_memo_content(
        id,
        &content_html,
        content,
        content,
        &tags,
        &now_str,
    )?;

    Ok(FlomoUpdateResult {
        memo: updated_memo,
        synced_to_cloud,
        note,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    /// Spawn a local mock MCP Streamable HTTP server supporting JSON & SSE responses.
    async fn spawn_mock_flomo_mcp() -> String {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();

        tokio::spawn(async move {
            loop {
                let Ok((mut sock, _)) = listener.accept().await else {
                    break;
                };
                tokio::spawn(async move {
                    let mut buf = vec![0u8; 16384];
                    let n = sock.read(&mut buf).await.unwrap_or(0);
                    let raw = String::from_utf8_lossy(&buf[..n]);
                    let body = raw.split("\r\n\r\n").nth(1).unwrap_or("");
                    let req: Value = serde_json::from_str(body).unwrap_or(Value::Null);
                    let id = req.get("id").cloned().unwrap_or(json!(1));
                    let method = req.get("method").and_then(|m| m.as_str()).unwrap_or("");

                    // Check Bearer header
                    if !raw.contains("Authorization: Bearer test-secret-token")
                        && !raw.contains("authorization: Bearer test-secret-token")
                    {
                        let resp = "HTTP/1.1 401 Unauthorized\r\nContent-Length: 12\r\n\r\nUnauthorized";
                        let _ = sock.write_all(resp.as_bytes()).await;
                        return;
                    }

                    let (content_type, payload) = match method {
                        "initialize" => (
                            "application/json",
                            json!({
                                "jsonrpc": "2.0",
                                "id": id,
                                "result": {
                                    "protocolVersion": "2025-03-26",
                                    "serverInfo": { "name": "mock-flomo-mcp", "version": "1.0.0" },
                                    "capabilities": { "tools": {} }
                                }
                            })
                            .to_string(),
                        ),
                        "notifications/initialized" => {
                            let resp = "HTTP/1.1 202 Accepted\r\nContent-Length: 0\r\n\r\n";
                            let _ = sock.write_all(resp.as_bytes()).await;
                            return;
                        }
                        "tools/list" => (
                            "text/event-stream",
                            format!(
                                "event: message\ndata: {}\n\n",
                                json!({
                                    "jsonrpc": "2.0",
                                    "id": id,
                                    "result": {
                                        "tools": [
                                            {
                                                "name": "memo_search",
                                                "description": "Search memos",
                                                "inputSchema": {
                                                    "type": "object",
                                                    "properties": {
                                                        "start_time": { "type": "string" },
                                                        "end_time": { "type": "string" },
                                                        "limit": { "type": "integer" }
                                                    }
                                                }
                                            },
                                            {
                                                "name": "memo_batch_get",
                                                "description": "Batch get memos",
                                                "inputSchema": {
                                                    "type": "object",
                                                    "properties": {
                                                        "ids": { "type": "array" }
                                                    }
                                                }
                                            },
                                            {
                                                "name": "memo_create",
                                                "description": "Create memo",
                                                "inputSchema": {
                                                    "type": "object",
                                                    "properties": {
                                                        "content": { "type": "string" },
                                                        "tags": { "type": "array" }
                                                    }
                                                }
                                            },
                                            {
                                                "name": "memo_update",
                                                "description": "Update memo",
                                                "inputSchema": {
                                                    "type": "object",
                                                    "properties": {
                                                        "memo_id": { "type": "string" },
                                                        "content": { "type": "string" },
                                                        "tags": { "type": "array" }
                                                    }
                                                }
                                            }
                                        ]
                                    }
                                })
                            ),
                        ),
                        "tools/call" => {
                            let tool_name = req
                                .pointer("/params/name")
                                .and_then(|v| v.as_str())
                                .unwrap_or("");
                            let inner_json = if tool_name == "memo_search" {
                                json!({
                                    "memos": [
                                        {
                                            "slug": "slug_001",
                                            "content": "#灵感 这是一条来自 MCP 增量同步的完整笔记。",
                                            "created_at": "2026-12-18 08:00:00",
                                            "updated_at": "2026-12-18 08:00:00",
                                            "truncated": false
                                        },
                                        {
                                            "slug": "slug_002",
                                            "content": "#长文 截断摘要...",
                                            "created_at": "2026-12-18 08:30:00",
                                            "updated_at": "2026-12-18 08:30:00",
                                            "truncated": true
                                        },
                                        {
                                            "slug": "slug_deleted",
                                            "content": "#废弃 这条笔记已在 flomo 中删除",
                                            "created_at": "2026-12-18 08:45:00",
                                            "deleted_at": "2026-12-18 09:00:00"
                                        }
                                    ]
                                })
                            } else if tool_name == "memo_create" {
                                let content = req
                                    .pointer("/params/arguments/content")
                                    .and_then(|v| v.as_str())
                                    .unwrap_or("");
                                json!({
                                    "memo": {
                                        "slug": "slug_created_999",
                                        "content": content
                                    }
                                })
                            } else if tool_name == "memo_update" {
                                let memo_id = req
                                    .pointer("/params/arguments/memo_id")
                                    .and_then(|v| v.as_str())
                                    .unwrap_or("");
                                let content = req
                                    .pointer("/params/arguments/content")
                                    .and_then(|v| v.as_str())
                                    .unwrap_or("");
                                json!({
                                    "memo": {
                                        "slug": memo_id,
                                        "content": content
                                    }
                                })
                            } else {
                                json!({
                                    "memos": [
                                        {
                                            "slug": "slug_002",
                                            "content": "#长文 这是通过 memo_batch_get 补全后的完整全文内容！",
                                            "created_at": "2026-12-18 08:30:00",
                                            "updated_at": "2026-12-18 08:30:00",
                                            "truncated": false
                                        }
                                    ]
                                })
                            };

                            (
                                "application/json",
                                json!({
                                    "jsonrpc": "2.0",
                                    "id": id,
                                    "result": {
                                        "content": [
                                            { "type": "text", "text": inner_json.to_string() }
                                        ]
                                    }
                                })
                                .to_string(),
                            )
                        }
                        _ => (
                            "application/json",
                            json!({ "jsonrpc": "2.0", "id": id, "result": {} }).to_string(),
                        ),
                    };

                    let resp = format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: {}\r\nMcp-Session-Id: sess-123\r\nContent-Length: {}\r\n\r\n{}",
                        content_type,
                        payload.len(),
                        payload
                    );
                    let _ = sock.write_all(resp.as_bytes()).await;
                });
            }
        });

        format!("http://{}/mcp", addr)
    }

    #[tokio::test]
    async fn test_mcp_incremental_sync_with_sse_and_batch_hydrate() {
        let endpoint = spawn_mock_flomo_mcp().await;
        let mut db = FlomoDb::open_in_memory().unwrap();

        let test_res = test_mcp_connection(&endpoint, Some("test-secret-token".to_string()))
            .await
            .unwrap();
        assert!(test_res.connected);
        assert_eq!(test_res.tools.len(), 4);

        let sync = sync_flomo_incremental(
            &mut db,
            &endpoint,
            Some("test-secret-token".to_string()),
            30,
        )
        .await
        .unwrap();
        assert_eq!(sync.fetched, 2);
        assert_eq!(sync.inserted, 2);

        // Verify truncated memo was hydrated by memo_batch_get
        let full = db.query_memos(Some("补全后的完整全文"), None, 10, 0).unwrap();
        assert_eq!(full.len(), 1);
        assert_eq!(full[0].flomo_slug.as_deref(), Some("slug_002"));
        assert!(db.get_sync_state("last_synced_at").unwrap().is_some());

        // Test memo_create -> persisted locally with cloud slug & tags
        let created = create_flomo_memo(
            &mut db,
            &endpoint,
            Some("test-secret-token".to_string()),
            "写作中的新灵感 #灵感/写作",
        )
        .await
        .unwrap();
        assert_eq!(created.flomo_slug.as_deref(), Some("slug_created_999"));
        assert_eq!(created.tags, vec!["灵感/写作"]);

        // Test memo_update -> updates cloud and refreshes local tags & FTS5
        let updated = update_flomo_memo(
            &mut db,
            &endpoint,
            Some("test-secret-token".to_string()),
            &created.id,
            "润色后的灵感正文 #产品/架构 #思考",
            true,
        )
        .await
        .unwrap();
        assert!(updated.synced_to_cloud);
        assert_eq!(updated.memo.tags, vec!["产品/架构", "思考"]);
        let found_after = db.query_memos(Some("润色后的灵感正文"), None, 10, 0).unwrap();
        assert_eq!(found_after.len(), 1);
    }

    #[test]
    fn test_normalize_timestamp_and_search_args_safe_on_non_ascii() {
        // Multi-byte UTF-8 timestamp where byte index 19 falls inside '时'
        let cjk_ts = "2026年6月5日 14时30分00秒";
        assert_eq!(normalize_timestamp(cjk_ts), cjk_ts);

        let long_cjk_ts = "2026年12月25日 14时30分00秒 东八区";
        assert_eq!(normalize_timestamp(long_cjk_ts).chars().count(), 19);

        assert_eq!(
            normalize_timestamp("2026-06-05T14:30:00+08:00"),
            "2026-06-05 14:30:00"
        );
        assert_eq!(normalize_timestamp("2026-06-05"), "2026-06-05 00:00:00");

        // Ensure build_search_args never panics when slicing start_date/end_date on CJK strings
        let date_tool = McpToolInfo {
            name: "memo_search".to_string(),
            description: None,
            input_schema: Some(json!({
                "type": "object",
                "properties": {
                    "start_date": { "type": "string" },
                    "end_date": { "type": "string" }
                }
            })),
        };
        let args = build_search_args(&date_tool, Some(cjk_ts), Some(long_cjk_ts), 50);
        assert_eq!(
            args.get("start_date").and_then(|v| v.as_str()),
            Some("2026年6月5日 ")
        );
        assert_eq!(
            args.get("end_date").and_then(|v| v.as_str()),
            Some("2026年12月25")
        );
    }

    #[tokio::test]
    async fn test_sync_flomo_incremental_non_ascii_timestamp_no_panic() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();

        tokio::spawn(async move {
            loop {
                let Ok((mut sock, _)) = listener.accept().await else {
                    break;
                };
                tokio::spawn(async move {
                    let mut buf = vec![0u8; 16384];
                    let n = sock.read(&mut buf).await.unwrap_or(0);
                    let raw = String::from_utf8_lossy(&buf[..n]);
                    let body = raw.split("\r\n\r\n").nth(1).unwrap_or("");
                    let req: Value = serde_json::from_str(body).unwrap_or(Value::Null);
                    let id = req.get("id").cloned().unwrap_or(json!(1));
                    let method = req.get("method").and_then(|m| m.as_str()).unwrap_or("");

                    if method == "notifications/initialized" {
                        let resp = "HTTP/1.1 202 Accepted\r\nContent-Length: 0\r\n\r\n";
                        let _ = sock.write_all(resp.as_bytes()).await;
                        return;
                    }

                    let payload = match method {
                        "initialize" => json!({
                            "jsonrpc": "2.0",
                            "id": id,
                            "result": {
                                "protocolVersion": "2025-03-26",
                                "serverInfo": { "name": "mock-cjk-ts", "version": "1.0.0" },
                                "capabilities": { "tools": {} }
                            }
                        })
                        .to_string(),
                        "tools/list" => json!({
                            "jsonrpc": "2.0",
                            "id": id,
                            "result": {
                                "tools": [{
                                    "name": "memo_search",
                                    "inputSchema": {
                                        "type": "object",
                                        "properties": {
                                            "start_date": { "type": "string" },
                                            "end_date": { "type": "string" }
                                        }
                                    }
                                }]
                            }
                        })
                        .to_string(),
                        "tools/call" => {
                            let inner = json!({
                                "memos": [{
                                    "slug": "slug_cjk_ts",
                                    "content": "#测试 中文时间戳同步不应触发 panic",
                                    "created_at": "2026年6月5日 14时30分00秒",
                                    "updated_at": "2026年6月5日 14时30分00秒"
                                }]
                            });
                            json!({
                                "jsonrpc": "2.0",
                                "id": id,
                                "result": {
                                    "content": [{ "type": "text", "text": inner.to_string() }]
                                }
                            })
                            .to_string()
                        }
                        _ => json!({ "jsonrpc": "2.0", "id": id, "result": {} }).to_string(),
                    };

                    let resp = format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{}",
                        payload.len(),
                        payload
                    );
                    let _ = sock.write_all(resp.as_bytes()).await;
                });
            }
        });

        let endpoint = format!("http://{}/mcp", addr);
        let mut db = FlomoDb::open_in_memory().unwrap();
        let summary = sync_flomo_incremental(&mut db, &endpoint, None, 30)
            .await
            .unwrap();
        assert_eq!(summary.fetched, 1);
        assert_eq!(summary.inserted, 1);

        let memo = db.get_memo_by_id("slug_cjk_ts").unwrap().unwrap();
        assert_eq!(memo.created_at, "2026年6月5日 14时30分00秒");
    }
}
