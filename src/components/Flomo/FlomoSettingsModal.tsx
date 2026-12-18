import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, ExternalLink, KeyRound, Plug, RefreshCw, Trash2, X } from 'lucide-react';
import { openUrl } from '@tauri-apps/plugin-opener';
import { useAppStore } from '../../stores/useAppStore';
import { api, extractErrorMessage } from '../../lib/tauri';
import type { McpConnectionTestResult } from '../../types';

export function FlomoSettingsModal() {
  const open = useAppStore((s) => s.flomoSettingsOpen);
  const setOpen = useAppStore((s) => s.setFlomoSettingsOpen);
  const setFlomoMcpConfig = useAppStore((s) => s.setFlomoMcpConfig);
  const showToast = useAppStore((s) => s.showToast);

  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const [endpoint, setEndpoint] = useState('https://flomoapp.com/mcp');
  const [token, setToken] = useState('');
  const [hasToken, setHasToken] = useState(false);
  const [fallbackDays, setFallbackDays] = useState(30);
  const [testing, setTesting] = useState(false);
  const [oauthRunning, setOauthRunning] = useState(false);
  const [reconciling, setReconciling] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testResult, setTestResult] = useState<McpConnectionTestResult | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      setErrorMsg(null);
      setTestResult(null);
      setToken('');
      dialog.showModal();
      api
        .flomoGetMcpConfig()
        .then((cfg) => {
          setEndpoint(cfg.endpoint);
          setHasToken(cfg.hasToken);
          setFallbackDays(cfg.fallbackDays);
          setFlomoMcpConfig(cfg);
        })
        .catch(() => {});
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open, setFlomoMcpConfig]);

  const handleSave = async () => {
    setSaving(true);
    setErrorMsg(null);
    try {
      const cfg = await api.flomoSaveMcpConfig({
        endpoint,
        token: token.trim() ? token.trim() : null,
        fallbackDays,
      });
      setHasToken(cfg.hasToken);
      setFlomoMcpConfig(cfg);
      setToken('');
      showToast('flomo MCP 配置已保存', 'success');
    } catch (err) {
      setErrorMsg(extractErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async () => {
    setTesting(true);
    setErrorMsg(null);
    setTestResult(null);
    try {
      const res = await api.flomoTestMcp(endpoint, token.trim() || undefined);
      setTestResult(res);
    } catch (err) {
      setErrorMsg(extractErrorMessage(err));
    } finally {
      setTesting(false);
    }
  };

  const handleOAuth = async () => {
    setOauthRunning(true);
    setErrorMsg(null);
    try {
      const cfg = await api.flomoOAuthLogin(endpoint);
      setHasToken(cfg.hasToken);
      setFlomoMcpConfig(cfg);
      showToast('flomo OAuth 授权成功', 'success');
    } catch (err) {
      setErrorMsg(extractErrorMessage(err));
    } finally {
      setOauthRunning(false);
    }
  };

  const handleReconcileDeleted = async () => {
    setReconciling(true);
    setErrorMsg(null);
    try {
      const res = await api.flomoReconcileDeleted();
      showToast(
        `核对完成：共检查 ${res.checked} 条已同步卡片，清理 ${res.removed} 条云端已删除笔记`,
        'success'
      );
      const [m, t, st] = await Promise.all([
        api.flomoQueryMemos({ limit: 80, offset: 0 }),
        api.flomoListTags(),
        api.flomoGetStats(),
      ]);
      useAppStore.getState().setFlomoMemos(m);
      useAppStore.getState().setFlomoTags(t);
      useAppStore.getState().setFlomoStats(st);
    } catch (err) {
      setErrorMsg(extractErrorMessage(err));
    } finally {
      setReconciling(false);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      {...({ closedby: 'any' } as Record<string, string>)}
      aria-labelledby="flomo-settings-title"
      onClose={() => setOpen(false)}
      className="fh-dialog"
    >
      <div className="flex items-center justify-between px-5 py-3.5 border-b border-[var(--border-hairline)]">
        <div>
          <h1 id="flomo-settings-title" className="text-[15px] font-semibold text-[var(--ink-primary)]">
            flomo MCP 增量同步设置
          </h1>
          <p className="text-[12px] text-[var(--ink-secondary)] mt-0.5">
            通过官方 Remote MCP（Streamable HTTP）增量拉取最新卡片到本地库
          </p>
        </div>
        <button
          type="button"
          onClick={() => setOpen(false)}
          aria-label="关闭设置窗口"
          className="p-1.5 rounded-md text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)]"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="fh-scroll overflow-y-auto px-5 py-4 flex flex-col gap-3.5 text-[13px]">
        <label className="flex flex-col gap-1">
          <span className="text-[12px] text-[var(--ink-secondary)]">MCP 服务器地址</span>
          <input
            value={endpoint}
            onChange={(e) => setEndpoint(e.target.value)}
            placeholder="https://flomoapp.com/mcp"
            className="px-3 py-1.5 rounded-md bg-[var(--bg-canvas)] border border-[var(--border-strong)] text-[13px]"
          />
        </label>

        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between">
            <span className="text-[12px] text-[var(--ink-secondary)]">
              访问凭证（Token 连接 / OAuth 2.1）
            </span>
            {hasToken && (
              <span className="text-[11px] text-[var(--sage)] flex items-center gap-1">
                <CheckCircle2 className="w-3 h-3" /> 已配置凭证
              </span>
            )}
          </div>
          <input
            type="password"
            value={token}
            onChange={(e) => setToken(e.target.value)}
            placeholder={
              hasToken
                ? '已安全存储（留空保持不变，或输入新 Token 覆盖）'
                : '粘贴 flomo 后台「设置 → MCP / API → Token 连接」密钥'
            }
            className="px-3 py-1.5 rounded-md bg-[var(--bg-canvas)] border border-[var(--border-strong)] text-[13px]"
          />

          <div className="flex items-center gap-2 mt-1">
            <button
              type="button"
              disabled={oauthRunning}
              onClick={handleOAuth}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-[var(--border-strong)] hover:bg-[var(--bg-subtle)] text-[12px] transition-colors"
            >
              <KeyRound className="w-3.5 h-3.5" />
              <span>{oauthRunning ? '等待浏览器授权…' : '使用 OAuth 浏览器授权'}</span>
            </button>
            <button
              type="button"
              onClick={() => openUrl('https://help.flomoapp.com/')}
              className="flex items-center gap-1 px-2.5 py-1.5 rounded-md text-[12px] text-[var(--ink-secondary)] hover:text-[var(--accent)]"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>flomo 开发文档</span>
            </button>
          </div>
        </div>

        <label className="flex items-center justify-between gap-3 pt-1">
          <span className="text-[12px] text-[var(--ink-secondary)]">
            首次增量同步默认回溯天数（无本地记录时）
          </span>
          <input
            type="number"
            min={1}
            max={3650}
            value={fallbackDays}
            onChange={(e) => setFallbackDays(Number(e.target.value) || 30)}
            className="w-24 px-2.5 py-1 rounded-md bg-[var(--bg-canvas)] border border-[var(--border-strong)] text-[13px] tabular-nums"
          />
        </label>

        <div className="flex items-center justify-between gap-3 pt-2 border-t border-[var(--border-hairline)]">
          <div className="text-[12px] text-[var(--ink-secondary)]">
            清理云端已删除的同步笔记
          </div>
          <button
            type="button"
            disabled={reconciling || !hasToken}
            onClick={handleReconcileDeleted}
            className="flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-[var(--border-strong)] hover:bg-[var(--bg-subtle)] disabled:opacity-50 text-[12px] transition-colors"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>{reconciling ? '核对中…' : '核对并清理'}</span>
          </button>
        </div>

        {errorMsg && (
          <div className="p-3 rounded-lg bg-[var(--accent-soft)] border border-[var(--danger)] text-[12px] text-[var(--danger)] whitespace-pre-wrap">
            {errorMsg}
          </div>
        )}

        {testResult && (
          <div className="p-3 rounded-lg bg-[var(--bg-sidebar)] border border-[var(--sage)] text-[12px] flex flex-col gap-1">
            <div className="text-[var(--sage)] font-medium">
              连接成功：{testResult.serverName ?? 'flomo MCP'}{' '}
              {testResult.serverVersion ? `v${testResult.serverVersion}` : ''}
            </div>
            <div className="text-[var(--ink-secondary)]">
              已发现 {testResult.tools.length} 个工具：
              {testResult.tools.map((t) => t.name).join(', ')}
            </div>
          </div>
        )}
      </div>

      <div className="flex items-center justify-between px-5 py-3 border-t border-[var(--border-hairline)] bg-[var(--bg-sidebar)]">
        <button
          type="button"
          disabled={testing}
          onClick={handleTest}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-[var(--border-strong)] hover:bg-[var(--bg-subtle)] text-[12.5px]"
        >
          {testing ? (
            <RefreshCw className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <Plug className="w-3.5 h-3.5" />
          )}
          <span>{testing ? '测试中…' : '测试连接'}</span>
        </button>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="px-3.5 py-1.5 rounded-md text-[13px] text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)]"
          >
            关闭
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={handleSave}
            className="px-4 py-1.5 rounded-md bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white text-[13px] font-medium transition-colors"
          >
            {saving ? '保存中…' : '保存配置'}
          </button>
        </div>
      </div>
    </dialog>
  );
}
