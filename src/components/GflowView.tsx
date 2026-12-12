import {
  Check,
  CheckCircle2,
  Clapperboard,
  Coins,
  FolderOpen,
  KeyRound,
  Loader2,
  LogOut,
  Plus,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Terminal,
  X,
} from 'lucide-react';
import { FormEvent, useState } from 'react';
import { getMessages } from '../../shared/i18n';
import type {
  GflowBrowserStrategy,
  GflowLoginInput,
  GflowProfile,
  GflowState,
  ResolvedLanguage,
} from '../../shared/types';

interface GflowViewProps {
  lang: ResolvedLanguage;
  gflowState: GflowState;
  onRefresh: () => void;
  onUse: (profileName: string) => void;
  onVerify: (profileName: string) => void;
  onCheckCredits: (options?: { profile?: string; all?: boolean }) => void;
  onRenew: (options: { profile?: string; all?: boolean }) => void;
  onLoginStart: (input: GflowLoginInput) => Promise<void>;
  onCancelOp: () => void;
  onLogout: (profileName: string) => void;
  onOpenFolder: (profileName: string) => void;
  onClearFeedback: () => void;
  onOpenSettings: () => void;
}

const AVATAR_COLORS = [
  '#3b82f6',
  '#10b981',
  '#8b5cf6',
  '#f59e0b',
  '#ec4899',
  '#06b6d4',
  '#ef4444',
];

const PROFILE_NAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;

function pickColorForName(name: string): string {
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

export function GflowView({
  lang,
  gflowState,
  onRefresh,
  onUse,
  onVerify,
  onCheckCredits,
  onRenew,
  onLoginStart,
  onCancelOp,
  onLogout,
  onOpenFolder,
  onClearFeedback,
  onOpenSettings,
}: GflowViewProps) {
  const g = getMessages(lang).gflow;
  const [loginModal, setLoginModal] = useState<{
    open: boolean;
    reloginProfile?: GflowProfile;
  }>({ open: false });
  const [profileInput, setProfileInput] = useState('');
  const [accountInput, setAccountInput] = useState('');
  const [browserStrategy, setBrowserStrategy] = useState<GflowBrowserStrategy>('chrome');
  const [formError, setFormError] = useState<string | null>(null);

  const defaultProfileObj = gflowState.profiles.find(
    (p) => p.isDefault || p.name === gflowState.defaultProfile,
  );
  const defaultVerification = defaultProfileObj
    ? gflowState.verifications[defaultProfileObj.name]
    : undefined;
  const knownCreditsList = gflowState.profiles
    .map((p) => gflowState.verifications[p.name]?.credits)
    .filter((c): c is number => typeof c === 'number' && Number.isFinite(c));
  const knownCreditCount = knownCreditsList.length;
  const totalKnownCredits = knownCreditsList.reduce((sum, val) => sum + val, 0);
  const avatarBg = defaultProfileObj
    ? pickColorForName(defaultProfileObj.name)
    : 'var(--border-strong)';

  const openLoginModal = (profile?: GflowProfile) => {
    setFormError(null);
    if (profile) {
      setProfileInput(profile.name);
      setAccountInput(profile.googleAccount ?? '');
      setBrowserStrategy('chrome');
      setLoginModal({ open: true, reloginProfile: profile });
    } else {
      setProfileInput('');
      setAccountInput('');
      setBrowserStrategy('chrome');
      setLoginModal({ open: true });
    }
  };

  const handleSubmitLogin = async (e: FormEvent) => {
    e.preventDefault();
    const cleaned = profileInput.trim();
    if (!PROFILE_NAME_RE.test(cleaned)) {
      setFormError(g.profileNameInvalid);
      return;
    }
    setFormError(null);
    setLoginModal({ open: false });
    await onLoginStart({
      profile: cleaned,
      browser: browserStrategy,
      account: accountInput.trim() || undefined,
    });
  };

  const handleLogoutClick = (profile: GflowProfile) => {
    if (!window.confirm(g.confirmLogout(profile.name))) {
      return;
    }
    onLogout(profile.name);
  };

  const hasFeedback = Boolean(
    gflowState.busy || gflowState.error || gflowState.message || gflowState.output,
  );

  return (
    <div className="container">
      <section className="card hero-card hero-card-gflow">
        <div className="hero-top">
          <div className="hero-identity">
            <div className="avatar-dot" style={{ background: avatarBg }}>
              {defaultProfileObj ? defaultProfileObj.name.slice(0, 1).toUpperCase() : <Clapperboard size={20} />}
            </div>
            <div style={{ minWidth: 0 }}>
              <h2 className="hero-title">
                <span>
                  {gflowState.installed
                    ? g.bannerTitle(gflowState.defaultProfile)
                    : g.bannerMissingCli}
                </span>
                {gflowState.installed && (
                  <span className="chip good">
                    <Sparkles size={11} />
                    {g.bannerCliVersion(gflowState.version)}
                  </span>
                )}
                {typeof defaultVerification?.credits === 'number' && (
                  <span className="chip credits">
                    <Coins size={11} />
                    {g.creditsBadge(defaultVerification.credits)}
                  </span>
                )}
              </h2>
              <div className="hero-sub">
                {defaultProfileObj?.googleAccount && <span>{defaultProfileObj.googleAccount}</span>}
                {knownCreditCount >= 2 && (
                  <span>{g.totalCreditsLabel(totalKnownCredits)}</span>
                )}
                {gflowState.binaryPath && (
                  <span className="mono" title={gflowState.binaryPath}>
                    <Terminal size={11} style={{ verticalAlign: '-1px', marginRight: 4 }} />
                    {formatCompactPath(gflowState.binaryPath)}
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="action-group">
            <button
              type="button"
              className="btn icon-btn"
              disabled={gflowState.busy}
              onClick={onRefresh}
              title={g.refreshBtn}
              aria-label={g.refreshBtn}
            >
              <RefreshCw size={14} className={gflowState.busy && gflowState.activeOp === 'list' ? 'spin' : ''} />
            </button>

            {gflowState.installed && gflowState.profiles.length > 0 && (
              <button
                type="button"
                className="btn btn-sm"
                disabled={gflowState.busy}
                onClick={() => onCheckCredits({ all: true })}
                title={g.checkCreditsTitle}
              >
                {gflowState.busy && gflowState.activeOp === 'credits' ? (
                  <Loader2 size={13} className="spin" />
                ) : (
                  <Coins size={13} />
                )}
                {gflowState.busy && gflowState.activeOp === 'credits'
                  ? g.checkingCreditsBtn
                  : g.checkCreditsBtn}
              </button>
            )}

            {gflowState.installed && gflowState.profiles.length > 0 && (
              <button
                type="button"
                className="btn btn-sm"
                disabled={gflowState.busy}
                onClick={() => onRenew({ all: true })}
              >
                <ShieldCheck size={13} />
                {gflowState.busy && gflowState.activeOp === 'renew' ? g.renewingBtn : g.renewAllBtn}
              </button>
            )}

            {gflowState.installed ? (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={gflowState.busy}
                onClick={() => openLoginModal()}
              >
                <Plus size={14} />
                {g.addLoginBtn}
              </button>
            ) : (
              <button type="button" className="btn btn-primary btn-sm" onClick={onOpenSettings}>
                {g.openSettingsBtn}
              </button>
            )}
          </div>
        </div>

        {gflowState.installed && gflowState.profiles.length === 0 && (
          <div style={{ fontSize: '12.5px', color: 'var(--text-secondary)' }}>
            {g.bannerEmptyHint}
          </div>
        )}
      </section>

      {hasFeedback && (
        <div
          className={`notice-banner ${gflowState.error ? 'warn' : ''}`}
          style={{ marginBottom: '16px', alignItems: 'flex-start' }}
        >
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              {gflowState.busy && <Loader2 size={14} className="spin" />}
              <span>{gflowState.error || gflowState.message}</span>
            </div>
            {gflowState.output && gflowState.output.trim().length > 0 && (
              <pre className="terminal-box mono" style={{ marginTop: '8px' }}>
                {gflowState.output}
              </pre>
            )}
          </div>
          {gflowState.busy && gflowState.activeOp === 'login' ? (
            <button type="button" className="btn btn-sm btn-danger" onClick={onCancelOp}>
              {g.cancelBtn}
            </button>
          ) : (
            !gflowState.busy && (
              <button type="button" className="btn btn-sm" onClick={onClearFeedback}>
                {g.dismissNoticeBtn}
              </button>
            )
          )}
        </div>
      )}

      {!gflowState.installed ? (
        <section className="card" style={{ padding: '28px', textAlign: 'center' }}>
          <Clapperboard size={30} style={{ color: 'var(--accent)', marginBottom: '10px' }} />
          <div style={{ fontSize: '15px', fontWeight: 650, marginBottom: '6px' }}>
            {g.notInstalledTitle}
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
            {g.notInstalledDesc}
          </div>
          <div className="action-group" style={{ justifyContent: 'center' }}>
            <button type="button" className="btn btn-primary" onClick={onOpenSettings}>
              {g.openSettingsBtn}
            </button>
            <button type="button" className="btn" onClick={onRefresh}>
              <RefreshCw size={13} />
              {g.refreshBtn}
            </button>
          </div>
        </section>
      ) : (
        <>
          <div className="section-header">
            <div>
              <h2 className="section-title">
                {g.profileCountTitle(gflowState.profiles.length)}
              </h2>
              <div className="section-subtitle">{g.profileCountSubtitle}</div>
            </div>
          </div>

          {gflowState.profiles.length === 0 ? (
            <section className="card" style={{ padding: '26px', textAlign: 'center' }}>
              <div style={{ fontSize: '13px', color: 'var(--text-muted)', marginBottom: '14px' }}>
                {g.emptyProfilesHint}
              </div>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={gflowState.busy}
                onClick={() => openLoginModal()}
              >
                <Plus size={14} />
                {g.addLoginBtn}
              </button>
            </section>
          ) : (
            <div className="accounts-grid">
              {gflowState.profiles.map((profile) => {
                const isDefault = profile.isDefault || profile.name === gflowState.defaultProfile;
                const verification = gflowState.verifications[profile.name];
                const isBusyThis = gflowState.busy && gflowState.activeProfile === profile.name;

                let statusLabel: string;
                let statusClass: string;
                if (verification) {
                  statusLabel = verification.verified ? g.sessionVerified : g.sessionInvalid;
                  statusClass = verification.verified ? 'good' : 'warn';
                } else {
                  statusLabel = profile.cookiesPresent ? g.sessionPresent : g.sessionMissing;
                  statusClass = profile.cookiesPresent ? 'good' : 'warn';
                }

                return (
                  <article
                    key={profile.name}
                    className={`card account-card ${isDefault ? 'is-active' : ''}`}
                  >
                    <div className="account-card-head">
                      <div className="account-card-left">
                        <div
                          className="avatar-sm"
                          style={{ background: pickColorForName(profile.name) }}
                        >
                          {profile.name.slice(0, 1).toUpperCase()}
                        </div>
                        <div style={{ minWidth: 0 }}>
                          <div className="account-name">{profile.name}</div>
                          <div className="account-email">
                            {verification?.account || profile.googleAccount || g.emailMissing}
                          </div>
                        </div>
                      </div>

                      <div className="account-badges">
                        {isDefault && (
                          <span className="chip accent">
                            <CheckCircle2 size={11} />
                            {g.defaultChip}
                          </span>
                        )}
                        <span className={`chip ${statusClass}`}>{statusLabel}</span>
                      </div>
                    </div>

                    <div className="account-meta-row">
                      <span>
                        {g.lastUsedLabel}
                        {formatDateTime(profile.lastUsedAt, lang, g.neverUsed)}
                      </span>
                      {typeof verification?.credits === 'number' ? (
                        <span
                          className="chip credits"
                          title={[
                            verification.tier || null,
                            typeof verification.subscriptionCredits === 'number'
                              ? g.creditsSubTooltip(verification.subscriptionCredits)
                              : null,
                            verification.creditsCheckedAt
                              ? formatDateTime(verification.creditsCheckedAt, lang, g.neverUsed)
                              : null,
                          ]
                            .filter(Boolean)
                            .join(' · ') || undefined}
                        >
                          <Coins size={11} />
                          {g.creditsBadge(verification.credits)}
                        </span>
                      ) : verification?.creditsError ? (
                        <span className="chip warn" title={verification.creditsError}>
                          {g.creditsErrorChip}
                        </span>
                      ) : (
                        verification?.checkedAt && (
                          <span>
                            {formatDateTime(verification.checkedAt, lang, g.neverUsed)}
                          </span>
                        )
                      )}
                    </div>

                    <div className="account-card-actions">
                      <div className="action-group">
                        {isDefault ? (
                          <button type="button" className="btn btn-sm" disabled>
                            <Check size={12} />
                            {g.alreadyDefaultBtn}
                          </button>
                        ) : (
                          <button
                            type="button"
                            className="btn btn-sm btn-primary"
                            disabled={gflowState.busy}
                            onClick={() => onUse(profile.name)}
                          >
                            {isBusyThis && gflowState.activeOp === 'use' ? (
                              <Loader2 size={12} className="spin" />
                            ) : (
                              <Check size={12} />
                            )}
                            {g.useBtn}
                          </button>
                        )}

                        <button
                          type="button"
                          className="btn btn-sm"
                          disabled={gflowState.busy}
                          onClick={() => onVerify(profile.name)}
                          title={g.verifyTitle}
                        >
                          {isBusyThis && gflowState.activeOp === 'status' ? (
                            <Loader2 size={12} className="spin" />
                          ) : (
                            <ShieldCheck size={12} />
                          )}
                          {isBusyThis && gflowState.activeOp === 'status'
                            ? g.verifyingBtn
                            : g.verifyBtn}
                        </button>
                      </div>

                      <div className="action-group">
                        <button
                          type="button"
                          className="btn icon-btn"
                          disabled={gflowState.busy}
                          onClick={() => onRenew({ profile: profile.name })}
                          title={g.renewBtn}
                        >
                          <RefreshCw
                            size={13}
                            className={isBusyThis && gflowState.activeOp === 'renew' ? 'spin' : ''}
                          />
                        </button>
                        <button
                          type="button"
                          className="btn icon-btn"
                          disabled={gflowState.busy}
                          onClick={() => openLoginModal(profile)}
                          title={g.reloginBtn}
                        >
                          <KeyRound size={13} />
                        </button>
                        {profile.profileDir && (
                          <button
                            type="button"
                            className="btn icon-btn"
                            onClick={() => onOpenFolder(profile.name)}
                            title={`${g.openFolderBtn}: ${formatCompactPath(profile.profileDir)}`}
                          >
                            <FolderOpen size={13} />
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn icon-btn btn-danger"
                          disabled={gflowState.busy}
                          onClick={() => handleLogoutClick(profile)}
                          title={g.logoutBtn}
                        >
                          <LogOut size={13} />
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

      {loginModal.open && (
        <div
          className="modal-backdrop"
          onClick={() => setLoginModal({ open: false })}
        >
          <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3 className="modal-title">
                {loginModal.reloginProfile
                  ? g.modalEditTitle(loginModal.reloginProfile.name)
                  : g.modalTitle}
              </h3>
              <button
                type="button"
                className="btn icon-btn"
                onClick={() => setLoginModal({ open: false })}
              >
                <X size={15} />
              </button>
            </div>

            <form className="modal-body" onSubmit={(e) => void handleSubmitLogin(e)}>
              <div className="form-field">
                <label>{g.profileNameLabel}</label>
                <input
                  className="input mono"
                  value={profileInput}
                  disabled={Boolean(loginModal.reloginProfile)}
                  onChange={(e) => setProfileInput(e.target.value)}
                  placeholder={g.profileNamePlaceholder}
                  autoFocus={!loginModal.reloginProfile}
                />
                <div className="field-hint">{g.profileNameHint}</div>
              </div>

              <div className="form-field">
                <label>{g.accountLabel}</label>
                <input
                  className="input mono"
                  value={accountInput}
                  onChange={(e) => setAccountInput(e.target.value)}
                  placeholder={g.accountPlaceholder}
                />
              </div>

              <div className="form-field">
                <label>{g.browserLabel}</label>
                <select
                  className="select"
                  value={browserStrategy}
                  onChange={(e) => setBrowserStrategy(e.target.value as GflowBrowserStrategy)}
                >
                  <option value="chrome">{g.browserChrome}</option>
                  <option value="auto">{g.browserAuto}</option>
                  <option value="internal">{g.browserInternal}</option>
                </select>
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
                  onClick={() => setLoginModal({ open: false })}
                >
                  {g.cancelModalBtn}
                </button>
                <button type="submit" className="btn btn-primary btn-sm">
                  {g.startLoginBtn}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
