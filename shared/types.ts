export type AuthMode = 'terminal-login' | 'oauth-personal' | 'oauth-business';

export type IsolationMode = 'isolated' | 'system';

export type LanguageSetting = 'auto' | 'zh-CN' | 'en';
export type ResolvedLanguage = 'zh-CN' | 'en';

export interface AccountProfile {
  id: string;
  nickname: string;
  emailHint?: string;
  note?: string;
  color: string;
  isolationMode: IsolationMode;
  preferredAuthMode: AuthMode;
  createdAt: string;
  lastVerifiedAt?: string;
  lastSwitchedAt?: string;
}

export interface ProfileSessionStatus {
  accountId: string;
  authenticated: boolean;
  detectedEmail?: string;
  supportsLogout: boolean;
  checkedAt: string;
  profileHome: string;
  envPreview: Record<string, string>;
  error?: string;
}

export interface AntigravityAppStatus {
  appPath: string;
  exists: boolean;
  running: boolean;
  pids: number[];
  rootPids?: number[];
  runningProfileHome?: string | null;
  runningAccountId?: string | null;
  checkedAt: string;
}

export interface RuntimeInfo {
  platform?: NodeJS.Platform;
  agyPath: string | null;
  agyVersion: string | null;
  acpServerVersion: string | null;
  realHome: string;
  profilesRootDir: string;
  checkedAt: string;
  error?: string;
}

export interface AuditEntry {
  id: string;
  timestamp: string;
  source:
    | 'ACP_RPC'
    | 'ACP_TERMINAL'
    | 'ENV_ISOLATION'
    | 'APP_LIFECYCLE'
    | 'GFLOW_CLI'
    | 'AGY_CLI'
    | 'COLAB_CLI';
  operation: string;
  status: 'ok' | 'error' | 'running';
  durationMs?: number;
  detail?: string;
}

export type GflowBrowserStrategy = 'auto' | 'chrome' | 'internal';

export type GflowOpKind =
  | 'idle'
  | 'list'
  | 'use'
  | 'status'
  | 'credits'
  | 'renew'
  | 'login'
  | 'logout';

export interface GflowProfile {
  name: string;
  googleAccount?: string;
  isDefault: boolean;
  cookiesPresent: boolean;
  lastUsedAt?: string;
  profileDir?: string;
}

export interface GflowProfileVerification {
  verified: boolean;
  account?: string;
  message?: string;
  checkedAt: string;
  credits?: number | null;
  subscriptionCredits?: number | null;
  tier?: string | null;
  creditsCheckedAt?: string;
  creditsError?: string;
}

export interface GflowCreditsEntry {
  profile: string;
  status: 'ok' | 'error';
  authenticated: boolean;
  email?: string;
  credits: number | null;
  subscriptionCredits: number | null;
  tier?: string | null;
  error?: string;
}

export interface GflowState {
  installed: boolean;
  binaryPath: string | null;
  version: string | null;
  profiles: GflowProfile[];
  defaultProfile: string | null;
  verifications: Record<string, GflowProfileVerification>;
  busy: boolean;
  activeOp: GflowOpKind;
  activeProfile?: string;
  message?: string;
  output?: string;
  error?: string;
  checkedAt?: string;
}

export interface GflowLoginInput {
  profile: string;
  browser?: GflowBrowserStrategy;
  account?: string;
}

export type AgyCliOpKind =
  | 'idle'
  | 'refresh'
  | 'switch'
  | 'status'
  | 'usage'
  | 'install_hook'
  | 'uninstall_hook';

export interface AgyCliUsageBucket {
  id: string;
  name: string;
  window?: string;
  remainingFraction: number;
  resetTime?: string;
  description?: string;
}

export interface AgyCliUsageGroup {
  name: string;
  description?: string;
  buckets: AgyCliUsageBucket[];
}

export interface AgyCliAccountStatus {
  accountId: string;
  authenticated: boolean;
  email?: string;
  authMethod?: string;
  statusMessage?: string;
  checkedAt: string;
  error?: string;
  usageGroups?: AgyCliUsageGroup[];
  usageSummaryText?: string;
  usageCheckedAt?: string;
  usageError?: string;
}

export interface AgyCliShellHookStatus {
  installed: boolean;
  shell: 'zsh' | 'bash' | 'powershell' | 'unknown';
  rcFilePath: string | null;
  rcFilesUpdated: string[];
  hookScriptPath: string;
  envFilePath: string;
  needsReloadHint?: boolean;
}

export interface AgyCliState {
  installed: boolean;
  binaryPath: string | null;
  version: string | null;
  activeAccountId: string | null;
  shellHook: AgyCliShellHookStatus;
  statuses: Record<string, AgyCliAccountStatus>;
  busy: boolean;
  activeOp: AgyCliOpKind;
  targetAccountId?: string;
  message?: string;
  output?: string;
  error?: string;
  checkedAt?: string;
}

export type ColabOpKind =
  | 'idle'
  | 'refresh'
  | 'use'
  | 'adopt'
  | 'query'
  | 'query_all'
  | 'login'
  | 'stop_session'
  | 'delete';

export interface ColabProfile {
  name: string;
  email?: string;
  note?: string;
  color?: string;
  createdAt: string;
  lastSwitchedAt?: string;
  lastQueriedAt?: string;
  profileDir?: string;
}

export interface ColabSessionInfo {
  name: string;
  endpoint: string;
  hardware: string;
  shape: string;
  variant: string;
  status?: string;
}

export interface ColabProfileQueryResult {
  authenticated: boolean;
  hasCredential: boolean;
  email?: string;
  authProvider?: string;
  expiresIn?: string;
  scopes?: string[];
  balance?: number | null;
  usageRateHourly?: number | null;
  activeAssignments?: number | null;
  sessions: ColabSessionInfo[];
  checkedAt: string;
  error?: string;
}

export interface ColabState {
  installed: boolean;
  binaryPath: string | null;
  pythonPath: string | null;
  version: string | null;
  profiles: ColabProfile[];
  activeProfile: string | null;
  systemHasCredential: boolean;
  systemEmail?: string;
  queries: Record<string, ColabProfileQueryResult>;
  credentialFlags: Record<string, boolean>;
  busy: boolean;
  activeOp: ColabOpKind;
  opProfile?: string;
  loginUrl?: string;
  message?: string;
  output?: string;
  error?: string;
  checkedAt?: string;
}

export interface ColabLoginInput {
  profile: string;
  note?: string;
}
export interface PostRestartCommandItem {
  id: string;
  name: string;
  command: string;
  enabled: boolean;
}

export interface PostRestartHooksResult {
  total: number;
  succeeded: number;
  failed: Array<{ name: string; detail: string }>;
}

export type UpdatePhase =
  | 'idle'
  | 'checking'
  | 'up_to_date'
  | 'available'
  | 'downloading'
  | 'verifying'
  | 'installing'
  | 'error';

export interface UpdateState {
  phase: UpdatePhase;
  currentVersion: string;
  latestVersion?: string;
  releaseUrl?: string;
  releaseNotes?: string;
  assetName?: string;
  progressPercent?: number;
  message: string;
  checkedAt?: string;
  error?: string;
}

export interface AppSettings {
  agyPathOverride: string;
  gflowPathOverride?: string;
  colabPathOverride?: string;
  antigravityAppPath: string;
  profilesRootDir: string;
  defaultAuthMode: AuthMode;
  extraLaunchArgs: string;
  postRestartCommand: string;
  postRestartCommands: PostRestartCommandItem[];
  shareConversationsAndProjects: boolean;
  shareGlobalCustomizations: boolean;
  symlinkShellConfig: boolean;
  autoRestoreActiveAccount: boolean;
  syncGflowOnAccountSwitch?: boolean;
  syncCliOnAccountSwitch?: boolean;
  syncColabOnAccountSwitch?: boolean;
  showTrayAccount: boolean;
  theme: 'system' | 'dark' | 'light';
  language: LanguageSetting;
}

export type WorkflowKind = 'idle' | 'switch' | 'login' | 'quick_add' | 'logout';

export type WorkflowPhase =
  | 'idle'
  | 'preparing_env'
  | 'probing'
  | 'awaiting_auth'
  | 'quitting_app'
  | 'launching_app'
  | 'logging_out'
  | 'done'
  | 'error'
  | 'cancelled';

export interface WorkflowState {
  kind: WorkflowKind;
  phase: WorkflowPhase;
  targetAccountId?: string;
  authMode?: AuthMode;
  restartAfterLogin?: boolean;
  autoCreatedAccount?: boolean;
  message: string;
  terminalOutput?: string;
  detectedUrl?: string;
  error?: string;
}

export interface AppStateSnapshot {
  accounts: AccountProfile[];
  activeAccountId: string | null;
  settings: AppSettings;
  runtimeInfo: RuntimeInfo | null;
  appStatus: AntigravityAppStatus | null;
  sessionStatuses: Record<string, ProfileSessionStatus>;
  auditLog: AuditEntry[];
  workflowState: WorkflowState;
  updateState: UpdateState;
  gflowState: GflowState;
  agyCliState: AgyCliState;
  colabState: ColabState;
  isRefreshing: boolean;
  resolvedLanguage: ResolvedLanguage;
  systemLocale: string;
}

export interface AccountSaveInput {
  id?: string;
  nickname: string;
  emailHint?: string;
  note?: string;
  color: string;
  isolationMode: IsolationMode;
  preferredAuthMode: AuthMode;
}

export interface LoginStartInput {
  accountId: string;
  authMode: AuthMode;
  restartAfterLogin?: boolean;
}

export interface SwitchStartInput {
  accountId: string;
  authModeOverride?: AuthMode;
}
