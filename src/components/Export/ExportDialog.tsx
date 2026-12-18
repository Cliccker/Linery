import { useEffect, useRef, useState } from 'react';
import { save } from '@tauri-apps/plugin-dialog';
import { openPath, revealItemInDir } from '@tauri-apps/plugin-opener';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Download,
  ExternalLink,
  FolderOpen,
  X,
} from 'lucide-react';
import { useAppStore } from '../../stores/useAppStore';
import { api, extractErrorMessage } from '../../lib/tauri';
import type { PandocEnvInfo } from '../../types';

const FORMAT_OPTIONS = [
  { id: 'docx', label: 'Word 文档', ext: 'docx', desc: 'Microsoft Word (.docx)' },
  { id: 'html', label: '网页文档', ext: 'html', desc: '单文件独立 HTML (.html)' },
  { id: 'pdf', label: 'PDF 文档', ext: 'pdf', desc: '需本地 PDF 引擎 (.pdf)' },
  { id: 'epub', label: '电子书', ext: 'epub', desc: 'EPUB 3 电子书 (.epub)' },
  { id: 'latex', label: 'LaTeX', ext: 'tex', desc: 'LaTeX 源码 (.tex)' },
  { id: 'rtf', label: 'RTF 富文本', ext: 'rtf', desc: '通用富文本 (.rtf)' },
] as const;

export function ExportDialog() {
  const open = useAppStore((s) => s.exportModalOpen);
  const setOpen = useAppStore((s) => s.setExportModalOpen);
  const markdown = useAppStore((s) => s.markdown);
  const currentFilePath = useAppStore((s) => s.currentFilePath);
  const currentFileName = useAppStore((s) => s.currentFileName);
  const showToast = useAppStore((s) => s.showToast);

  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const [env, setEnv] = useState<PandocEnvInfo | null>(null);
  const [format, setFormat] = useState<string>('docx');
  const [toc, setToc] = useState(false);
  const [numberSections, setNumberSections] = useState(false);
  const [embedPaperCss, setEmbedPaperCss] = useState(true);
  const [pdfEngine, setPdfEngine] = useState<string>('');
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [pandocPath, setPandocPath] = useState('');
  const [referenceDoc, setReferenceDoc] = useState('');
  const [extraArgs, setExtraArgs] = useState('');

  const [exporting, setExporting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [exportedPath, setExportedPath] = useState<string | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      setErrorMsg(null);
      setExportedPath(null);
      dialog.showModal();
      api
        .detectPandoc(pandocPath || null)
        .then((info) => {
          setEnv(info);
          if (info.pdfEngines.length > 0 && !pdfEngine) {
            setPdfEngine(info.pdfEngines[0]);
          }
        })
        .catch(() => {});
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open, pandocPath, pdfEngine]);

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
        referenceDoc: referenceDoc.trim() || null,
        extraArgs: extraArgs.trim() || null,
        pandocPath: pandocPath.trim() || null,
      });
      setExportedPath(res.outputPath);
      showToast(`已成功导出 ${fmtObj.label}`, 'success');
    } catch (err) {
      setErrorMsg(extractErrorMessage(err));
    } finally {
      setExporting(false);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      {...({ closedby: 'any' } as Record<string, string>)}
      aria-labelledby="export-dialog-title"
      onClose={() => setOpen(false)}
      className="fh-dialog"
    >
      {/* Header */}
      <div className="flex items-center justify-between px-5 py-3.5 border-b border-[var(--border-hairline)]">
        <div>
          <h1 id="export-dialog-title" className="text-[15px] font-semibold text-[var(--ink-primary)]">
            使用 Pandoc 导出文档
          </h1>
          <p className="text-[12px] text-[var(--ink-secondary)] mt-0.5">
            {env?.available
              ? `${env.version ?? 'Pandoc'} 已就绪`
              : '未检测到 Pandoc，请安装或在高级选项中指定路径'}
          </p>
        </div>
        <button
          type="button"
          onClick={() => setOpen(false)}
          aria-label="关闭导出窗口"
          className="p-1.5 rounded-md text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)]"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Body */}
      <div className="fh-scroll overflow-y-auto px-5 py-4 flex flex-col gap-4">
        {/* Format Grid */}
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
          {FORMAT_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setFormat(opt.id)}
              className={`p-2.5 rounded-lg border text-left transition-colors ${
                format === opt.id
                  ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
                  : 'border-[var(--border-hairline)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-subtle)]'
              }`}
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
              checked={toc}
              onChange={(e) => setToc(e.target.checked)}
              className="accent-[var(--accent)]"
            />
            <span>自动生成目录（`--toc`）</span>
          </label>
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={numberSections}
              onChange={(e) => setNumberSections(e.target.checked)}
              className="accent-[var(--accent)]"
            />
            <span>自动为章节标题编号（`--number-sections`）</span>
          </label>
          {format === 'html' && (
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={embedPaperCss}
                onChange={(e) => setEmbedPaperCss(e.target.checked)}
                className="accent-[var(--accent)]"
              />
              <span>内嵌「纸墨人文」阅读排版样式</span>
            </label>
          )}
        </div>

        {/* PDF Engine picker */}
        {format === 'pdf' && (
          <div className="p-3 rounded-lg bg-[var(--bg-sidebar)] border border-[var(--border-hairline)] text-[12.5px]">
            {env && env.pdfEngines.length > 0 ? (
              <div className="flex items-center justify-between gap-3">
                <span className="text-[var(--ink-secondary)]">本地 PDF 引擎</span>
                <select
                  value={pdfEngine}
                  onChange={(e) => setPdfEngine(e.target.value)}
                  className="px-2.5 py-1 rounded-md bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-[var(--ink-primary)]"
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
                未在系统 PATH 中检测到 PDF 引擎（如 <code>typst</code> 或 <code>xelatex</code>）。
                建议先导出为 <strong>HTML（内嵌纸墨样式）</strong> 后用浏览器打印为 PDF，或安装 Typst。
              </p>
            )}
          </div>
        )}

        {/* Advanced */}
        <div>
          <button
            type="button"
            onClick={() => setShowAdvanced((v) => !v)}
            className="flex items-center gap-1 text-[12px] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
          >
            {showAdvanced ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
            <span>高级 Pandoc 选项</span>
          </button>

          {showAdvanced && (
            <div className="mt-2.5 flex flex-col gap-2.5 p-3 rounded-lg bg-[var(--bg-sidebar)] border border-[var(--border-hairline)]">
              <label className="flex flex-col gap-1 text-[12px]">
                <span className="text-[var(--ink-secondary)]">自定义 Pandoc 可执行路径（留空则使用 PATH）</span>
                <input
                  value={pandocPath}
                  onChange={(e) => setPandocPath(e.target.value)}
                  placeholder="pandoc"
                  className="px-2.5 py-1.5 rounded-md bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-[12.5px]"
                />
              </label>
              {format === 'docx' && (
                <label className="flex flex-col gap-1 text-[12px]">
                  <span className="text-[var(--ink-secondary)]">Word 样式模板（--reference-doc）</span>
                  <input
                    value={referenceDoc}
                    onChange={(e) => setReferenceDoc(e.target.value)}
                    placeholder="可选：本地 .docx 模板路径"
                    className="px-2.5 py-1.5 rounded-md bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-[12.5px]"
                  />
                </label>
              )}
              <label className="flex flex-col gap-1 text-[12px]">
                <span className="text-[var(--ink-secondary)]">额外 CLI 参数</span>
                <input
                  value={extraArgs}
                  onChange={(e) => setExtraArgs(e.target.value)}
                  placeholder="例如 --shift-heading-level-by=-1"
                  className="px-2.5 py-1.5 rounded-md bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-[12.5px]"
                />
              </label>
            </div>
          )}
        </div>

        {/* Status Feedback */}
        {errorMsg && (
          <div className="flex items-start gap-2 p-3 rounded-lg bg-[var(--accent-soft)] border border-[var(--danger)] text-[12.5px] text-[var(--danger)]">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span className="whitespace-pre-wrap break-all">{errorMsg}</span>
          </div>
        )}

        {exportedPath && (
          <div className="flex flex-col gap-2 p-3 rounded-lg bg-[var(--bg-sidebar)] border border-[var(--sage)] text-[12.5px]">
            <div className="flex items-center gap-1.5 text-[var(--sage)] font-medium">
              <CheckCircle2 className="w-4 h-4" />
              <span>导出完成</span>
            </div>
            <p className="text-[11.5px] text-[var(--ink-secondary)] break-all">{exportedPath}</p>
            <div className="flex items-center gap-2 mt-1">
              <button
                type="button"
                onClick={() => openPath(exportedPath)}
                className="flex items-center gap-1 px-2.5 py-1 rounded-md bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-[12px] hover:bg-[var(--bg-subtle)]"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>打开文件</span>
              </button>
              <button
                type="button"
                onClick={() => revealItemInDir(exportedPath)}
                className="flex items-center gap-1 px-2.5 py-1 rounded-md bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-[12px] hover:bg-[var(--bg-subtle)]"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                <span>在文件夹中显示</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Footer */}
      <div className="flex items-center justify-end gap-2 px-5 py-3 border-t border-[var(--border-hairline)] bg-[var(--bg-sidebar)]">
        <button
          type="button"
          onClick={() => setOpen(false)}
          className="px-3.5 py-1.5 rounded-md text-[13px] text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)]"
        >
          关闭
        </button>
        <button
          type="button"
          disabled={exporting || (env !== null && !env.available)}
          onClick={handleExport}
          className="flex items-center gap-1.5 px-4 py-1.5 rounded-md bg-[var(--accent)] hover:bg-[var(--accent-hover)] disabled:opacity-50 text-white text-[13px] font-medium transition-colors"
        >
          <Download className="w-3.5 h-3.5" />
          <span>{exporting ? '导出中…' : '选择位置并导出'}</span>
        </button>
      </div>
    </dialog>
  );
}
