use std::path::{Path, PathBuf};
use std::process::Command;

use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::error::{AppError, AppResult};

struct TempDirGuard(PathBuf);

impl Drop for TempDirGuard {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

const PAPER_INK_EXPORT_CSS: &str = r#"
:root {
  color-scheme: light;
}
body {
  background: #FAF8F4;
  color: #23211E;
  font-family: "Newsreader", "Source Serif 4", "Noto Serif SC", "Songti SC", "Microsoft YaHei", Georgia, serif;
  font-size: 16.5px;
  line-height: 1.82;
  max-width: 720px;
  margin: 0 auto;
  padding: 56px 28px 96px;
}
h1, h2, h3, h4 {
  color: #23211E;
  line-height: 1.35;
  margin-top: 1.8em;
  margin-bottom: 0.65em;
}
h1 { font-size: 1.85rem; margin-top: 0; }
h2 { font-size: 1.4rem; border-bottom: 1px solid rgba(35, 33, 30, 0.08); padding-bottom: 0.3em; }
blockquote {
  margin: 1.2em 0;
  padding: 0.25em 0 0.25em 1.15em;
  border-left: 2.5px solid #9C4A3B;
  color: #666057;
}
code {
  font-family: "JetBrains Mono", "Cascadia Code", monospace;
  font-size: 0.88em;
  background: #ECE7DE;
  padding: 0.12em 0.35em;
  border-radius: 4px;
}
pre {
  background: #ECE7DE;
  border: 1px solid rgba(35, 33, 30, 0.08);
  border-radius: 8px;
  padding: 16px;
  overflow-x: auto;
}
pre code { background: transparent; padding: 0; }
table {
  border-collapse: collapse;
  width: 100%;
  margin: 1.25em 0;
}
th, td {
  border: 1px solid rgba(35, 33, 30, 0.12);
  padding: 8px 12px;
  text-align: left;
}
th { background: #F3EFE8; }
img { max-width: 100%; border-radius: 6px; }
a { color: #9C4A3B; }
"#;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PandocEnvInfo {
    pub available: bool,
    pub path: Option<String>,
    pub version: Option<String>,
    pub pdf_engines: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PandocExportRequest {
    pub content: String,
    pub source_path: Option<String>,
    pub output_path: String,
    pub format: String,
    pub toc: bool,
    pub number_sections: bool,
    pub embed_paper_css: bool,
    pub pdf_engine: Option<String>,
    pub reference_doc: Option<String>,
    pub extra_args: Option<String>,
    pub pandoc_path: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PandocExportResult {
    pub output_path: String,
    pub format: String,
    pub stdout: String,
    pub warnings: String,
}

fn configure_hidden_command(cmd: &mut Command) {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = cmd;
    }
}

fn command_exists(bin: &str) -> bool {
    let mut cmd = Command::new(bin);
    cmd.arg("--version");
    configure_hidden_command(&mut cmd);
    cmd.output().map(|o| o.status.success()).unwrap_or(false)
}

fn resolve_pandoc_bin(custom_path: Option<&str>) -> String {
    if let Some(p) = custom_path {
        let trimmed = p.trim();
        if !trimmed.is_empty() {
            return trimmed.to_string();
        }
    }
    "pandoc".to_string()
}

pub fn detect_pandoc_env(custom_path: Option<&str>) -> PandocEnvInfo {
    let bin = resolve_pandoc_bin(custom_path);
    let mut cmd = Command::new(&bin);
    cmd.arg("--version");
    configure_hidden_command(&mut cmd);
    let version = cmd
        .output()
        .ok()
        .filter(|o| o.status.success())
        .and_then(|o| {
            let text = String::from_utf8_lossy(&o.stdout);
            text.lines().next().map(|l| l.trim().to_string())
        });

    let available = version.is_some();
    let pdf_candidates = ["typst", "xelatex", "lualatex", "weasyprint", "wkhtmltopdf"];
    let pdf_engines = pdf_candidates
        .iter()
        .filter(|e| command_exists(e))
        .map(|e| (*e).to_string())
        .collect();

    PandocEnvInfo {
        available,
        path: if available { Some(bin) } else { None },
        version,
        pdf_engines,
    }
}

fn split_extra_args(raw: &str) -> Vec<String> {
    let mut args = Vec::new();
    let mut current = String::new();
    let mut in_quotes = false;
    let mut quote_char = '"';

    for ch in raw.chars() {
        if in_quotes {
            if ch == quote_char {
                in_quotes = false;
            } else {
                current.push(ch);
            }
        } else if ch == '"' || ch == '\'' {
            in_quotes = true;
            quote_char = ch;
        } else if ch.is_whitespace() {
            if !current.is_empty() {
                args.push(std::mem::take(&mut current));
            }
        } else {
            current.push(ch);
        }
    }
    if !current.is_empty() {
        args.push(current);
    }
    args
}

pub fn export_with_pandoc(req: &PandocExportRequest) -> AppResult<PandocExportResult> {
    let bin = resolve_pandoc_bin(req.pandoc_path.as_deref());
    let output_path = PathBuf::from(&req.output_path);
    if let Some(parent) = output_path.parent() {
        if !parent.as_os_str().is_empty() && !parent.exists() {
            std::fs::create_dir_all(parent)?;
        }
    }

    // Write current markdown buffer to a temporary input file so unsaved changes are exported too
    let temp_dir = std::env::temp_dir().join(format!("linery-pandoc-{}", Uuid::new_v4()));
    std::fs::create_dir_all(&temp_dir)?;
    let _temp_guard = TempDirGuard(temp_dir.clone());
    let input_md = temp_dir.join("input.md");
    std::fs::write(&input_md, req.content.as_bytes())?;

    let mut cmd = Command::new(&bin);
    configure_hidden_command(&mut cmd);
    cmd.arg(&input_md)
        .arg("-f")
        .arg("markdown+tex_math_dollars+task_lists+pipe_tables+fenced_code_blocks+strikeout")
        .arg("-o")
        .arg(&output_path);

    // Ensure relative images resolve against the original document directory
    if let Some(src) = &req.source_path {
        if let Some(parent) = Path::new(src).parent() {
            if parent.exists() {
                cmd.arg("--resource-path").arg(parent);
            }
        }
    }

    let fmt = req.format.to_ascii_lowercase();
    match fmt.as_str() {
        "html" => {
            cmd.arg("-t").arg("html5").arg("--standalone").arg("--embed-resources");
            if req.embed_paper_css {
                let css_file = temp_dir.join("paper-ink.css");
                std::fs::write(&css_file, PAPER_INK_EXPORT_CSS)?;
                cmd.arg("--css").arg(&css_file);
            }
        }
        "docx" => {
            cmd.arg("-t").arg("docx");
            if let Some(ref_doc) = &req.reference_doc {
                let trimmed = ref_doc.trim();
                if !trimmed.is_empty() {
                    cmd.arg("--reference-doc").arg(trimmed);
                }
            }
        }
        "pdf" => {
            let engine = req
                .pdf_engine
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(|s| s.to_string())
                .or_else(|| {
                    detect_pandoc_env(req.pandoc_path.as_deref())
                        .pdf_engines
                        .into_iter()
                        .next()
                });

            let engine = engine.ok_or_else(|| {
                AppError::Pandoc(
                    "未检测到本地 PDF 排版引擎（如 Typst 或 XeLaTeX）。建议安装 Typst，或先导出为 HTML 再通过浏览器打印为 PDF。".to_string(),
                )
            })?;

            cmd.arg(format!("--pdf-engine={}", engine));
            if engine == "xelatex" || engine == "lualatex" {
                cmd.arg("-V").arg("CJKmainfont=Microsoft YaHei");
            }
        }
        "epub" => {
            cmd.arg("-t").arg("epub3");
        }
        "latex" | "tex" => {
            cmd.arg("-t").arg("latex").arg("--standalone");
        }
        "rtf" => {
            cmd.arg("-t").arg("rtf").arg("--standalone");
        }
        "plain" | "txt" => {
            cmd.arg("-t").arg("plain");
        }
        other => {
            cmd.arg("-t").arg(other);
        }
    }

    if req.toc {
        cmd.arg("--toc");
    }
    if req.number_sections {
        cmd.arg("--number-sections");
    }
    if let Some(extra) = &req.extra_args {
        for arg in split_extra_args(extra) {
            cmd.arg(arg);
        }
    }

    let output = cmd.output().map_err(|e| {
        AppError::Pandoc(format!(
            "无法启动 Pandoc（{}）：{}。请确认已安装 Pandoc，或在「设置 → Pandoc 导出」中指定程序路径。",
            bin, e
        ))
    })?;

    drop(_temp_guard);

    let stdout = String::from_utf8_lossy(&output.stdout).to_string();
    let stderr = String::from_utf8_lossy(&output.stderr).to_string();

    if !output.status.success() {
        let exit_desc = output
            .status
            .code()
            .map(|c| format!("退出码 {}", c))
            .unwrap_or_else(|| "进程异常中断".to_string());
        return Err(AppError::Pandoc(format!(
            "Pandoc 导出失败（{}）：{}",
            exit_desc,
            stderr.trim()
        )));
    }

    Ok(PandocExportResult {
        output_path: output_path.to_string_lossy().to_string(),
        format: fmt,
        stdout,
        warnings: stderr,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn test_pandoc_detect_and_export_html_docx() {
        let env = detect_pandoc_env(None);
        if !env.available {
            eprintln!("Skipping pandoc export test because pandoc is not installed");
            return;
        }
        let dir = tempdir().unwrap();
        let md = "# Linery 测试文档\n\n这是一段**中文**与 *English* 混排正文。\n\n> 引用一段话。\n\n- 任务 1\n- 任务 2\n";

        let html_out = dir.path().join("out.html");
        let res_html = export_with_pandoc(&PandocExportRequest {
            content: md.to_string(),
            source_path: None,
            output_path: html_out.to_string_lossy().to_string(),
            format: "html".to_string(),
            toc: true,
            number_sections: false,
            embed_paper_css: true,
            pdf_engine: None,
            reference_doc: None,
            extra_args: None,
            pandoc_path: None,
        })
        .unwrap();
        assert!(Path::new(&res_html.output_path).exists());
        let html_text = std::fs::read_to_string(&html_out).unwrap();
        assert!(html_text.contains("Linery 测试文档"));
        assert!(html_text.contains("#FAF8F4"));

        let docx_out = dir.path().join("out.docx");
        let res_docx = export_with_pandoc(&PandocExportRequest {
            content: md.to_string(),
            source_path: None,
            output_path: docx_out.to_string_lossy().to_string(),
            format: "docx".to_string(),
            toc: false,
            number_sections: true,
            embed_paper_css: false,
            pdf_engine: None,
            reference_doc: None,
            extra_args: None,
            pandoc_path: None,
        })
        .unwrap();
        assert!(Path::new(&res_docx.output_path).exists());
        assert!(std::fs::metadata(&docx_out).unwrap().len() > 1000);
    }

    #[test]
    fn test_export_with_pandoc_cleans_up_temp_dir_on_error() {
        use std::collections::HashSet;

        let list_pandoc_temp_dirs = || -> HashSet<String> {
            std::fs::read_dir(std::env::temp_dir())
                .unwrap()
                .filter_map(|e| e.ok())
                .filter_map(|e| e.file_name().into_string().ok())
                .filter(|name| name.starts_with("linery-pandoc-"))
                .collect()
        };

        let before = list_pandoc_temp_dirs();
        let out_dir = tempdir().unwrap();
        let out_file = out_dir.path().join("failed.html");

        let res = export_with_pandoc(&PandocExportRequest {
            content: "# 私密草稿\n\n不应残留在临时目录中。".to_string(),
            source_path: None,
            output_path: out_file.to_string_lossy().to_string(),
            format: "html".to_string(),
            toc: false,
            number_sections: false,
            embed_paper_css: true,
            pdf_engine: None,
            reference_doc: None,
            extra_args: None,
            pandoc_path: Some("nonexistent-pandoc-binary-for-unit-test".to_string()),
        });
        assert!(res.is_err());

        let after = list_pandoc_temp_dirs();
        let leaked: Vec<_> = after.difference(&before).cloned().collect();
        assert!(
            leaked.is_empty(),
            "expected no leaked linery-pandoc-* temp dirs, found: {:?}",
            leaked
        );
    }
}
