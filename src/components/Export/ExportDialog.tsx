import { useEffect, useId, useRef, useState } from 'react';
import { save } from '@tauri-apps/plugin-dialog';
import { openPath, revealItemInDir } from '@tauri-apps/plugin-opener';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  ExternalLink,
  FolderOpen,
  Settings2,
  X,
} from 'lucide-react';
import { useAppStore } from '../../stores/useAppStore';
import { api, extractErrorMessage } from '../../lib/tauri';
import { Button, IconButton } from '../ui';
import type { PandocEnvInfo } from '../../types';

const FORMAT_OPTIONS = [
  { id: 'docx', label: 'Word 文档', ext: 'docx', desc: 'Word 文档 (.docx)' },
  { id: 'html', label: '网页文档', ext: 'html', desc: '单文件网页 (.html)' },
  { id: 'pdf', label: 'PDF 文档', ext: 'pdf', desc: '需本地 PDF 引擎 (.pdf)' },
  { id: 'epub', label: '电子书', ext: 'epub', desc: 'EPUB 3 电子书 (.epub)' },
  { id: 'latex', label: 'LaTeX', ext: 'tex', desc: 'LaTeX 源码 (.tex)' },
  { id: 'rtf', label: 'RTF 富文本', ext: 'rtf', desc: '通用富文本 (.rtf)' },
] as const;

export function ExportDialog() {
  const open = useAppStore((s) => s.exportModalOpen);
  const setOpen = useAppStore((s) => s.setExportModalOpen);
  const openSettingsModal = useAppStore((s) => s.openSettingsModal);
  const preferences = useAppStore((s) => s.preferences);
  const markdown = useAppStore((s) => s.markdown);
  const currentFilePath = useAppStore((s) => s.currentFilePath);
  const currentFileName = useAppStore((s) => s.currentFileName);
  const showToast = useAppStore((s) => s.showToast);

  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const pdfEngineId = useId();
  const [env, setEnv] = useState<PandocEnvInfo | null>(null);
  const [format, setFormat] = useState<string>(preferences.pandocDefaultFormat);
  const [toc, setToc] = useState(preferences.pandocDefaultToc);
  const [numberSections, setNumberSections] = useState(preferences.pandocDefaultNumberSections);
  const [embedPaperCss, setEmbedPaperCss] = useState(preferences.pandocDefaultEmbedPaperCss);
  const [pdfEngine, setPdfEngine] = useState<string>(preferences.pandocDefaultPdfEngine);

  const [exporting, setExporting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [exportedPath, setExportedPath] = useState<string | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      setErrorMsg(null);
      setExportedPath(null);
      setEnv(null);
      // Sync defaults from unified Settings each time dialog opens
      setFormat(preferences.pandocDefaultFormat);
      setToc(preferences.pandocDefaultToc);
      setNumberSections(preferences.pandocDefaultNumberSections);
      setEmbedPaperCss(preferences.pandocDefaultEmbedPaperCss);
      setPdfEngine(preferences.pandocDefaultPdfEngine);
      dialog.showModal();
      api
        .detectPandoc(preferences.pandocPath || null)
        .then((info) => {
          setEnv(info);
          if (!preferences.pandocDefaultPdfEngine && info.pdfEngines.length > 0) {
            setPdfEngine(info.pdfEngines[0]);
          }
        })
        .catch(() => {
          setEnv({ available: false, path: null, version: null, pdfEngines: [] });
        });
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open, preferences]);

  const handleExport = async () => {
    const fmtObj = FORMAT_OPTIONS.find((f) => f.id === format) ?? FORMAT_OPTIONS[0];
    const baseName = currentFileName.replace(/\.(md|markdown|txt)$/i, '');
    const defaultName = `${baseName}.${fmtObj.ext}`;

    const targetPath = await save({
      title: `导出为 ${fmtObj.label}`,
      defaultPath: defaultName,
      filters: [{ name: fmtObj.label, extensions: [fmtObj.ext] }],
    });

    if (!targetPath) return;

    setExporting(true);
    setErrorMsg(null);
    setExportedPath(null);

    try {
      const res = await api.exportPandoc({
        content: markdown,
        sourcePath: currentFilePath,
        outputPath: targetPath,
        format,
        toc,
        numberSections,
        embedPaperCss,
        pdfEngine: format === 'pdf' ? pdfEngine || null : null,
        referenceDoc: preferences.pandocDefaultReferenceDoc.trim() || null,
        extraArgs: preferences.pandocDefaultExtraArgs.trim() || null,
        pandocPath: preferences.pandocPath.trim() || null,
      });
      setExportedPath(res.outputPath);
      showToast(`已导出 ${fmtObj.label}`, 'success');
    } catch (err) {
      setErrorMsg(extractErrorMessage(err));
    } finally {
      setExporting(false);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      {...({ closedby: exporting ? 'none' : 'any' } as Record<string, string>)}
      aria-labelledby="export-dialog-title"
      onCancel={(e) => {
        if (exporting) e.preventDefault();
      }}
      onClose={() => setOpen(false)}
      className="ln-dialog"
    >
      {/* Header */}
      <div className="flex items-center justify-between px-5 py-3.5 border-b border-[var(--border-hairline)]">
        <div>
          <h1 id="export-dialog-title" className="text-[15px] font-semibold text-[var(--ink-primary)]">
            导出文档
          </h1>
          <p className="text-[12px] text-[var(--ink-secondary)] mt-0.5">
            {env === null
              ? '正在检测 Pandoc 环境…'
              : env.available
              ? `${env.version ?? 'Pandoc'} 已就绪`
              : '未检测到 Pandoc，请先安装，或在「设置 → Pandoc 导出」中指定路径'}
          </p>
        </div>
        <IconButton
          tone="danger"
          disabled={exporting}
          onClick={() => setOpen(false)}
          aria-label="关闭导出窗口"
          className="p-1.5"
        >
          <X className="w-4 h-4" />
        </IconButton>
      </div>

      {/* Body */}
      <div className="ln-scroll overflow-y-auto px-5 py-4 flex flex-col gap-4">
        {/* Format Grid (卡片微浮 + 选中强调) */}
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
          {FORMAT_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              disabled={exporting}
              data-selected={format === opt.id ? 'true' : undefined}
              aria-pressed={format === opt.id}
              onClick={() => setFormat(opt.id)}
              className="ln-card-interactive p-2.5 rounded-lg text-left cursor-pointer disabled:cursor-not-allowed disabled:opacity-60"
            >
              <div className="text-[13px] font-medium text-[var(--ink-primary)]">
                {opt.label}
              </div>
              <div className="text-[11px] text-[var(--ink-secondary)] mt-0.5">
                {opt.desc}
              </div>
            </button>
          ))}
        </div>

        {/* Common Options */}
        <div className="flex flex-col gap-2 text-[13px]">
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              disabled={exporting}
              checked={toc}
              onChange={(e) => setToc(e.target.checked)}
              className="accent-[var(--accent)]"
            />
            <span>生成目录</span>
          </label>
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              disabled={exporting}
              checked={numberSections}
              onChange={(e) => setNumberSections(e.target.checked)}
              className="accent-[var(--accent)]"
            />
            <span>章节自动编号</span>
          </label>
          {format === 'html' && (
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                disabled={exporting}
                checked={embedPaperCss}
                onChange={(e) => setEmbedPaperCss(e.target.checked)}
                className="accent-[var(--accent)]"
              />
              <span>内嵌纸墨阅读样式</span>
            </label>
          )}
        </div>

        {/* PDF Engine picker */}
        {format === 'pdf' && (
          <div className="p-3 rounded-lg bg-[var(--bg-sidebar)] border border-[var(--border-hairline)] text-[12.5px]">
            {env === null ? (
              <p className="text-[var(--ink-secondary)] leading-relaxed">
                正在检测本地 PDF 引擎…
              </p>
            ) : env.pdfEngines.length > 0 ? (
              <div className="flex items-center justify-between gap-3">
                <label htmlFor={pdfEngineId} className="text-[var(--ink-secondary)]">
                  本地 PDF 引擎
                </label>
                <select
                  id={pdfEngineId}
                  disabled={exporting}
                  value={pdfEngine}
                  onChange={(e) => setPdfEngine(e.target.value)}
                  className="ln-select px-2.5 py-1 text-[12.5px]"
                >
                  {env.pdfEngines.map((eng) => (
                    <option key={eng} value={eng}>
                      {eng}
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <p className="text-[var(--amber)] leading-relaxed">
                未检测到 PDF 排版引擎（如 <code>Typst</code> 或 <code>XeLaTeX</code>）。
                建议先导出为 <strong>HTML</strong>，再通过浏览器打印为 PDF，或安装 Typst。
              </p>
            )}
          </div>
        )}

        {/* Link to unified Settings for Pandoc path / reference-doc / extra CLI args */}
        <div className="flex items-center justify-between pt-0.5">
          <Button
            variant="ghost"
            size="xs"
            disabled={exporting}
            icon={<Settings2 className="w-3.5 h-3.5" />}
            onClick={() => {
              setOpen(false);
              openSettingsModal('export');
            }}
          >
            前往「设置 → Pandoc 导出」配置路径与模板
          </Button>
        </div>

        {/* Status Feedback (平 — Flat Read-Only Notices) */}
        {errorMsg && (
          <div role="alert" className="ln-notice ln-notice-danger flex items-start gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span className="whitespace-pre-wrap break-all">{errorMsg}</span>
          </div>
        )}

        {exportedPath && (
          <div role="status" className="ln-notice ln-notice-success flex flex-col gap-2">
            <div className="flex items-center gap-1.5 font-medium">
              <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
              <span>导出完成</span>
            </div>
            <p className="text-[11.5px] text-[var(--ink-secondary)] break-all">{exportedPath}</p>
            <div className="flex items-center gap-2 mt-0.5">
              <Button
                variant="default"
                size="xs"
                icon={<ExternalLink className="w-3.5 h-3.5" />}
                onClick={() => openPath(exportedPath)}
              >
                打开文档
              </Button>
              <Button
                variant="default"
                size="xs"
                icon={<FolderOpen className="w-3.5 h-3.5" />}
                onClick={() => revealItemInDir(exportedPath)}
              >
                打开所在文件夹
              </Button>
            </div>
          </div>
        )}
      </div>

      {/* Footer */}
      <div className="flex items-center justify-end gap-2 px-5 py-3 border-t border-[var(--border-hairline)] bg-[var(--bg-sidebar)]">
        <Button
          variant="ghost"
          size="md"
          disabled={exporting}
          onClick={() => setOpen(false)}
        >
          关闭
        </Button>
        <Button
          variant="primary"
          size="md"
          loading={exporting}
          disabled={env !== null && !env.available}
          icon={<Download className="w-3.5 h-3.5" />}
          onClick={handleExport}
        >
          {exporting ? '导出中…' : '导出文档'}
        </Button>
      </div>
    </dialog>
  );
}
