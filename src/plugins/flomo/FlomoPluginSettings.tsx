import { useEffect, useId, useState } from 'react';
import { open as openDialog } from '@tauri-apps/plugin-dialog';
import { openUrl } from '@tauri-apps/plugin-opener';
import {
  CheckCircle2,
  ExternalLink,
  FileArchive,
  KeyRound,
  Plug,
  Trash2,
} from 'lucide-react';
import { useAppStore } from '../../stores/useAppStore';
import { api, extractErrorMessage } from '../../lib/tauri';
import { Button } from '../../components/ui';
import type { McpConnectionTestResult } from '../../types';

export function FlomoPluginSettings() {
  const stats = useAppStore((s) => s.flomoStats);
  const setFlomoMcpConfig = useAppStore((s) => s.setFlomoMcpConfig);
  const setFlomoStats = useAppStore((s) => s.setFlomoStats);
  const showToast = useAppStore((s) => s.showToast);

  const tokenInputId = useId();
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
      showToast('同步配置已保存', 'success');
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
      showToast('授权成功，已保存登录凭证', 'success');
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
        `导入完成：${summary.totalParsed} 条卡片（新增 ${summary.inserted} 条、更新 ${summary.updated} 条）`,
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
        `核对完成：检查 ${res.checked} 条卡片，清理 ${res.removed} 条已删卡片`,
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
        <Button
          variant="default"
          size="xs"
          loading={importing}
          icon={<FileArchive className="w-3.5 h-3.5" />}
          onClick={handleImportZip}
        >
          {importing ? '导入中…' : '导入导出包'}
        </Button>
      </div>

      {/* MCP Endpoint */}
      <label className="flex flex-col gap-1">
        <span className="text-[12px] text-[var(--ink-secondary)]">同步服务地址</span>
        <input
          value={endpoint}
          onChange={(e) => setEndpoint(e.target.value)}
          placeholder="https://flomoapp.com/mcp"
          className="ln-input px-2.5 py-1.5 text-[12.5px]"
        />
      </label>

      {/* Token / OAuth */}
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between">
          <label htmlFor={tokenInputId} className="text-[12px] text-[var(--ink-secondary)]">
            访问凭证（授权或 Token）
          </label>
          {hasToken && (
            <span className="text-[11px] text-[var(--sage)] inline-flex items-center gap-1">
              <CheckCircle2 className="w-3 h-3" /> 已保存凭证
            </span>
          )}
        </div>
        <input
          id={tokenInputId}
          type="password"
          value={token}
          onChange={(e) => setToken(e.target.value)}
          placeholder={
            hasToken
              ? '已保存凭证（留空保持不变，输入新 Token 将覆盖）'
              : '粘贴 flomo 后台「设置 → MCP / API → Token 连接」密钥'
          }
          className="ln-input px-2.5 py-1.5 text-[12.5px]"
        />
        <div className="flex flex-wrap items-center gap-2 mt-0.5">
          <Button
            variant="default"
            size="xs"
            loading={oauthRunning}
            icon={<KeyRound className="w-3.5 h-3.5" />}
            onClick={handleOAuth}
          >
            {oauthRunning ? '等待浏览器授权…' : '通过浏览器授权'}
          </Button>
          <Button
            variant="default"
            size="xs"
            loading={testing}
            icon={<Plug className="w-3.5 h-3.5" />}
            onClick={handleTest}
          >
            {testing ? '测试中…' : '测试连接'}
          </Button>
          <Button
            variant="ghost"
            size="xs"
            icon={<ExternalLink className="w-3 h-3" />}
            onClick={() => openUrl('https://help.flomoapp.com/')}
          >
            查看帮助文档
          </Button>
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
            className="ln-input w-20 px-2 py-1 text-[12.5px] tabular-nums"
          />
        </label>

        <div className="flex items-center gap-2">
          <Button
            variant="default"
            size="xs"
            loading={reconciling}
            disabled={!hasToken}
            icon={<Trash2 className="w-3.5 h-3.5" />}
            onClick={handleReconcileDeleted}
          >
            {reconciling ? '核对中…' : '清理已删卡片'}
          </Button>
          <Button
            variant="primary"
            size="xs"
            loading={saving}
            onClick={handleSave}
          >
            {saving ? '保存中…' : '保存同步配置'}
          </Button>
        </div>
      </div>

      {errorMsg && (
        <div role="alert" className="ln-notice ln-notice-danger whitespace-pre-wrap">
          {errorMsg}
        </div>
      )}

      {testResult && (
        <div role="status" className="ln-notice ln-notice-success flex flex-col gap-0.5">
          <div className="font-medium">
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
