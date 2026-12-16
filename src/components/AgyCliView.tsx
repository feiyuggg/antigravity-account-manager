import {
  AlertTriangle,
  AppWindow,
  ArrowRight,
  BarChart3,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  FileCode2,
  Link2,
  Loader2,
  RefreshCw,
  Shield,
  ShieldCheck,
  Terminal,
  Unlink,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { getMessages } from '../../shared/i18n';
import type {
  AccountProfile,
  AgyCliState,
  AgyCliUsageBucket,
  ProfileSessionStatus,
  ResolvedLanguage,
} from '../../shared/types';

interface AgyCliViewProps {
  lang: ResolvedLanguage;
  platform: string;
  accounts: AccountProfile[];
  activeAccountId: string | null;
  sessionStatuses: Record<string, ProfileSessionStatus>;
  agyCliState: AgyCliState;
  onRefresh: () => void;
  onUse: (accountId: string) => void;
  onCheckStatus: (options?: { accountId?: string; all?: boolean }) => void;
  onCheckUsage: (options?: { accountId?: string; all?: boolean }) => void;
  onInstallHook: () => void;
  onUninstallHook: () => void;
  onClearFeedback: () => void;
  onGetLaunchCommand: (accountId: string) => Promise<string>;
  onCopyText: (text: string) => Promise<void>;
  onOpenSettings: () => void;
  onGoToDashboard: () => void;
}

function formatCompactPath(targetPath: string): string {
  return targetPath
    .replace(/^\/Users\/[^/]+/, '~')
    .replace(/^\/home\/[^/]+/, '~')
    .replace(/^[A-Za-z]:\\Users\\[^\\]+/, '~');
}

function formatDateTime(iso: string | undefined, lang: ResolvedLanguage, neverLabel: string): string {
  if (!iso) return neverLabel;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return neverLabel;
  return d.toLocaleString(lang === 'zh-CN' ? 'zh-CN' : 'en-US', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatResetTime(
  rawResetTime: string | undefined,
  lang: ResolvedLanguage,
): { label: string; title?: string } | null {
  if (!rawResetTime) return null;
  const trimmed = rawResetTime.trim();
  if (!trimmed) return null;

  const looksLikeTimestamp =
    /\d{4}-\d{2}-\d{2}/.test(trimmed) || trimmed.endsWith('Z') || /[+-]\d{2}:?\d{2}$/.test(trimmed);

  if (looksLikeTimestamp) {
    const parsed = new Date(trimmed);
    if (!Number.isNaN(parsed.getTime())) {
      const exactTitle = parsed.toLocaleString(lang === 'zh-CN' ? 'zh-CN' : 'en-US', {
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      });
      const diffMs = parsed.getTime() - Date.now();
      if (diffMs <= 0) {
        return { label: lang === 'zh-CN' ? '即将重置' : 'soon', title: exactTitle };
      }
      if (diffMs < 60_000) {
        return { label: lang === 'zh-CN' ? '<1分钟' : '<1m', title: exactTitle };
      }
      if (diffMs < 3_600_000) {
        const mins = Math.ceil(diffMs / 60_000);
        return {
          label: lang === 'zh-CN' ? `${mins}分钟` : `${mins}m`,
          title: exactTitle,
        };
      }
      if (diffMs < 48 * 3_600_000) {
        const hours = Math.floor(diffMs / 3_600_000);
        const mins = Math.floor((diffMs % 3_600_000) / 60_000);
        return {
          label:
            lang === 'zh-CN'
              ? mins > 0
                ? `${hours}小时${mins}分`
                : `${hours}小时`
              : mins > 0
                ? `${hours}h ${mins}m`
                : `${hours}h`,
          title: exactTitle,
        };
      }
      const days = Math.floor(diffMs / 86_400_000);
      const hours = Math.floor((diffMs % 86_400_000) / 3_600_000);
      return {
        label:
          lang === 'zh-CN'
            ? hours > 0
              ? `${days}天${hours}小时`
              : `${days}天`
            : hours > 0
              ? `${days}d ${hours}h`
              : `${days}d`,
        title: exactTitle,
      };
    }
  }

  return { label: trimmed };
}

function getBucketPercent(bucket: AgyCliUsageBucket): number {
  if (!Number.isFinite(bucket.remainingFraction)) return 0;
  return Math.max(0, Math.min(100, Math.round(bucket.remainingFraction * 100)));
}

function getBucketTone(pct: number): 'good' | 'warn' | 'danger' {
  if (pct > 50) return 'good';
  if (pct > 20) return 'warn';
  return 'danger';
}

export function AgyCliView({
  lang,
  platform,
  accounts,
  activeAccountId,
  sessionStatuses,
  agyCliState,
  onRefresh,
  onUse,
  onCheckStatus,
  onCheckUsage,
  onInstallHook,
  onUninstallHook,
  onClearFeedback,
  onGetLaunchCommand,
  onCopyText,
  onOpenSettings,
  onGoToDashboard,
}: AgyCliViewProps) {
  const c = getMessages(lang).agyCli;
  const [copiedAccountId, setCopiedAccountId] = useState<string | null>(null);
  const [outputExpanded, setOutputExpanded] = useState(false);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const isWindows = platform === 'win32';
  const activeCliAccount = accounts.find((a) => a.id === agyCliState.activeAccountId);
  const activeCliStatus = activeCliAccount
    ? agyCliState.statuses[activeCliAccount.id]
    : undefined;
  const activeCliSession = activeCliAccount
    ? sessionStatuses[activeCliAccount.id]
    : undefined;
  const activeCliEmail =
    activeCliStatus?.email || activeCliSession?.detectedEmail || activeCliAccount?.emailHint;

  const { shellHook } = agyCliState;
  const compactRcPath = shellHook.rcFilePath
    ? formatCompactPath(shellHook.rcFilePath)
    : isWindows
      ? '$PROFILE'
      : '~/.zshrc';

  const hasFeedback = Boolean(
    agyCliState.busy || agyCliState.error || agyCliState.message || agyCliState.output,
  );
  const hasOutput = Boolean(agyCliState.output && agyCliState.output.trim().length > 0);

  const isCheckingAllStatus =
    agyCliState.busy && agyCliState.activeOp === 'status' && !agyCliState.targetAccountId;
  const isCheckingAllUsage =
    agyCliState.busy && agyCliState.activeOp === 'usage' && !agyCliState.targetAccountId;
  const isInstallingHook = agyCliState.busy && agyCliState.activeOp === 'install_hook';
  const isUninstallingHook = agyCliState.busy && agyCliState.activeOp === 'uninstall_hook';

  const handleCopyCommand = async (accountId: string) => {
    try {
      const cmd = await onGetLaunchCommand(accountId);
      if (!cmd) return;
      await onCopyText(cmd);
      setCopiedAccountId(accountId);
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = setTimeout(() => {
        setCopiedAccountId((prev) => (prev === accountId ? null : prev));
      }, 1800);
    } catch {
      // Clipboard/IPC errors are handled by main process feedback if any
    }
  };

  return (
    <div className="container">
      {/* 100% Google Antigravity Compliance Banner */}
      <section className="notice-banner good compliance-banner">
        <div className="compliance-content">
          <div className="compliance-header">
            <ShieldCheck size={15} className="compliance-icon" />
            <strong>{c.complianceTitle}</strong>
          </div>
          <div className="compliance-desc">{c.complianceDesc}</div>
          {isWindows && (
            <div className="compliance-win-note">
              <AlertTriangle size={13} style={{ flexShrink: 0, marginTop: '1px' }} />
              <span>{c.windowsCaveat}</span>
            </div>
          )}
        </div>
      </section>

      {/* Active CLI Hero Card */}
      <section className="card hero-card hero-card-agy-cli">
        <div className="hero-top">
          <div className="hero-identity">
            <div
              className="avatar-dot"
              style={{
                background: activeCliAccount?.color ?? 'linear-gradient(135deg, #0ea5e9, #2563eb)',
              }}
            >
              {activeCliAccount ? (
                activeCliAccount.nickname.slice(0, 1).toUpperCase()
              ) : (
                <Terminal size={20} />
              )}
            </div>
            <div style={{ minWidth: 0 }}>
              <h2 className="hero-title">
                <span>
                  {agyCliState.installed
                    ? c.bannerTitle(activeCliAccount?.nickname)
                    : c.bannerMissingCli}
                </span>
                {activeCliAccount && (
                  <span className="chip">
                    <Shield size={11} />
                    {activeCliAccount.isolationMode === 'isolated'
                      ? c.isolationIsolated
                      : c.isolationSystem}
                  </span>
                )}
                {agyCliState.installed && (
                  <span className="chip good">
                    <Terminal size={11} />
                    {c.bannerCliVersion(agyCliState.version)}
                  </span>
                )}
                <span className={`chip ${shellHook.installed ? 'good' : 'warn'}`}>
                  {shellHook.installed ? <Link2 size={11} /> : <Unlink size={11} />}
                  {shellHook.installed ? c.hookInstalledChip : c.hookMissingChip}
                </span>
              </h2>
              <div className="hero-sub">
                {activeCliEmail && activeCliEmail !== activeCliAccount?.nickname && (
                  <span>{activeCliEmail}</span>
                )}
                {agyCliState.binaryPath && (
                  <span className="mono" title={agyCliState.binaryPath}>
                    <Terminal size={11} style={{ verticalAlign: '-1px', marginRight: 4 }} />
                    {formatCompactPath(agyCliState.binaryPath)}
                  </span>
                )}
                {shellHook.rcFilePath && (
                  <span
                    className="mono"
                    title={
                      shellHook.rcFilesUpdated.length > 1
                        ? shellHook.rcFilesUpdated.join(', ')
                        : shellHook.rcFilePath
                    }
                  >
                    <FileCode2 size={11} style={{ verticalAlign: '-1px', marginRight: 4 }} />
                    {c.hookRcLabel}
                    {compactRcPath}
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="action-group">
            <button
              type="button"
              className="btn icon-btn"
              disabled={agyCliState.busy}
              onClick={onRefresh}
              title={c.refreshBtn}
              aria-label={c.refreshBtn}
            >
              <RefreshCw
                size={14}
                className={agyCliState.busy && agyCliState.activeOp === 'refresh' ? 'spin' : ''}
              />
            </button>

            {agyCliState.installed && accounts.length > 0 && (
              <>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={agyCliState.busy}
                  onClick={() => onCheckStatus({ all: true })}
                  title={c.checkAllStatusTitle}
                >
                  {isCheckingAllStatus ? (
                    <Loader2 size={13} className="spin" />
                  ) : (
                    <ShieldCheck size={13} />
                  )}
                  {isCheckingAllStatus ? c.checkingStatusBtn : c.checkAllStatusBtn}
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={agyCliState.busy}
                  onClick={() => onCheckUsage({ all: true })}
                  title={c.checkAllUsageTitle}
                >
                  {isCheckingAllUsage ? (
                    <Loader2 size={13} className="spin" />
                  ) : (
                    <BarChart3 size={13} />
                  )}
                  {isCheckingAllUsage ? c.checkingUsageBtn : c.checkAllUsageBtn}
                </button>
              </>
            )}

            {!agyCliState.installed && (
              <button type="button" className="btn btn-primary btn-sm" onClick={onOpenSettings}>
                {c.openSettingsBtn}
              </button>
            )}
          </div>
        </div>

        {/* Shell Hook Management Strip */}
        <div className="cli-hook-strip">
          <div className="cli-hook-hint">
            {shellHook.installed ? (
              shellHook.needsReloadHint ? (
                <span className="cli-hook-reload">{c.hookReloadHint(compactRcPath, isWindows)}</span>
              ) : (
                <span>{c.hookActiveHint}</span>
              )
            ) : (
              <span>{c.hookMissingHint}</span>
            )}
          </div>
          <div className="action-group">
            {!shellHook.installed ? (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={agyCliState.busy || !agyCliState.installed}
                onClick={onInstallHook}
              >
                {isInstallingHook ? (
                  <Loader2 size={13} className="spin" />
                ) : (
                  <Link2 size={13} />
                )}
                {isInstallingHook ? c.hookInstallingBtn : c.hookInstallBtn}
              </button>
            ) : (
              <>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={agyCliState.busy || !agyCliState.installed}
                  onClick={onInstallHook}
                >
                  {isInstallingHook ? (
                    <Loader2 size={13} className="spin" />
                  ) : (
                    <Link2 size={13} />
                  )}
                  {isInstallingHook ? c.hookInstallingBtn : c.hookReinstallBtn}
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-danger"
                  disabled={agyCliState.busy}
                  onClick={onUninstallHook}
                >
                  {isUninstallingHook ? (
                    <Loader2 size={13} className="spin" />
                  ) : (
                    <Unlink size={13} />
                  )}
                  {isUninstallingHook ? c.hookUninstallingBtn : c.hookUninstallBtn}
                </button>
              </>
            )}
          </div>
        </div>
      </section>

      {/* Feedback / Collapsible Output Banner */}
      {hasFeedback && (
        <div
          className={`notice-banner ${agyCliState.error ? 'warn' : ''}`}
          style={{ alignItems: 'flex-start' }}
        >
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              {agyCliState.busy && <Loader2 size={14} className="spin" />}
              <span>{agyCliState.error || agyCliState.message}</span>
            </div>
            {hasOutput && outputExpanded && (
              <pre className="terminal-box mono" style={{ marginTop: '8px' }}>
                {agyCliState.output}
              </pre>
            )}
          </div>
          <div className="action-group">
            {hasOutput && (
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setOutputExpanded((v) => !v)}
              >
                {outputExpanded ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
                {outputExpanded ? c.toggleOutputHide : c.toggleOutputShow}
              </button>
            )}
            {!agyCliState.busy && (
              <button type="button" className="btn btn-sm" onClick={onClearFeedback}>
                {c.dismissNoticeBtn}
              </button>
            )}
          </div>
        </div>
      )}

      {/* Not Installed vs Account Grid */}
      {!agyCliState.installed ? (
        <section className="card" style={{ padding: '28px', textAlign: 'center' }}>
          <Terminal size={30} style={{ color: 'var(--accent)', marginBottom: '10px' }} />
          <div style={{ fontSize: '15px', fontWeight: 650, marginBottom: '6px' }}>
            {c.notInstalledTitle}
          </div>
          <div
            style={{
              fontSize: '12.5px',
              color: 'var(--text-muted)',
              maxWidth: '540px',
              margin: '0 auto 18px',
              lineHeight: 1.6,
            }}
          >
            {c.notInstalledDesc}
          </div>
          <div className="action-group" style={{ justifyContent: 'center' }}>
            <button type="button" className="btn btn-primary" onClick={onOpenSettings}>
              {c.openSettingsBtn}
            </button>
            <button type="button" className="btn" onClick={onRefresh}>
              <RefreshCw size={13} />
              {c.refreshBtn}
            </button>
          </div>
        </section>
      ) : (
        <>
          <div className="section-header">
            <div>
              <h2 className="section-title">{c.sectionTitle(accounts.length)}</h2>
              <div className="section-subtitle">{c.sectionSubtitle}</div>
            </div>
          </div>

          {accounts.length === 0 ? (
            <section className="card" style={{ padding: '28px', textAlign: 'center' }}>
              <Terminal size={28} style={{ color: 'var(--accent)', marginBottom: '10px' }} />
              <div style={{ fontSize: '15px', fontWeight: 650, marginBottom: '6px' }}>
                {c.emptyTitle}
              </div>
              <div
                style={{
                  fontSize: '12.5px',
                  color: 'var(--text-muted)',
                  maxWidth: '520px',
                  margin: '0 auto 16px',
                  lineHeight: 1.6,
                }}
              >
                {c.emptyDesc}
              </div>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={onGoToDashboard}
              >
                {c.goToDashboardBtn}
                <ArrowRight size={13} />
              </button>
            </section>
          ) : (
            <div className="accounts-grid">
              {accounts.map((account) => {
                const isCliActive = account.id === agyCliState.activeAccountId;
                const isAppActive = account.id === activeAccountId;
                const cliStatus = agyCliState.statuses[account.id];
                const session = sessionStatuses[account.id];
                const isBusyThis =
                  agyCliState.busy && agyCliState.targetAccountId === account.id;
                const isCopied = copiedAccountId === account.id;

                const emailDisplay =
                  cliStatus?.email ||
                  session?.detectedEmail ||
                  account.emailHint ||
                  c.emailFallback;

                let loginLabel: string;
                let loginChipClass: string;
                if (!cliStatus) {
                  loginLabel = c.loginUnknown;
                  loginChipClass = '';
                } else if (cliStatus.error) {
                  loginLabel = c.loginError;
                  loginChipClass = 'warn';
                } else if (cliStatus.authenticated) {
                  loginLabel = c.loginSignedIn;
                  loginChipClass = 'good';
                } else {
                  loginLabel = c.loginSignedOut;
                  loginChipClass = 'warn';
                }

                const usageGroups = cliStatus?.usageGroups ?? [];
                const hasUsageBuckets = usageGroups.some((g) => g.buckets.length > 0);
                const hasSummaryText = Boolean(
                  cliStatus?.usageSummaryText && cliStatus.usageSummaryText.trim().length > 0,
                );

                return (
                  <article
                    key={account.id}
                    className={`card account-card ${isCliActive ? 'is-active' : ''}`}
                  >
                    <div className="account-card-head">
                      <div className="account-card-left">
                        <div className="avatar-sm" style={{ background: account.color }}>
                          {account.nickname.slice(0, 1).toUpperCase()}
                        </div>
                        <div style={{ minWidth: 0 }}>
                          <div className="account-name">{account.nickname}</div>
                          <div className="account-email" title={emailDisplay}>
                            {emailDisplay}
                          </div>
                        </div>
                      </div>

                      <div className="account-badges">
                        {isCliActive && (
                          <span className="chip accent">
                            <Terminal size={11} />
                            {c.cliActiveChip}
                          </span>
                        )}
                        {isAppActive && (
                          <span className="chip good">
                            <AppWindow size={11} />
                            {c.appActiveChip}
                          </span>
                        )}
                        <span
                          className={`chip ${loginChipClass}`}
                          title={cliStatus?.error || cliStatus?.statusMessage || undefined}
                        >
                          {loginLabel}
                        </span>
                      </div>
                    </div>

                    <div className="cli-card-meta-chips">
                      <span className="chip">
                        <Shield size={11} />
                        {account.isolationMode === 'isolated'
                          ? c.isolationIsolated
                          : c.isolationSystem}
                      </span>
                      {cliStatus?.authMethod && (
                        <span className="chip">
                          {c.authMethodPrefix}
                          {cliStatus.authMethod}
                        </span>
                      )}
                      {cliStatus?.checkedAt && (
                        <span className="cli-meta-timestamp">
                          {c.checkedAtPrefix}
                          {formatDateTime(cliStatus.checkedAt, lang, c.never)}
                        </span>
                      )}
                    </div>

                    {cliStatus?.error && (
                      <div
                        className="notice-banner warn"
                        style={{ padding: '7px 10px', fontSize: '11.5px' }}
                      >
                        <span>{cliStatus.error}</span>
                      </div>
                    )}

                    {/* Official Quota Usage Panel */}
                    <div className="cli-usage-panel">
                      <div className="cli-usage-header">
                        <span className="cli-usage-title">
                          <BarChart3 size={12} />
                          {c.usageSectionTitle}
                        </span>
                        {cliStatus?.usageCheckedAt && (
                          <span className="cli-usage-updated">
                            {c.usageCheckedAtPrefix}
                            {formatDateTime(cliStatus.usageCheckedAt, lang, c.never)}
                          </span>
                        )}
                      </div>

                      {cliStatus?.usageError ? (
                        <div className="cli-usage-error">
                          {c.usageErrorPrefix}
                          {cliStatus.usageError}
                        </div>
                      ) : hasUsageBuckets ? (
                        <div className="cli-usage-groups">
                          {usageGroups
                            .filter((group) => group.buckets.length > 0)
                            .map((group) => (
                              <div key={group.name} className="cli-usage-group">
                                <div
                                  className="cli-usage-group-name"
                                  title={group.description || undefined}
                                >
                                  {group.name}
                                </div>
                                <div className="cli-usage-buckets">
                                  {group.buckets.map((bucket) => {
                                    const pct = getBucketPercent(bucket);
                                    const tone = getBucketTone(pct);
                                    const resetInfo = formatResetTime(bucket.resetTime, lang);
                                    return (
                                      <div
                                        key={bucket.id || `${group.name}-${bucket.name}`}
                                        className="cli-usage-bucket"
                                        title={bucket.description || undefined}
                                      >
                                        <div className="cli-usage-bucket-top">
                                          <span className="cli-usage-bucket-label">
                                            <span>{bucket.name}</span>
                                            {bucket.window && (
                                              <span className="cli-usage-window">
                                                {bucket.window}
                                              </span>
                                            )}
                                          </span>
                                          <span className="cli-usage-bucket-stats">
                                            <span className={`cli-usage-pct ${tone}`}>
                                              {c.usageRemaining(pct)}
                                            </span>
                                            {resetInfo && (
                                              <span
                                                className="cli-usage-reset"
                                                title={resetInfo.title}
                                              >
                                                <Clock size={10} />
                                                {c.usageResetsIn(resetInfo.label)}
                                              </span>
                                            )}
                                          </span>
                                        </div>
                                        <div className="usage-bar-track">
                                          <div
                                            className={`usage-bar-fill ${tone}`}
                                            style={{ width: `${pct}%` }}
                                          />
                                        </div>
                                      </div>
                                    );
                                  })}
                                </div>
                              </div>
                            ))}
                        </div>
                      ) : hasSummaryText ? (
                        <div className="cli-usage-summary">{cliStatus?.usageSummaryText}</div>
                      ) : (
                        <div className="cli-usage-empty">{c.usageNotChecked}</div>
                      )}
                    </div>

                    {/* Card Footer Actions */}
                    <div className="account-card-actions">
                      <div className="action-group">
                        {isCliActive ? (
                          <button
                            type="button"
                            className="btn btn-sm"
                            disabled
                            title={c.alreadyActiveTitle}
                          >
                            <Check size={12} />
                            {c.alreadyActiveBtn}
                          </button>
                        ) : (
                          <button
                            type="button"
                            className="btn btn-sm btn-primary"
                            disabled={agyCliState.busy}
                            onClick={() => onUse(account.id)}
                            title={c.switchCliTitle}
                          >
                            {isBusyThis && agyCliState.activeOp === 'switch' ? (
                              <Loader2 size={12} className="spin" />
                            ) : (
                              <Terminal size={12} />
                            )}
                            {isBusyThis && agyCliState.activeOp === 'switch'
                              ? c.switchingCliBtn
                              : c.switchCliBtn}
                          </button>
                        )}

                        <button
                          type="button"
                          className="btn btn-sm"
                          disabled={agyCliState.busy}
                          onClick={() => onCheckUsage({ accountId: account.id })}
                          title={c.checkUsageTitle}
                        >
                          {isBusyThis && agyCliState.activeOp === 'usage' ? (
                            <Loader2 size={12} className="spin" />
                          ) : (
                            <BarChart3 size={12} />
                          )}
                          {isBusyThis && agyCliState.activeOp === 'usage'
                            ? c.checkingUsageShortBtn
                            : c.checkUsageBtn}
                        </button>
                      </div>

                      <div className="action-group">
                        <button
                          type="button"
                          className="btn btn-sm"
                          disabled={agyCliState.busy}
                          onClick={() => onCheckStatus({ accountId: account.id })}
                          title={c.checkStatusTitle}
                        >
                          {isBusyThis && agyCliState.activeOp === 'status' ? (
                            <Loader2 size={12} className="spin" />
                          ) : (
                            <ShieldCheck size={12} />
                          )}
                          {isBusyThis && agyCliState.activeOp === 'status'
                            ? c.checkingStatusShortBtn
                            : c.checkStatusBtn}
                        </button>

                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => void handleCopyCommand(account.id)}
                          title={c.copyCmdTitle}
                        >
                          {isCopied ? <Check size={12} /> : <Copy size={12} />}
                          {isCopied ? c.copiedCmdBtn : c.copyCmdBtn}
                        </button>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </>
      )}
    </div>
  );
}
