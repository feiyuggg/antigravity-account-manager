import {
  ArrowUpCircle,
  Clapperboard,
  Cpu,
  Loader2,
  RefreshCw,
  ScrollText,
  Settings,
  ShieldCheck,
  Terminal,
  Users,
} from 'lucide-react';
import appIconUrl from '../../docs/icon.png';
import { getMessages } from '../../shared/i18n';
import type {
  AntigravityAppStatus,
  ResolvedLanguage,
  RuntimeInfo,
  UpdateState,
} from '../../shared/types';

export type ActiveTab = 'dashboard' | 'agy-cli' | 'gflow' | 'colab' | 'settings' | 'audit';

interface HeaderProps {
  lang: ResolvedLanguage;
  activeTab: ActiveTab;
  onTabChange: (tab: ActiveTab) => void;
  runtimeInfo: RuntimeInfo | null;
  appStatus: AntigravityAppStatus | null;
  updateState: UpdateState;
  isRefreshing: boolean;
  onRefresh: () => void;
  onCheckForUpdates: () => void;
}

export function Header({
  lang,
  activeTab,
  onTabChange,
  runtimeInfo,
  appStatus,
  updateState,
  isRefreshing,
  onRefresh,
  onCheckForUpdates,
}: HeaderProps) {
  const h = getMessages(lang).header;
  const isUpdating =
    updateState.phase === 'checking' ||
    updateState.phase === 'downloading' ||
    updateState.phase === 'verifying' ||
    updateState.phase === 'installing';

  const updateButtonLabel =
    updateState.phase === 'checking'
      ? h.updateChecking
      : updateState.phase === 'downloading'
        ? h.updateDownloading(updateState.progressPercent ?? 0)
        : updateState.phase === 'verifying'
          ? h.updateVerifying
          : updateState.phase === 'installing'
            ? h.updateInstalling
            : h.updateIdle;
  const dotClass = !runtimeInfo
    ? 'warn'
    : runtimeInfo.error || !runtimeInfo.agyPath
      ? 'danger'
      : 'good';

  const statusText = !runtimeInfo
    ? h.statusChecking
    : runtimeInfo.error
      ? h.statusAgyMissing
      : appStatus?.running
        ? h.statusRunning
        : h.statusStopped;

  const statusTooltip = !runtimeInfo
    ? h.tooltipChecking
    : runtimeInfo.error
      ? runtimeInfo.error
      : `${appStatus?.running ? h.tooltipAgyRunning : h.tooltipAgyStopped} | agy: ${runtimeInfo.agyPath ?? h.tooltipAgyUnknown}`;

  return (
    <header className="titlebar">
      <div className="titlebar-left">
        <div className="brand" title="Antigravity Account Manager">
          <img src={appIconUrl} alt="" className="brand-icon" />
          <span>
            Antigravity<span className="brand-suffix"> Account Manager</span>
          </span>
        </div>
        <span className="brand-badge" title={h.brandBadgeTitle}>
          <ShieldCheck size={12} />
          {h.brandBadge}
        </span>
      </div>

      <div className="titlebar-center no-drag">
        <div className="segmented" role="tablist">
          <button
            type="button"
            className={activeTab === 'dashboard' ? 'active' : ''}
            onClick={() => onTabChange('dashboard')}
          >
            <Users size={14} />
            {h.tabDashboard}
          </button>
          <button
            type="button"
            className={activeTab === 'agy-cli' ? 'active' : ''}
            onClick={() => onTabChange('agy-cli')}
          >
            <Terminal size={14} />
            {h.tabAgyCli}
          </button>
          <button
            type="button"
            className={activeTab === 'gflow' ? 'active' : ''}
            onClick={() => onTabChange('gflow')}
          >
            <Clapperboard size={14} />
            {h.tabGflow}
          </button>
          <button
            type="button"
            className={activeTab === 'colab' ? 'active' : ''}
            onClick={() => onTabChange('colab')}
          >
            <Cpu size={14} />
            {h.tabColab}
          </button>
          <button
            type="button"
            className={activeTab === 'settings' ? 'active' : ''}
            onClick={() => onTabChange('settings')}
          >
            <Settings size={14} />
            {h.tabSettings}
          </button>
          <button
            type="button"
            className={activeTab === 'audit' ? 'active' : ''}
            onClick={() => onTabChange('audit')}
          >
            <ScrollText size={14} />
            {h.tabAudit}
          </button>
        </div>
      </div>

      <div className="titlebar-right no-drag">
        <div className="status-pill" title={statusTooltip}>
          <span className={`dot ${dotClass}`} />
          <span>{statusText}</span>
        </div>
        <button
          type="button"
          className="btn icon-btn"
          disabled={isRefreshing}
          onClick={onRefresh}
          title={h.refreshTitle}
          aria-label={h.refresh}
        >
          <RefreshCw size={14} className={isRefreshing ? 'spin' : ''} />
        </button>
        <button
          type="button"
          className="btn btn-sm"
          disabled={isUpdating}
          onClick={onCheckForUpdates}
          title={h.updateTitle(updateState.currentVersion)}
        >
          {isUpdating ? (
            <Loader2 size={13} className="spin" />
          ) : (
            <ArrowUpCircle size={13} />
          )}
          {updateButtonLabel}
        </button>
      </div>
    </header>
  );
}
