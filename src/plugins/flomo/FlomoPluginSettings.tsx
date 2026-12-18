import { useEffect, useState } from 'react';
import { open as openDialog } from '@tauri-apps/plugin-dialog';
import { openUrl } from '@tauri-apps/plugin-opener';
import {
  CheckCircle2,
  ExternalLink,
  FileArchive,
  KeyRound,
  Plug,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { useAppStore } from '../../stores/useAppStore';
import { api, extractErrorMessage } from '../../lib/tauri';
import type { McpConnectionTestResult } from '../../types';

export function FlomoPluginSettings() {
  const stats = useAppStore((s) => s.flomoStats);
  const setFlomoMcpConfig = useAppStore((s) => s.setFlomoMcpConfig);
  const setFlomoStats = useAppStore((s) => s.setFlomoStats);
  const showToast = useAppStore((s) => s.showToast);

  const [endpoint, setEndpoint] = useState('https://flomoapp.com/mcp');
  const [token, setToken] = useState('');
  const [hasToken, setHasToken] = useState(false);
  const [fallbackDays, setFallbackDays] = useState(30);
  const [testing, setTesting] = useState(false);
  const [oauthRunning, setOauthRunning] = useState(false);
  const [reconciling, setReconciling] = useState(false);
  const [importing, setImporting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testResult, setTestResult] = useState<McpConnectionTestResult | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([api.flomoGetMcpConfig(), api.flomoGetStats()])
      .then(([cfg, st]) => {
        setEndpoint(cfg.endpoint);
        setHasToken(cfg.hasToken);
        setFallbackDays(cfg.fallbackDays);
        setFlomoMcpConfig(cfg);
        setFlomoStats(st);
      })
      .catch(() => {});
  }, [setFlomoMcpConfig, setFlomoStats]);

  const reloadLocalFlomo = async () => {
    try {
      const state = useAppStore.getState();
      const [m, t, st] = await Promise.all([
        api.flomoQueryMemos({
          query: state.flomoSearch,
          tag: state.flomoSelectedTag,
          limit: 80,
          offset: 0,
        }),
        api.flomoListTags(),
        api.flomoGetStats(),
      ]);
      state.setFlomoMemos(m);
      state.setFlomoTags(t);
      state.setFlomoStats(st);
    } catch {
      // ignore
    }
  };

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
      showToast('flomo OAuth 授权成功并已持久化凭证', 'success');
    } catch (err) {
      setErrorMsg(extractErrorMessage(err));
    } finally {
      setOauthRunning(false);
    }
  };

  const handleImportZip = async () => {
    const picked = await openDialog({
      title: '选择 flomo 导出的 ZIP 或 HTML 文件',
      multiple: false,
      filters: [{ name: 'flomo 导出文件', extensions: ['zip', 'html', 'htm'] }],
    });
    if (!picked || typeof picked !== 'string') return;
    setImporting(true);
    setErrorMsg(null);
    try {
      const summary = await api.flomoImportFile(picked);
      showToast(
        `导入完成：共解析 ${summary.totalParsed} 条（新增 ${summary.inserted}，更新 ${summary.updated}）`,
        'success'
      );
      await reloadLocalFlomo();
    } catch (err) {
      setErrorMsg(extractErrorMessage(err));
    } finally {
      setImporting(false);
    }
  };

  const handleReconcileDeleted = async () => {
    setReconciling(true);
    setErrorMsg(null);
    try {
      const res = await api.flomoReconcileDeleted();
      showToast(
        `核对完成：共检查 ${res.checked} 条，清理 ${res.removed} 条云端已删除笔记`,
        'success'
      );
      await reloadLocalFlomo();
    } catch (err) {
      setErrorMsg(extractErrorMessage(err));
    } finally {
      setReconciling(false);
    }
  };

  return (
    <div className="mt-3 pt-3 border-t border-[var(--border-hairline)] flex flex-col gap-3 text-[12.5px]">
      {/* Local database summary + ZIP import */}
      <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)]">
        <div className="text-[12px] text-[var(--ink-secondary)] tabular-nums">
          本地卡片库：<strong className="text-[var(--ink-primary)]">{stats?.totalMemos ?? 0}</strong> 条卡片 ·{' '}
          <strong className="text-[var(--ink-primary)]">{stats?.totalTags ?? 0}</strong> 个标签
        </div>
        <button
          type="button"
          disabled={importing}
          onClick={handleImportZip}
          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-[var(--border-strong)] hover:bg-[var(--bg-subtle)] text-[12px]"
        >
          <FileArchive className="w-3.5 h-3.5" />
          <span>{importing ? '导入中…' : '导入 ZIP / HTML'}</span>
        </button>
      </div>

      {/* MCP Endpoint */}
      <label className="flex flex-col gap-1">
        <span className="text-[12px] text-[var(--ink-secondary)]">MCP 服务器地址</span>
        <input
          value={endpoint}
          onChange={(e) => setEndpoint(e.target.value)}
          placeholder="https://flomoapp.com/mcp"
          className="px-2.5 py-1.5 rounded-md bg-[var(--bg-canvas)] border border-[var(--border-strong)] text-[12.5px]"
        />
      </label>

      {/* Token / OAuth */}
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between">
          <span className="text-[12px] text-[var(--ink-secondary)]">
            访问凭证（OAuth 2.1 / Bearer Token）
          </span>
          {hasToken && (
            <span className="text-[11px] text-[var(--sage)] inline-flex items-center gap-1">
              <CheckCircle2 className="w-3 h-3" /> 已保存凭证
            </span>
          )}
        </div>
        <input
          type="password"
          value={token}
          onChange={(e) => setToken(e.target.value)}
          placeholder={
            hasToken
              ? '已安全持久化（留空保持不变，或输入新 Token 覆盖）'
              : '粘贴 flomo 后台「设置 → MCP / API → Token 连接」密钥'
          }
          className="px-2.5 py-1.5 rounded-md bg-[var(--bg-canvas)] border border-[var(--border-strong)] text-[12.5px]"
        />
        <div className="flex flex-wrap items-center gap-2 mt-0.5">
          <button
            type="button"
            disabled={oauthRunning}
            onClick={handleOAuth}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-[var(--border-strong)] hover:bg-[var(--bg-subtle)] text-[12px]"
          >
            <KeyRound className="w-3.5 h-3.5" />
            <span>{oauthRunning ? '等待浏览器授权…' : 'OAuth 浏览器授权'}</span>
          </button>
          <button
            type="button"
            disabled={testing}
            onClick={handleTest}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-[var(--border-strong)] hover:bg-[var(--bg-subtle)] text-[12px]"
          >
            {testing ? (
              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Plug className="w-3.5 h-3.5" />
            )}
            <span>{testing ? '测试中…' : '测试连接'}</span>
          </button>
          <button
            type="button"
            onClick={() => openUrl('https://help.flomoapp.com/')}
            className="inline-flex items-center gap-1 px-2 py-1 text-[11.5px] text-[var(--ink-secondary)] hover:text-[var(--accent)]"
          >
            <ExternalLink className="w-3 h-3" />
            <span>flomo 文档</span>
          </button>
        </div>
      </div>

      {/* Fallback days & Reconcile */}
      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
        <label className="flex items-center gap-2 text-[12px] text-[var(--ink-secondary)]">
          <span>首次同步回溯天数</span>
          <input
            type="number"
            min={1}
            max={3650}
            value={fallbackDays}
            onChange={(e) => setFallbackDays(Number(e.target.value) || 30)}
            className="w-20 px-2 py-1 rounded-md bg-[var(--bg-canvas)] border border-[var(--border-strong)] text-[12.5px] tabular-nums text-[var(--ink-primary)]"
          />
        </label>

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={reconciling || !hasToken}
            onClick={handleReconcileDeleted}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-[var(--border-strong)] hover:bg-[var(--bg-subtle)] disabled:opacity-50 text-[12px]"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>{reconciling ? '核对中…' : '清理云端已删笔记'}</span>
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={handleSave}
            className="px-3 py-1 rounded-md bg-[var(--accent)] hover:bg-[var(--accent-hover)] disabled:opacity-50 text-white text-[12px] font-medium"
          >
            {saving ? '保存中…' : '保存 MCP 配置'}
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="p-2.5 rounded-lg bg-[var(--accent-soft)] border border-[var(--danger)] text-[12px] text-[var(--danger)] whitespace-pre-wrap">
          {errorMsg}
        </div>
      )}

      {testResult && (
        <div className="p-2.5 rounded-lg bg-[var(--bg-canvas)] border border-[var(--sage)] text-[12px] flex flex-col gap-0.5">
          <div className="text-[var(--sage)] font-medium">
            连接成功：{testResult.serverName ?? 'flomo MCP'}{' '}
            {testResult.serverVersion ? `v${testResult.serverVersion}` : ''}
          </div>
          <div className="text-[var(--ink-secondary)]">
            已发现 {testResult.tools.length} 个工具：{testResult.tools.map((t) => t.name).join(', ')}
          </div>
        </div>
      )}
    </div>
  );
}
