import { contextBridge, ipcRenderer } from 'electron';
import type {
  AccountSaveInput,
  AppSettings,
  AppStateSnapshot,
  AuthMode,
  GflowLoginInput,
  LoginStartInput,
  PostRestartHooksResult,
  SwitchStartInput,
} from '../shared/types';

export interface AccountManagerApi {
  platform: NodeJS.Platform;
  getState: () => Promise<AppStateSnapshot>;
  refreshAll: () => Promise<AppStateSnapshot>;
  probeAccount: (accountId: string) => Promise<AppStateSnapshot>;
  saveAccount: (input: AccountSaveInput) => Promise<AppStateSnapshot & { savedAccountId?: string }>;
  quickAddAccount: (options?: { restartAfterLogin?: boolean; authMode?: AuthMode }) => Promise<void>;
  deleteAccount: (id: string, removeProfileDir?: boolean) => Promise<AppStateSnapshot>;
  startLogin: (input: LoginStartInput) => Promise<void>;
  startSwitchAndRestart: (input: SwitchStartInput) => Promise<void>;
  restartActiveApp: () => Promise<void>;
  syncActiveToRunning: () => Promise<AppStateSnapshot>;
  runPostRestartHooks: () => Promise<{ snapshot: AppStateSnapshot; result: PostRestartHooksResult }>;
  checkForUpdates: (options?: { autoInstall?: boolean }) => Promise<AppStateSnapshot>;
  dismissUpdateNotice: () => Promise<AppStateSnapshot>;
  submitAuthCode: (code: string) => Promise<void>;
  cancelWorkflow: () => Promise<void>;
  logoutAccount: (accountId: string) => Promise<AppStateSnapshot>;
  updateSettings: (partial: Partial<AppSettings>) => Promise<AppStateSnapshot>;
  openProfileInFinder: (accountId?: string) => Promise<void>;
  clearAuditLog: () => Promise<AppStateSnapshot>;
  openExternalUrl: (url: string) => Promise<void>;
  copyText: (text: string) => Promise<void>;
  gflowRefresh: () => Promise<AppStateSnapshot>;
  gflowUse: (profileName: string) => Promise<AppStateSnapshot>;
  gflowCheckStatus: (profileName: string) => Promise<AppStateSnapshot>;
  gflowCheckCredits: (options?: { profile?: string; all?: boolean }) => Promise<AppStateSnapshot>;
  gflowRenew: (options?: { profile?: string; all?: boolean }) => Promise<AppStateSnapshot>;
  gflowLoginStart: (input: GflowLoginInput) => Promise<void>;
  gflowCancelOp: () => Promise<void>;
  gflowLogout: (profileName: string) => Promise<AppStateSnapshot>;
  gflowOpenProfileFolder: (profileName: string) => Promise<void>;
  gflowClearFeedback: () => Promise<AppStateSnapshot>;
  agyCliRefresh: () => Promise<AppStateSnapshot>;
  agyCliUse: (accountId: string) => Promise<AppStateSnapshot>;
  agyCliCheckStatus: (options?: { accountId?: string; all?: boolean }) => Promise<AppStateSnapshot>;
  agyCliCheckUsage: (options?: { accountId?: string; all?: boolean }) => Promise<AppStateSnapshot>;
  agyCliInstallHook: () => Promise<AppStateSnapshot>;
  agyCliUninstallHook: () => Promise<AppStateSnapshot>;
  agyCliClearFeedback: () => Promise<AppStateSnapshot>;
  agyCliGetLaunchCommand: (accountId: string) => Promise<string>;
  colabRefresh: () => Promise<AppStateSnapshot>;
  colabAdoptSystem: (profileName?: string) => Promise<AppStateSnapshot>;
  colabUse: (profileName: string) => Promise<AppStateSnapshot>;
  colabQuery: (profileName: string) => Promise<AppStateSnapshot>;
  colabQueryAll: () => Promise<AppStateSnapshot>;
  colabLoginStart: (input: { profile: string; note?: string }) => Promise<void>;
  colabSubmitCode: (code: string) => Promise<void>;
  colabCancelOp: () => Promise<void>;
  colabStopSession: (profileName: string, endpointOrName: string) => Promise<AppStateSnapshot>;
  colabDelete: (profileName: string) => Promise<AppStateSnapshot>;
  colabOpenProfileFolder: (profileName: string) => Promise<void>;
  colabClearFeedback: () => Promise<AppStateSnapshot>;
  onStateChanged: (callback: (snapshot: AppStateSnapshot) => void) => () => void;
}

const api: AccountManagerApi = {
  platform: process.platform,
  getState: () => ipcRenderer.invoke('state:get'),
  refreshAll: () => ipcRenderer.invoke('acp:refreshAll'),
  probeAccount: (accountId) => ipcRenderer.invoke('acp:probeAccount', accountId),
  saveAccount: (input) => ipcRenderer.invoke('account:save', input),
  quickAddAccount: (options) => ipcRenderer.invoke('account:quickAdd', options),
  deleteAccount: (id, removeProfileDir) =>
    ipcRenderer.invoke('account:delete', id, removeProfileDir),
  startLogin: (input) => ipcRenderer.invoke('acp:loginStart', input),
  startSwitchAndRestart: (input) => ipcRenderer.invoke('app:switchAndRestart', input),
  restartActiveApp: () => ipcRenderer.invoke('app:restartActive'),
  syncActiveToRunning: () => ipcRenderer.invoke('app:syncActiveToRunning'),
  runPostRestartHooks: () => ipcRenderer.invoke('app:runPostRestartHooks'),
  checkForUpdates: (options) => ipcRenderer.invoke('app:checkForUpdates', options),
  dismissUpdateNotice: () => ipcRenderer.invoke('app:dismissUpdateNotice'),
  submitAuthCode: (code) => ipcRenderer.invoke('acp:submitCode', code),
  cancelWorkflow: () => ipcRenderer.invoke('workflow:cancel'),
  logoutAccount: (accountId) => ipcRenderer.invoke('acp:logoutAccount', accountId),
  updateSettings: (partial) => ipcRenderer.invoke('settings:update', partial),
  openProfileInFinder: (accountId) => ipcRenderer.invoke('shell:openProfileFolder', accountId),
  clearAuditLog: () => ipcRenderer.invoke('audit:clear'),
  openExternalUrl: (url) => ipcRenderer.invoke('shell:openExternal', url),
  copyText: (text) => ipcRenderer.invoke('clipboard:writeText', text),
  gflowRefresh: () => ipcRenderer.invoke('gflow:refresh'),
  gflowUse: (profileName) => ipcRenderer.invoke('gflow:use', profileName),
  gflowCheckStatus: (profileName) => ipcRenderer.invoke('gflow:status', profileName),
  gflowCheckCredits: (options) => ipcRenderer.invoke('gflow:credits', options),
  gflowRenew: (options) => ipcRenderer.invoke('gflow:renew', options),
  gflowLoginStart: (input) => ipcRenderer.invoke('gflow:loginStart', input),
  gflowCancelOp: () => ipcRenderer.invoke('gflow:cancelOp'),
  gflowLogout: (profileName) => ipcRenderer.invoke('gflow:logout', profileName),
  gflowOpenProfileFolder: (profileName) => ipcRenderer.invoke('gflow:openProfileFolder', profileName),
  gflowClearFeedback: () => ipcRenderer.invoke('gflow:clearFeedback'),
  agyCliRefresh: () => ipcRenderer.invoke('agyCli:refresh'),
  agyCliUse: (accountId) => ipcRenderer.invoke('agyCli:use', accountId),
  agyCliCheckStatus: (options) => ipcRenderer.invoke('agyCli:status', options),
  agyCliCheckUsage: (options) => ipcRenderer.invoke('agyCli:usage', options),
  agyCliInstallHook: () => ipcRenderer.invoke('agyCli:installHook'),
  agyCliUninstallHook: () => ipcRenderer.invoke('agyCli:uninstallHook'),
  agyCliClearFeedback: () => ipcRenderer.invoke('agyCli:clearFeedback'),
  agyCliGetLaunchCommand: (accountId) => ipcRenderer.invoke('agyCli:getLaunchCommand', accountId),
  colabRefresh: () => ipcRenderer.invoke('colab:refresh'),
  colabAdoptSystem: (profileName) => ipcRenderer.invoke('colab:adoptSystem', profileName),
  colabUse: (profileName) => ipcRenderer.invoke('colab:use', profileName),
  colabQuery: (profileName) => ipcRenderer.invoke('colab:query', profileName),
  colabQueryAll: () => ipcRenderer.invoke('colab:queryAll'),
  colabLoginStart: (input) => ipcRenderer.invoke('colab:loginStart', input),
  colabSubmitCode: (code) => ipcRenderer.invoke('colab:submitCode', code),
  colabCancelOp: () => ipcRenderer.invoke('colab:cancelOp'),
  colabStopSession: (profileName, endpointOrName) =>
    ipcRenderer.invoke('colab:stopSession', profileName, endpointOrName),
  colabDelete: (profileName) => ipcRenderer.invoke('colab:delete', profileName),
  colabOpenProfileFolder: (profileName) => ipcRenderer.invoke('colab:openProfileFolder', profileName),
  colabClearFeedback: () => ipcRenderer.invoke('colab:clearFeedback'),
  onStateChanged: (callback) => {
    const listener = (_event: Electron.IpcRendererEvent, snapshot: AppStateSnapshot) => {
      callback(snapshot);
    };
    ipcRenderer.on('state:updated', listener);
    return () => {
      ipcRenderer.removeListener('state:updated', listener);
    };
  },
};

contextBridge.exposeInMainWorld('accountManager', api);
