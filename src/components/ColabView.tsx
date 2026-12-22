import {
  Check,
  CheckCircle2,
  Copy,
  Cpu,
  Download,
  ExternalLink,
  FolderOpen,
  Gauge,
  KeyRound,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Square,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import { FormEvent, useState } from 'react';
import { getMessages } from '../../shared/i18n';
import type {
  ColabLoginInput,
  ColabProfile,
  ColabState,
  ResolvedLanguage,
} from '../../shared/types';

interface ColabViewProps {
  lang: ResolvedLanguage;
  colabState: ColabState;
  onRefresh: () => void;
  onAdoptSystem: () => void;
  onUse: (profileName: string) => void;
  onQuery: (profileName: string) => void;
  onQueryAll: () => void;
  onLoginStart: (input: ColabLoginInput) => Promise<void>;
  onSubmitCode: (code: string) => Promise<void>;
  onCancelOp: () => void;
  onStopSession: (profileName: string, endpointOrName: string) => void;
  onDelete: (profileName: string) => void;
  onOpenFolder: (profileName: string) => void;
  onClearFeedback: () => void;
  onCopyText: (text: string) => Promise<void>;
  onOpenExternalUrl: (url: string) => void;
  onOpenSettings: () => void;
}

const AVATAR_COLORS = [
  '#f59e0b',
  '#ea580c',
  '#3b82f6',
  '#10b981',
  '#8b5cf6',
  '#06b6d4',
  '#ec4899',
];

const PROFILE_NAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;

function pickColorForName(name: string, override?: string): string {
  if (override) return override;
  let hash = 0;
  for (let i = 0; i < name.length; i += 1) {
    hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  }
  return AVATAR_COLORS[hash % AVATAR_COLORS.length];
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

function formatCompactPath(targetPath: string): string {
  return targetPath
    .replace(/^\/Users\/[^/]+/, '~')
    .replace(/^\/home\/[^/]+/, '~')
    .replace(/^[A-Za-z]:\\Users\\[^\\]+/, '~');
}

export function ColabView({
  lang,
  colabState,
  onRefresh,
  onAdoptSystem,
  onUse,
  onQuery,
  onQueryAll,
  onLoginStart,
  onSubmitCode,
  onCancelOp,
  onStopSession,
  onDelete,
  onOpenFolder,
  onClearFeedback,
  onCopyText,
  onOpenExternalUrl,
  onOpenSettings,
}: ColabViewProps) {
  const c = getMessages(lang).colab;
  const [modal, setModal] = useState<{ open: boolean; reloginProfile?: ColabProfile }>({
    open: false,
  });
  const [profileInput, setProfileInput] = useState('');
  const [noteInput, setNoteInput] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [authCodeInput, setAuthCodeInput] = useState('');
  const [submittingCode, setSubmittingCode] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);

  const activeProfileObj = colabState.profiles.find((p) => p.name === colabState.activeProfile);
  const activeQuery = activeProfileObj ? colabState.queries[activeProfileObj.name] : undefined;

  const knownBalances = colabState.profiles
    .map((p) => colabState.queries[p.name]?.balance)
    .filter((b): b is number => typeof b === 'number' && Number.isFinite(b));
  const totalBalance = knownBalances.reduce((sum, val) => sum + val, 0);
  const totalActiveSessions = colabState.profiles.reduce((sum, p) => {
    const q = colabState.queries[p.name];
    return sum + (q ? q.activeAssignments ?? q.sessions.length : 0);
  }, 0);

  const systemAlreadyAdopted =
    colabState.systemHasCredential &&
    colabState.profiles.some(
      (p) =>
        colabState.credentialFlags[p.name] &&
        Boolean(colabState.systemEmail) &&
        p.email?.toLowerCase() === colabState.systemEmail?.toLowerCase(),
    );
  const showAdoptButton =
    colabState.installed &&
    colabState.systemHasCredential &&
    (colabState.profiles.length === 0 || !systemAlreadyAdopted);

  const avatarBg = activeProfileObj
    ? pickColorForName(activeProfileObj.name, activeProfileObj.color)
    : 'var(--border-strong)';

  const openModal = (profile?: ColabProfile) => {
    setFormError(null);
    if (profile) {
      setProfileInput(profile.name);
      setNoteInput(profile.note ?? '');
      setModal({ open: true, reloginProfile: profile });
    } else {
      setProfileInput('');
      setNoteInput('');
      setModal({ open: true });
    }
  };

  const handleSubmitModal = async (e: FormEvent) => {
    e.preventDefault();
    const cleaned = profileInput.trim();
    if (!PROFILE_NAME_RE.test(cleaned)) {
      setFormError(c.profileNameInvalid);
      return;
    }
    setFormError(null);
    setModal({ open: false });
    setAuthCodeInput('');
    setCopiedUrl(false);
    await onLoginStart({
      profile: cleaned,
      note: noteInput.trim() || undefined,
    });
  };

  const handleSubmitAuthCode = async (e: FormEvent) => {
    e.preventDefault();
    const code = authCodeInput.trim();
    if (!code || submittingCode) return;
    setSubmittingCode(true);
    try {
      await onSubmitCode(code);
      setAuthCodeInput('');
    } finally {
      setSubmittingCode(false);
    }
  };

  const handleCopyUrl = async () => {
    if (!colabState.loginUrl) return;
    await onCopyText(colabState.loginUrl);
    setCopiedUrl(true);
    setTimeout(() => setCopiedUrl(false), 1800);
  };

  const handleStopClick = (profileName: string, sessionName: string, endpoint: string) => {
    if (!window.confirm(c.confirmStopSession(profileName, sessionName, endpoint))) {
      return;
    }
    onStopSession(profileName, endpoint);
  };

  const handleDeleteClick = (profileName: string) => {
    if (!window.confirm(c.confirmDelete(profileName))) {
      return;
    }
    onDelete(profileName);
  };

  const isLoggingIn = colabState.busy && colabState.activeOp === 'login';
  const hasFeedback = Boolean(
    !isLoggingIn && (colabState.busy || colabState.error || colabState.message || colabState.output),
  );

  return (
    <div className="container">
      <section className="card hero-card hero-card-colab">
        <div className="hero-top">
          <div className="hero-identity">
            <div className="avatar-dot" style={{ background: avatarBg }}>
              {activeProfileObj ? activeProfileObj.name.slice(0, 1).toUpperCase() : <Cpu size={20} />}
            </div>
            <div style={{ minWidth: 0 }}>
              <h2 className="hero-title">
                <span>
                  {colabState.installed
                    ? c.bannerTitle(colabState.activeProfile)
                    : c.bannerMissingCli}
                </span>
                {colabState.installed && (
                  <span className="chip good">
                    <Sparkles size={11} />
                    {c.bannerCliVersion(colabState.version)}
                  </span>
                )}
                {typeof activeQuery?.balance === 'number' && (
                  <span className="chip credits">
                    <Gauge size={11} />
                    {c.balanceBadge(activeQuery.balance)}
                  </span>
                )}
                {totalActiveSessions > 0 && (
                  <span className="chip accent">{c.activeSessionsBadge(totalActiveSessions)}</span>
                )}
              </h2>
              <div className="hero-sub">
                {(activeQuery?.email || activeProfileObj?.email || colabState.systemEmail) && (
                  <span>{activeQuery?.email || activeProfileObj?.email || colabState.systemEmail}</span>
                )}
                {knownBalances.length >= 2 && (
                  <span>{c.totalBalanceLabel(totalBalance)}</span>
                )}
                {colabState.binaryPath && (
                  <span className="mono" title={colabState.binaryPath}>
                    <Terminal size={11} style={{ verticalAlign: '-1px', marginRight: 4 }} />
                    {formatCompactPath(colabState.binaryPath)}
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="action-group">
            <button
              type="button"
              className="btn icon-btn"
              disabled={colabState.busy}
              onClick={onRefresh}
              title={c.refreshBtn}
              aria-label={c.refreshBtn}
            >
              <RefreshCw
                size={14}
                className={colabState.busy && colabState.activeOp === 'refresh' ? 'spin' : ''}
              />
            </button>

            {showAdoptButton && (
              <button
                type="button"
                className="btn btn-sm"
                disabled={colabState.busy}
                onClick={onAdoptSystem}
                title={c.adoptSystemTitle}
              >
                <Download size={13} />
                {c.adoptSystemBtn}
              </button>
            )}

            {colabState.installed && colabState.profiles.length > 0 && (
              <button
                type="button"
                className="btn btn-sm"
                disabled={colabState.busy}
                onClick={onQueryAll}
                title={c.queryAllTitle}
              >
                {colabState.busy && colabState.activeOp === 'query_all' ? (
                  <Loader2 size={13} className="spin" />
                ) : (
                  <Search size={13} />
                )}
                {colabState.busy && colabState.activeOp === 'query_all'
                  ? c.queryingAllBtn
                  : c.queryAllBtn}
              </button>
            )}

            {colabState.installed ? (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={colabState.busy}
                onClick={() => openModal()}
              >
                <Plus size={14} />
                {c.addLoginBtn}
              </button>
            ) : (
              <button type="button" className="btn btn-primary btn-sm" onClick={onOpenSettings}>
                {c.openSettingsBtn}
              </button>
            )}
          </div>
        </div>

        {colabState.installed && colabState.profiles.length === 0 && (
          <div style={{ fontSize: '12.5px', color: 'var(--text-secondary)' }}>
            {c.bannerEmptyHint}
          </div>
        )}
      </section>

      {isLoggingIn && (
        <section className="card colab-login-panel">
          <div className="account-card-head">
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
              <Loader2 size={15} className="spin" style={{ color: 'var(--accent-bright)' }} />
              <strong style={{ fontSize: '14px' }}>
                {c.loginTitle(colabState.opProfile || '')}
              </strong>
            </div>
            <button type="button" className="btn btn-sm btn-danger" onClick={onCancelOp}>
              {c.cancelBtn}
            </button>
          </div>
          <div style={{ fontSize: '12.5px', color: 'var(--text-muted)', lineHeight: 1.55 }}>
            {c.loginHint}
          </div>
          {colabState.loginUrl && (
            <>
              <div className="colab-login-url-row">
                <input
                  className="input mono"
                  style={{ flex: 1, minWidth: '240px' }}
                  readOnly
                  value={colabState.loginUrl}
                />
                <button type="button" className="btn btn-sm" onClick={() => void handleCopyUrl()}>
                  <Copy size={13} />
                  {copiedUrl ? c.copiedUrlBtn : c.copyUrlBtn}
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => onOpenExternalUrl(colabState.loginUrl!)}
                >
                  <ExternalLink size={13} />
                  {c.openBrowserBtn}
                </button>
              </div>
              <form
                onSubmit={(e) => void handleSubmitAuthCode(e)}
                className="colab-login-url-row"
              >
                <input
                  className="input mono"
                  style={{ flex: 1, minWidth: '240px' }}
                  placeholder={c.codePlaceholder}
                  value={authCodeInput}
                  onChange={(e) => setAuthCodeInput(e.target.value)}
                  autoFocus
                />
                <button
                  type="submit"
                  className="btn btn-primary btn-sm"
                  disabled={!authCodeInput.trim() || submittingCode}
                >
                  {submittingCode ? <Loader2 size={13} className="spin" /> : <Check size={13} />}
                  {c.submitCodeBtn}
                </button>
              </form>
            </>
          )}
          {colabState.output && colabState.output.trim().length > 0 && (
            <pre className="terminal-box mono">{colabState.output}</pre>
          )}
        </section>
      )}

      {hasFeedback && (
        <div
          className={`notice-banner ${colabState.error ? 'warn' : ''}`}
          style={{ alignItems: 'flex-start' }}
        >
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              {colabState.busy && <Loader2 size={14} className="spin" />}
              <span>{colabState.error || colabState.message}</span>
            </div>
            {colabState.output && colabState.output.trim().length > 0 && (
              <pre className="terminal-box mono" style={{ marginTop: '8px' }}>
                {colabState.output}
              </pre>
            )}
          </div>
          {!colabState.busy && (
            <button type="button" className="btn btn-sm" onClick={onClearFeedback}>
              {c.dismissNoticeBtn}
            </button>
          )}
        </div>
      )}

      {!colabState.installed ? (
        <section className="card" style={{ padding: '28px', textAlign: 'center' }}>
          <Cpu size={30} style={{ color: 'var(--warn)', marginBottom: '10px' }} />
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
              <h2 className="section-title">
                {c.profileCountTitle(colabState.profiles.length)}
              </h2>
              <div className="section-subtitle">{c.profileCountSubtitle}</div>
            </div>
          </div>

          {colabState.profiles.length === 0 ? (
            <section className="card" style={{ padding: '26px', textAlign: 'center' }}>
              <div style={{ fontSize: '13px', color: 'var(--text-muted)', marginBottom: '14px' }}>
                {c.emptyProfilesHint}
              </div>
              <div className="action-group" style={{ justifyContent: 'center' }}>
                {showAdoptButton && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={colabState.busy}
                    onClick={onAdoptSystem}
                  >
                    <Download size={13} />
                    {c.adoptSystemBtn}
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={colabState.busy}
                  onClick={() => openModal()}
                >
                  <Plus size={14} />
                  {c.addLoginBtn}
                </button>
              </div>
            </section>
          ) : (
            <div className="accounts-grid">
              {colabState.profiles.map((profile) => {
                const isActive = profile.name === colabState.activeProfile;
                const hasCred = Boolean(colabState.credentialFlags[profile.name]);
                const q = colabState.queries[profile.name];
                const isBusyThis = colabState.busy && colabState.opProfile === profile.name;

                let statusLabel: string;
                let statusClass: string;
                if (q) {
                  if (q.authenticated) {
                    statusLabel = c.verifiedChip;
                    statusClass = 'good';
                  } else if (q.hasCredential) {
                    statusLabel = c.reloginChip;
                    statusClass = 'warn';
                  } else {
                    statusLabel = c.missingCredChip;
                    statusClass = 'warn';
                  }
                } else if (hasCred) {
                  statusLabel = c.credSavedChip;
                  statusClass = 'good';
                } else {
                  statusLabel = c.missingCredChip;
                  statusClass = 'warn';
                }

                const activeCount = q ? q.activeAssignments ?? q.sessions.length : 0;

                return (
                  <article
                    key={profile.name}
                    className={`card account-card ${isActive ? 'is-active' : ''}`}
                  >
                    <div className="account-card-head">
                      <div className="account-card-left">
                        <div
                          className="avatar-sm"
                          style={{ background: pickColorForName(profile.name, profile.color) }}
                        >
                          {profile.name.slice(0, 1).toUpperCase()}
                        </div>
                        <div style={{ minWidth: 0 }}>
                          <div className="account-name">{profile.name}</div>
                          <div className="account-email">
                            {q?.email || profile.email || c.emailMissing}
                          </div>
                        </div>
                      </div>

                      <div className="account-badges">
                        {isActive && (
                          <span className="chip accent">
                            <CheckCircle2 size={11} />
                            {c.activeChip}
                          </span>
                        )}
                        <span className={`chip ${statusClass}`}>{statusLabel}</span>
                      </div>
                    </div>

                    {profile.note && <div className="account-note">{profile.note}</div>}

                    <div className="account-meta-row">
                      <span>
                        {c.lastQueriedLabel}
                        {formatDateTime(q?.checkedAt || profile.lastQueriedAt, lang, c.neverQueried)}
                      </span>
                      <div className="action-group" style={{ gap: '6px' }}>
                        {typeof q?.balance === 'number' && (
                          <span
                            className="chip credits"
                            title={
                              typeof q.usageRateHourly === 'number'
                                ? `${c.rateLabel(q.usageRateHourly)}`
                                : undefined
                            }
                          >
                            <Gauge size={11} />
                            {c.balanceBadge(q.balance)}
                          </span>
                        )}
                        {q && (
                          <span className={`chip ${activeCount > 0 ? 'accent' : ''}`}>
                            {activeCount > 0
                              ? `${c.activeSessionsBadge(activeCount)}${
                                  typeof q.usageRateHourly === 'number' && q.usageRateHourly > 0
                                    ? ` · ${c.rateLabel(q.usageRateHourly)}`
                                    : ''
                                }`
                              : c.noActiveSessions}
                          </span>
                        )}
                      </div>
                    </div>

                    {q?.sessions && q.sessions.length > 0 && (
                      <div className="colab-sessions-box">
                        {q.sessions.map((sess) => (
                          <div className="colab-session-row" key={sess.endpoint}>
                            <div className="colab-session-info">
                              <span className="chip accent" style={{ fontSize: '11px' }}>
                                {sess.hardware}
                              </span>
                              <span className="colab-session-name" title={sess.endpoint}>
                                {sess.name}
                              </span>
                              <span style={{ color: 'var(--text-muted)', fontSize: '11px' }}>
                                {sess.shape}
                              </span>
                            </div>
                            <button
                              type="button"
                              className="btn btn-sm btn-danger"
                              style={{ padding: '2px 8px', fontSize: '11px' }}
                              disabled={colabState.busy}
                              onClick={() =>
                                handleStopClick(profile.name, sess.name, sess.endpoint)
                              }
                            >
                              <Square size={10} />
                              {c.stopSessionBtn}
                            </button>
                          </div>
                        ))}
                      </div>
                    )}

                    <div className="account-card-actions">
                      <div className="action-group">
                        {isActive ? (
                          <button type="button" className="btn btn-sm" disabled>
                            <Check size={12} />
                            {c.alreadyActiveBtn}
                          </button>
                        ) : (
                          <button
                            type="button"
                            className="btn btn-sm btn-primary"
                            disabled={colabState.busy || !hasCred}
                            onClick={() => onUse(profile.name)}
                          >
                            {isBusyThis && colabState.activeOp === 'use' ? (
                              <Loader2 size={12} className="spin" />
                            ) : (
                              <Check size={12} />
                            )}
                            {c.useBtn}
                          </button>
                        )}

                        <button
                          type="button"
                          className="btn btn-sm"
                          disabled={colabState.busy || !hasCred}
                          onClick={() => onQuery(profile.name)}
                          title={c.queryTitle}
                        >
                          {isBusyThis && colabState.activeOp === 'query' ? (
                            <Loader2 size={12} className="spin" />
                          ) : (
                            <Search size={12} />
                          )}
                          {isBusyThis && colabState.activeOp === 'query'
                            ? c.queryingBtn
                            : c.queryBtn}
                        </button>
                      </div>

                      <div className="action-group">
                        <button
                          type="button"
                          className="btn icon-btn"
                          disabled={colabState.busy}
                          onClick={() => openModal(profile)}
                          title={c.reloginBtn}
                        >
                          <KeyRound size={13} />
                        </button>
                        {profile.profileDir && (
                          <button
                            type="button"
                            className="btn icon-btn"
                            onClick={() => onOpenFolder(profile.name)}
                            title={`${c.openFolderBtn}: ${formatCompactPath(profile.profileDir)}`}
                          >
                            <FolderOpen size={13} />
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn icon-btn btn-danger"
                          disabled={colabState.busy}
                          onClick={() => handleDeleteClick(profile.name)}
                          title={c.deleteBtn}
                        >
                          <Trash2 size={13} />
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

      {modal.open && (
        <div className="modal-backdrop" onClick={() => setModal({ open: false })}>
          <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3 className="modal-title">
                {modal.reloginProfile
                  ? c.modalEditTitle(modal.reloginProfile.name)
                  : c.modalTitle}
              </h3>
              <button
                type="button"
                className="btn icon-btn"
                onClick={() => setModal({ open: false })}
              >
                <X size={15} />
              </button>
            </div>

            <form className="modal-body" onSubmit={(e) => void handleSubmitModal(e)}>
              <div className="form-field">
                <label>{c.profileNameLabel}</label>
                <input
                  className="input mono"
                  value={profileInput}
                  disabled={Boolean(modal.reloginProfile)}
                  onChange={(e) => setProfileInput(e.target.value)}
                  placeholder={c.profileNamePlaceholder}
                  autoFocus={!modal.reloginProfile}
                />
                <div className="field-hint">{c.profileNameHint}</div>
              </div>

              <div className="form-field">
                <label>{c.noteLabel}</label>
                <input
                  className="input"
                  value={noteInput}
                  onChange={(e) => setNoteInput(e.target.value)}
                  placeholder={c.notePlaceholder}
                />
              </div>

              {formError && (
                <div className="notice-banner warn" style={{ fontSize: '12px' }}>
                  <span>{formError}</span>
                </div>
              )}

              <div className="modal-footer">
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => setModal({ open: false })}
                >
                  {c.cancelModalBtn}
                </button>
                <button type="submit" className="btn btn-primary btn-sm">
                  {c.startLoginBtn}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
