use std::collections::HashMap;
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};

use regex::Regex;
use scraper::{ElementRef, Html, Node, Selector};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::error::{AppError, AppResult};
use crate::flomo::db::{FlomoAttachment, FlomoDb, FlomoMemoInput};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportSummary {
    pub total_parsed: usize,
    pub inserted: usize,
    pub updated: usize,
    pub skipped: usize,
    pub attachments_copied: usize,
}

/// Extract `#tag` and `#parent/child` tags from plain text, ignoring URLs.
pub fn extract_tags(text: &str) -> Vec<String> {
    // Strip URLs first so `#fragment` in URLs is not mistaken for a flomo tag
    let url_re = Regex::new(r"https?://\S+").unwrap();
    let cleaned = url_re.replace_all(text, " ");
    let tag_re = Regex::new(r"(?:^|[\s\p{P}])#([^\s#]+)").unwrap();

    let mut seen = Vec::new();
    for cap in tag_re.captures_iter(&cleaned) {
        if let Some(m) = cap.get(1) {
            let tag = m
                .as_str()
                .trim_matches(|c: char| matches!(c, ',' | '.' | '。' | '，' | '；' | ';' | ':' | '：' | ')' | '）' | ']' | '】'))
                .to_string();
            if !tag.is_empty() && !seen.contains(&tag) {
                seen.push(tag);
            }
        }
    }
    seen
}

/// Lightweight HTML -> clean Markdown converter tailored for flomo `.content` DOM.
pub fn html_fragment_to_markdown(html_str: &str) -> (String, String) {
    let fragment = Html::parse_fragment(html_str);
    let mut md = String::new();
    let mut plain = String::new();

    for child in fragment.root_element().children() {
        render_node(child, &mut md, &mut plain, 0);
    }

    let md_clean = collapse_blank_lines(md.trim());
    let plain_clean = collapse_blank_lines(plain.trim());
    (md_clean, plain_clean)
}

fn collapse_blank_lines(s: &str) -> String {
    let re = Regex::new(r"\n{3,}").unwrap();
    re.replace_all(s, "\n\n").to_string()
}

fn render_node(
    node: ego_tree::NodeRef<'_, Node>,
    md: &mut String,
    plain: &mut String,
    list_depth: usize,
) {
    match node.value() {
        Node::Text(t) => {
            let text = t.text.as_ref();
            md.push_str(text);
            plain.push_str(text);
        }
        Node::Element(el) => {
            let tag = el.name();
            match tag {
                "br" => {
                    md.push('\n');
                    plain.push('\n');
                }
                "p" | "div" => {
                    if !md.is_empty() && !md.ends_with('\n') {
                        md.push('\n');
                        plain.push('\n');
                    }
                    for c in node.children() {
                        render_node(c, md, plain, list_depth);
                    }
                    if !md.ends_with("\n\n") {
                        md.push_str("\n\n");
                        plain.push('\n');
                    }
                }
                "strong" | "b" => {
                    let mut inner_md = String::new();
                    let mut inner_plain = String::new();
                    for c in node.children() {
                        render_node(c, &mut inner_md, &mut inner_plain, list_depth);
                    }
                    let trimmed = inner_md.trim();
                    if !trimmed.is_empty() {
                        md.push_str("**");
                        md.push_str(trimmed);
                        md.push_str("**");
                    }
                    plain.push_str(&inner_plain);
                }
                "em" | "i" => {
                    let mut inner_md = String::new();
                    let mut inner_plain = String::new();
                    for c in node.children() {
                        render_node(c, &mut inner_md, &mut inner_plain, list_depth);
                    }
                    let trimmed = inner_md.trim();
                    if !trimmed.is_empty() {
                        md.push('*');
                        md.push_str(trimmed);
                        md.push('*');
                    }
                    plain.push_str(&inner_plain);
                }
                "mark" => {
                    let mut inner_md = String::new();
                    let mut inner_plain = String::new();
                    for c in node.children() {
                        render_node(c, &mut inner_md, &mut inner_plain, list_depth);
                    }
                    md.push_str("==");
                    md.push_str(inner_md.trim());
                    md.push_str("==");
                    plain.push_str(&inner_plain);
                }
                "code" => {
                    let mut inner_md = String::new();
                    let mut inner_plain = String::new();
                    for c in node.children() {
                        render_node(c, &mut inner_md, &mut inner_plain, list_depth);
                    }
                    md.push('`');
                    md.push_str(&inner_md);
                    md.push('`');
                    plain.push_str(&inner_plain);
                }
                "a" => {
                    let href = el.attr("href").unwrap_or("");
                    let mut inner_md = String::new();
                    let mut inner_plain = String::new();
                    for c in node.children() {
                        render_node(c, &mut inner_md, &mut inner_plain, list_depth);
                    }
                    if !href.is_empty() && inner_md.trim() != href {
                        md.push_str(&format!("[{}]({})", inner_md.trim(), href));
                    } else {
                        md.push_str(inner_md.trim());
                    }
                    plain.push_str(&inner_plain);
                }
                "ul" | "ol" => {
                    if !md.is_empty() && !md.ends_with('\n') {
                        md.push('\n');
                        plain.push('\n');
                    }
                    let is_ordered = tag == "ol";
                    let mut idx = 1usize;
                    for c in node.children() {
                        if let Node::Element(li) = c.value() {
                            if li.name() == "li" {
                                let indent = "  ".repeat(list_depth);
                                if is_ordered {
                                    md.push_str(&format!("{}{}. ", indent, idx));
                                    idx += 1;
                                } else {
                                    md.push_str(&format!("{}- ", indent));
                                }
                                for li_child in c.children() {
                                    render_node(li_child, md, plain, list_depth + 1);
                                }
                                if !md.ends_with('\n') {
                                    md.push('\n');
                                }
                                if !plain.ends_with('\n') {
                                    plain.push('\n');
                                }
                            }
                        }
                    }
                    md.push('\n');
                }
                "blockquote" => {
                    let mut inner_md = String::new();
                    let mut inner_plain = String::new();
                    for c in node.children() {
                        render_node(c, &mut inner_md, &mut inner_plain, list_depth);
                    }
                    for line in inner_md.trim().lines() {
                        md.push_str("> ");
                        md.push_str(line);
                        md.push('\n');
                    }
                    md.push('\n');
                    plain.push_str(&inner_plain);
                    plain.push('\n');
                }
                _ => {
                    for c in node.children() {
                        render_node(c, md, plain, list_depth);
                    }
                }
            }
        }
        _ => {}
    }
}

fn save_asset_bytes(assets_dir: &Path, orig_name: &str, bytes: &[u8]) -> AppResult<PathBuf> {
    fs::create_dir_all(assets_dir)?;
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    let hash = hex::encode(hasher.finalize());
    let ext = Path::new(orig_name)
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("bin");
    let target = assets_dir.join(format!("{}.{}", &hash[..20], ext));
    if !target.exists() {
        fs::write(&target, bytes)?;
    }
    Ok(target)
}

fn normalize_asset_key(raw: &str) -> String {
    raw.trim()
        .trim_start_matches("./")
        .trim_start_matches('/')
        .replace('\\', "/")
}

fn parse_memos_from_html(
    html_text: &str,
    asset_map: &HashMap<String, PathBuf>,
) -> AppResult<Vec<FlomoMemoInput>> {
    let doc = Html::parse_document(html_text);
    let memo_sel = Selector::parse(".memo").unwrap();
    let time_sel = Selector::parse(".time").unwrap();
    let content_sel = Selector::parse(".content").unwrap();
    let files_sel = Selector::parse(".files").unwrap();
    let img_sel = Selector::parse("img").unwrap();
    let audio_sel = Selector::parse("audio, source").unwrap();

    let mut memos = Vec::new();

    for memo_el in doc.select(&memo_sel) {
        let created_at = memo_el
            .select(&time_sel)
            .next()
            .map(|e| e.text().collect::<String>().trim().to_string())
            .unwrap_or_default();

        let content_el: Option<ElementRef<'_>> = memo_el.select(&content_sel).next();
        let content_html = content_el
            .map(|e| e.inner_html())
            .unwrap_or_default();

        if created_at.is_empty() && content_html.trim().is_empty() {
            continue;
        }

        let (content_md, content_plain) = html_fragment_to_markdown(&content_html);
        let tags = extract_tags(&content_plain);

        let mut attachments = Vec::new();
        if let Some(files_el) = memo_el.select(&files_sel).next() {
            for img in files_el.select(&img_sel) {
                if let Some(src) = img.value().attr("src") {
                    let key = normalize_asset_key(src);
                    let local = resolve_asset_path(&key, asset_map);
                    attachments.push(FlomoAttachment {
                        kind: "image".to_string(),
                        local_path: local.map(|p| p.to_string_lossy().to_string()),
                        url: if src.starts_with("http") {
                            Some(src.to_string())
                        } else {
                            None
                        },
                        name: Path::new(&key)
                            .file_name()
                            .map(|n| n.to_string_lossy().to_string()),
                    });
                }
            }
            for aud in files_el.select(&audio_sel) {
                if let Some(src) = aud.value().attr("src") {
                    let key = normalize_asset_key(src);
                    let local = resolve_asset_path(&key, asset_map);
                    attachments.push(FlomoAttachment {
                        kind: "audio".to_string(),
                        local_path: local.map(|p| p.to_string_lossy().to_string()),
                        url: if src.starts_with("http") {
                            Some(src.to_string())
                        } else {
                            None
                        },
                        name: Path::new(&key)
                            .file_name()
                            .map(|n| n.to_string_lossy().to_string()),
                    });
                }
            }
        }

        memos.push(FlomoMemoInput {
            flomo_slug: None,
            content_html,
            content_md,
            content_plain,
            created_at: created_at.clone(),
            updated_at: created_at,
            source: "zip_import".to_string(),
            tags,
            attachments,
        });
    }

    Ok(memos)
}

fn is_macos_metadata_entry(normalized_name: &str) -> bool {
    if normalized_name
        .split('/')
        .any(|segment| segment == "__MACOSX")
    {
        return true;
    }
    normalized_name
        .rsplit('/')
        .next()
        .map(|base| base.starts_with("._"))
        .unwrap_or(false)
}

fn resolve_asset_path(key: &str, asset_map: &HashMap<String, PathBuf>) -> Option<PathBuf> {
    if key.is_empty() {
        return None;
    }
    if let Some(p) = asset_map.get(key) {
        return Some(p.clone());
    }
    // Fallback: match by path-separator boundary suffix (e.g. `flomo-export/file/abc.png` matches `file/abc.png`)
    let key_suffix = format!("/{}", key);
    asset_map
        .iter()
        .find(|(k, _)| {
            !k.is_empty()
                && (k.as_str() == key
                    || k.ends_with(&key_suffix)
                    || key.ends_with(&format!("/{}", k)))
        })
        .map(|(_, v)| v.clone())
}

pub fn import_flomo_file(
    db: &mut FlomoDb,
    file_path: &Path,
    assets_dir: &Path,
) -> AppResult<ImportSummary> {
    if !file_path.exists() {
        return Err(AppError::InvalidInput(format!(
            "未找到导入文件：{}",
            file_path.display()
        )));
    }

    let ext = file_path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();

    let mut asset_map: HashMap<String, PathBuf> = HashMap::new();
    let mut attachments_copied = 0usize;
    let html_text: String;

    if ext == "zip" {
        let file = fs::File::open(file_path)?;
        let mut archive = zip::ZipArchive::new(file)?;
        let mut found_html: Option<String> = None;

        for i in 0..archive.len() {
            let mut entry = archive.by_index(i)?;
            if entry.is_dir() {
                continue;
            }
            let entry_name = normalize_asset_key(entry.name());
            if entry_name.is_empty() || is_macos_metadata_entry(&entry_name) {
                continue;
            }
            if entry_name.to_ascii_lowercase().ends_with(".html")
                || entry_name.to_ascii_lowercase().ends_with(".htm")
            {
                let mut buf = String::new();
                entry.read_to_string(&mut buf)?;
                // Prefer index.html if multiple HTML files exist
                if found_html.is_none()
                    || entry_name == "index.html"
                    || entry_name.ends_with("/index.html")
                {
                    found_html = Some(buf);
                }
            } else {
                let mut bytes = Vec::new();
                entry.read_to_end(&mut bytes)?;
                if !bytes.is_empty() {
                    let saved = save_asset_bytes(assets_dir, &entry_name, &bytes)?;
                    asset_map.insert(entry_name, saved);
                    attachments_copied += 1;
                }
            }
        }

        html_text = found_html.ok_or_else(|| {
            AppError::InvalidInput("ZIP 压缩包中未找到 flomo 导出的 HTML 文件".to_string())
        })?;
    } else if ext == "html" || ext == "htm" {
        html_text = fs::read_to_string(file_path)?;
        // Also scan sibling `file/` directory if present
        if let Some(parent) = file_path.parent() {
            let sibling_file_dir = parent.join("file");
            if sibling_file_dir.is_dir() {
                collect_local_assets(&sibling_file_dir, parent, assets_dir, &mut asset_map, &mut attachments_copied)?;
            }
        }
    } else {
        return Err(AppError::InvalidInput(
            "仅支持导入 flomo 导出的 .zip 或 .html 文件".to_string(),
        ));
    }

    let parsed = parse_memos_from_html(&html_text, &asset_map)?;
    let total_parsed = parsed.len();
    let (inserted, updated, skipped) = db.upsert_batch(&parsed)?;

    Ok(ImportSummary {
        total_parsed,
        inserted,
        updated,
        skipped,
        attachments_copied,
    })
}

fn collect_local_assets(
    dir: &Path,
    base_dir: &Path,
    assets_dir: &Path,
    asset_map: &mut HashMap<String, PathBuf>,
    copied: &mut usize,
) -> AppResult<()> {
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        let p = entry.path();
        if p.is_dir() {
            collect_local_assets(&p, base_dir, assets_dir, asset_map, copied)?;
        } else if p.is_file() {
            let rel = p
                .strip_prefix(base_dir)
                .unwrap_or(&p)
                .to_string_lossy()
                .to_string();
            let key = normalize_asset_key(&rel);
            let bytes = fs::read(&p)?;
            if !bytes.is_empty() {
                let saved = save_asset_bytes(assets_dir, &key, &bytes)?;
                asset_map.insert(key, saved);
                *copied += 1;
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use tempfile::tempdir;
    use zip::write::SimpleFileOptions;

    #[test]
    fn test_import_flomo_zip_with_attachments_and_tags() {
        let dir = tempdir().unwrap();
        let zip_path = dir.path().join("flomo-export.zip");
        let assets_dir = dir.path().join("assets");

        let html = r#"<!DOCTYPE html><html><body>
        <div class="memos">
          <div class="memo">
            <div class="time">2026-06-05 14:30:00</div>
            <div class="content">
              <p>#写作/灵感 好的写作工具应当<b>克制</b>而优雅。</p>
              <p>参考链接 https://example.com/#not-a-tag</p>
            </div>
            <div class="files">
              <img src="file/photo.png" />
            </div>
          </div>
          <div class="memo">
            <div class="time">2026-06-06 09:15:00</div>
            <div class="content">
              <p>#读书 记下一条卡片。</p>
            </div>
            <div class="files"></div>
          </div>
        </div>
        </body></html>"#;

        {
            let f = fs::File::create(&zip_path).unwrap();
            let mut zw = zip::ZipWriter::new(f);
            let opts = SimpleFileOptions::default();
            zw.start_file("flomo/index.html", opts).unwrap();
            zw.write_all(html.as_bytes()).unwrap();
            zw.start_file("flomo/file/photo.png", opts).unwrap();
            zw.write_all(&[137, 80, 78, 71, 13, 10, 26, 10]).unwrap();
            zw.finish().unwrap();
        }

        let mut db = FlomoDb::open_in_memory().unwrap();
        let summary = import_flomo_file(&mut db, &zip_path, &assets_dir).unwrap();
        assert_eq!(summary.total_parsed, 2);
        assert_eq!(summary.inserted, 2);
        assert_eq!(summary.attachments_copied, 1);

        let memos = db.query_memos(Some("克制"), None, 10, 0).unwrap();
        assert_eq!(memos.len(), 1);
        assert_eq!(memos[0].tags, vec!["写作/灵感"]);
        assert!(memos[0].content_md.contains("**克制**"));
        assert_eq!(memos[0].attachments.len(), 1);
        assert!(memos[0].attachments[0].local_path.is_some());

        // Re-importing same ZIP should skip duplicates cleanly
        let summary2 = import_flomo_file(&mut db, &zip_path, &assets_dir).unwrap();
        assert_eq!(summary2.inserted, 0);
        assert_eq!(summary2.skipped, 2);
    }

    #[test]
    fn test_import_zip_ignores_macosx_metadata_and_avoids_asset_suffix_collision() {
        let dir = tempdir().unwrap();
        let zip_path = dir.path().join("flomo-macos-export.zip");
        let assets_dir = dir.path().join("assets");

        let html = r#"<!DOCTYPE html><html><body>
        <div class="memos">
          <div class="memo">
            <div class="time">2026-06-07 10:00:00</div>
            <div class="content"><p>#测试 图片路径边界校验</p></div>
            <div class="files">
              <img src="" />
              <img src="1.png" />
              <img src="file/21.png" />
            </div>
          </div>
        </div>
        </body></html>"#;

        {
            let f = fs::File::create(&zip_path).unwrap();
            let mut zw = zip::ZipWriter::new(f);
            let opts = SimpleFileOptions::default();

            // AppleDouble binary resource fork that is invalid UTF-8
            zw.start_file("__MACOSX/flomo/._index.html", opts).unwrap();
            zw.write_all(&[0x00, 0x05, 0x16, 0x07, 0xff, 0xfe, 0x80]).unwrap();

            // Another ._ file outside __MACOSX
            zw.start_file("flomo/._extra.html", opts).unwrap();
            zw.write_all(&[0xff, 0xfe, 0xfd]).unwrap();

            zw.start_file("flomo/index.html", opts).unwrap();
            zw.write_all(html.as_bytes()).unwrap();

            zw.start_file("flomo/file/21.png", opts).unwrap();
            zw.write_all(&[137, 80, 78, 71, 13, 10, 26, 10, 21]).unwrap();
            zw.finish().unwrap();
        }

        let mut db = FlomoDb::open_in_memory().unwrap();
        let summary = import_flomo_file(&mut db, &zip_path, &assets_dir).unwrap();
        assert_eq!(summary.total_parsed, 1);
        assert_eq!(summary.inserted, 1);
        assert_eq!(summary.attachments_copied, 1);

        let memos = db.query_memos(Some("边界校验"), None, 10, 0).unwrap();
        assert_eq!(memos.len(), 1);
        assert_eq!(memos[0].attachments.len(), 3);
        // src="" and src="1.png" must NOT falsely bind to flomo/file/21.png
        assert!(memos[0].attachments[0].local_path.is_none());
        assert!(memos[0].attachments[1].local_path.is_none());
        // src="file/21.png" matches flomo/file/21.png at a '/' boundary
        assert!(memos[0].attachments[2].local_path.is_some());
    }
}
