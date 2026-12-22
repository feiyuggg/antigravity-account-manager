import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import {
  app,
  BrowserWindow,
  clipboard,
  ipcMain,
  Menu,
  nativeImage,
  nativeTheme,
  shell,
  Tray,
} from 'electron';
import {
  detectLanguageFromLocale,
  getLanguageDisplayLabel,
  getMessages,
  resolveLanguage,
} from '../shared/i18n';
import type {
  AccountProfile,
  AccountSaveInput,
  AgyCliAccountStatus,
  AgyCliState,
  AntigravityAppStatus,
  AppSettings,
  AppStateSnapshot,
  AuditEntry,
  AuthMode,
  ColabLoginInput,
  ColabState,
  GflowLoginInput,
  GflowState,
  LoginStartInput,
  PostRestartCommandItem,
  PostRestartHooksResult,
  ProfileSessionStatus,
  ResolvedLanguage,
  RuntimeInfo,
  SwitchStartInput,
  UpdateState,
  WorkflowState,
} from '../shared/types';
import { getAgyVersion, resolveAgyBinary } from './acp/binary';
import { AcpClient, TerminalLoginSession } from './acp/client';
import {
  buildAgyCliLaunchCommand,
  checkAgyCliLoginStatus,
  checkAgyCliUsage,
  clearActiveAgyCliPointer,
  createEmptyAgyCliShellHookStatus,
  getAgyCliShellHookStatus,
  installAgyCliShellHook,
  syncAgyCliSettings,
  uninstallAgyCliShellHook,
  writeActiveAgyCliPointer,
} from './agyCli';
import {
  activateColabProfileCredential,
  adoptSystemColabCredential,
  checkColabCredentialsPresence,
  ColabLoginSession,
  deleteColabProfileCredential,
  deriveColabProfileNameFromEmail,
  findMatchingColabProfileByEmail,
  getColabProfileDir,
  getColabVersion,
  probeSystemColabWhoami,
  queryColabProfile,
  resolveColabBinary,
  resolveColabPython,
  stopColabProfileSession,
  validateColabProfileName,
} from './colab';
import {
  checkGflowProfileStatus,
  findMatchingGflowProfileByEmail,
  getGflowProfileCredits,
  getGflowVersion,
  GflowLoginSession,
  listGflowCredits,
  listGflowProfiles,
  logoutGflowProfile,
  renewGflowProfiles,
  resolveGflowBinary,
  useGflowProfile,
} from './gflow';
import {
  extractPreservedLaunchArgs,
  extractRemoteDebuggingPort,
  findAppProcessPids,
  getAntigravityAppStatus,
  hasRemoteDebuggingPortFlag,
  launchAppWithEnv,
  mergeLaunchArgs,
  parseLaunchArgs,
  quitAppGracefully,
  runPostRestartCommands,
} from './antigravityApp';
import {
  buildProfileEnv,
  type BuiltProfileEnv,
  cleanupStaleProfileTrash,
  ensureIsolatedProfileReady,
  getProfileHomeDir,
  pruneHostDeletedConversationCaches,
  stageAndRemoveIsolatedProfileDirAsync,
  syncProfileConfigToHost,
} from './envIsolation';
import { generateNextAccountDefaults, ProfileStore } from './store';
import { formatTrayMenuAccountLabel, formatTraySlotBadge } from './trayLabel';
import {
  checkGitHubLatestRelease,
  launchDetachedApplyScript,
  prepareAndStageMacUpdate,
  RELEASES_PAGE_URL,
  resolveCurrentAppBundlePath,
} from './updater';

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let store: ProfileStore;
let runtimeInfo: RuntimeInfo | null = null;
let appStatus: AntigravityAppStatus | null = null;
let sessionStatuses: Record<string, ProfileSessionStatus> = {};
let auditLog: AuditEntry[] = [];
let isRefreshing = false;

let workflowState: WorkflowState = {
  kind: 'idle',
  phase: 'idle',
  message: '',
};
let updateState: UpdateState = {
  phase: 'idle',
  currentVersion: '1.0.2',
  releaseUrl: RELEASES_PAGE_URL,
  message: '',
};
let activeWorkflowAbort: AbortController | null = null;
let activeTerminalSession: TerminalLoginSession | null = null;
let gflowState: GflowState = {
  installed: false,
  binaryPath: null,
  version: null,
  profiles: [],
  defaultProfile: null,
  verifications: {},
  busy: false,
  activeOp: 'idle',
};
let activeGflowLoginSession: GflowLoginSession | null = null;
let agyCliState: AgyCliState = {
  installed: false,
  binaryPath: null,
  version: null,
  activeAccountId: null,
  shellHook: createEmptyAgyCliShellHookStatus(),
  statuses: {},
  busy: false,
  activeOp: 'idle',
};
let colabState: ColabState = {
  installed: false,
  binaryPath: null,
  pythonPath: null,
  version: null,
  profiles: [],
  activeProfile: null,
  systemHasCredential: false,
  queries: {},
  credentialFlags: {},
  busy: false,
  activeOp: 'idle',
};
let activeColabLoginSession: ColabLoginSession | null = null;

const MAX_AUDIT_ENTRIES = 250;
let pendingBroadcastTimer: NodeJS.Timeout | null = null;
let lastTraySignature: string | null = null;

function createTrayTemplateIcon(): Electron.NativeImage {
  const isMac = process.platform === 'darwin';

  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    crcTable[n] = c >>> 0;
  }
  const crc32 = (buf: Buffer): number => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i += 1) {
      c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    }
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer): Buffer => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const typeBuf = Buffer.from(type, 'ascii');
    const crcBuf = Buffer.alloc(4);
    crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
    return Buffer.concat([len, typeBuf, data, crcBuf]);
  };

  const sdSegment = (px: number, py: number, ax: number, ay: number, bx: number, by: number) => {
    const pax = px - ax;
    const pay = py - ay;
    const bax = bx - ax;
    const bay = by - ay;
    const denom = bax * bax + bay * bay || 1;
    const h = Math.max(0, Math.min(1, (pax * bax + pay * bay) / denom));
    return Math.hypot(pax - bax * h, pay - bay * h);
  };

  const sdEllipseRing = (px: number, py: number, a: number, b: number, angleRad: number, halfStroke: number) => {
    const cos = Math.cos(angleRad);
    const sin = Math.sin(angleRad);
    const rx = px * cos + py * sin;
    const ry = -px * sin + py * cos;
    const k0 = Math.hypot(rx / a, ry / b);
    const k1 = Math.hypot(rx / (a * a), ry / (b * b));
    const d = k0 * (k0 - 1) / (k1 || 1e-6);
    return Math.abs(d) - halfStroke;
  };

  const renderTrayPng = (size: number): Buffer => {
    const raw = Buffer.alloc(size * (1 + size * 4), 0);
    const half = size / 2;
    const s = size / 36;

    for (let y = 0; y < size; y += 1) {
      const rowOffset = y * (1 + size * 4);
      const py = (y - half + 0.5) / s;
      for (let x = 0; x < size; x += 1) {
        const px = (x - half + 0.5) / s;

        // Tilted orbital ring + 2 account nodes + crisp center delta chevron
        const ringDist = sdEllipseRing(px, py, 14.5, 6.2, -0.58, 1.35);
        const dLeft = sdSegment(px, py, 0, -10.5, -7.2, 8.2) - 1.75;
        const dRight = sdSegment(px, py, 0, -10.5, 7.2, 8.2) - 1.75;
        const dCut = Math.min(dLeft, dRight);

        const dot1 = Math.hypot(px - 10.6, py + 7.2) - 2.35;
        const dot2 = Math.hypot(px + 10.6, py - 7.2) - 2.35;

        const fgDist = Math.min(ringDist, dCut, dot1, dot2);
        const fgAlpha = Math.max(0, Math.min(1, 0.65 - fgDist));

        const pxOffset = rowOffset + 1 + x * 4;
        if (isMac) {
          if (fgAlpha > 0) {
            raw[pxOffset] = 0;
            raw[pxOffset + 1] = 0;
            raw[pxOffset + 2] = 0;
            raw[pxOffset + 3] = Math.round(fgAlpha * 245);
          }
        } else {
          const bgDist = Math.hypot(px, py) - 16.2;
          const bgAlpha = Math.max(0, Math.min(1, 0.7 - bgDist));
          if (bgAlpha <= 0 && fgAlpha <= 0) continue;

          let r = 15;
          let g = 28;
          let b = 56;
          if (ringDist < 0.7) {
            const ra = Math.max(0, Math.min(1, 0.65 - ringDist));
            r = r * (1 - ra) + 96 * ra;
            g = g * (1 - ra) + 195 * ra;
            b = b * (1 - ra) + 250 * ra;
          }
          const coreDist = Math.min(dCut, dot1, dot2);
          if (coreDist < 0.7) {
            const ca = Math.max(0, Math.min(1, 0.65 - coreDist));
            r = r * (1 - ca) + 240 * ca;
            g = g * (1 - ca) + 248 * ca;
            b = b * (1 - ca) + 255 * ca;
          }
          const finalAlpha = Math.max(bgAlpha, fgAlpha);
          raw[pxOffset] = Math.round(r);
          raw[pxOffset + 1] = Math.round(g);
          raw[pxOffset + 2] = Math.round(b);
          raw[pxOffset + 3] = Math.round(finalAlpha * 255);
        }
      }
    }

    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(size, 0);
    ihdr.writeUInt32BE(size, 4);
    ihdr[8] = 8;
    ihdr[9] = 6;
    const idat = zlib.deflateSync(raw);
    return Buffer.concat([
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
      chunk('IHDR', ihdr),
      chunk('IDAT', idat),
      chunk('IEND', Buffer.alloc(0)),
    ]);
  };

  if (isMac) {
    const img = nativeImage.createEmpty();
    img.addRepresentation({ scaleFactor: 1.0, width: 18, height: 18, buffer: renderTrayPng(18) });
    img.addRepresentation({ scaleFactor: 2.0, width: 18, height: 18, buffer: renderTrayPng(36) });
    img.setTemplateImage(true);
    return img;
  }

  return nativeImage.createFromBuffer(renderTrayPng(32));
}

function recordAudit(entry: AuditEntry): void {
  const idx = auditLog.findIndex((item) => item.id === entry.id);
  if (idx !== -1) {
    auditLog[idx] = entry;
  } else {
    auditLog.unshift(entry);
    if (auditLog.length > MAX_AUDIT_ENTRIES) {
      auditLog = auditLog.slice(0, MAX_AUDIT_ENTRIES);
    }
  }
  scheduleBroadcastState();
}

function getSystemLocale(): string {
  try {
    if (typeof app.getPreferredSystemLanguages === 'function') {
      const preferred = app.getPreferredSystemLanguages();
      if (Array.isArray(preferred) && preferred[0]) {
        return preferred[0];
      }
    }
    const appLocale = app.getLocale?.();
    if (appLocale) return appLocale;
  } catch {
    // fallback below
  }
  return Intl.DateTimeFormat().resolvedOptions().locale || 'en-US';
}

function getResolvedLanguage(): ResolvedLanguage {
  const sysLocale = getSystemLocale();
  if (!store) {
    return detectLanguageFromLocale(sysLocale);
  }
  return resolveLanguage(store.getSettings().language, sysLocale);
}

function getProbeCwd(): string {
  return path.join(app.getPath('userData'), 'probe-workspace');
}

function getSnapshotState(): AppStateSnapshot {
  const data = store.getState();
  const systemLocale = getSystemLocale();
  const resolvedLanguage = resolveLanguage(data.settings.language, systemLocale);
  return {
    accounts: data.accounts,
    activeAccountId: data.activeAccountId,
    settings: data.settings,
    runtimeInfo,
    appStatus,
    sessionStatuses: { ...sessionStatuses },
    auditLog: [...auditLog],
    workflowState: { ...workflowState },
    updateState: { ...updateState },
    gflowState: {
      ...gflowState,
      profiles: gflowState.profiles.map((p) => ({ ...p })),
      verifications: { ...gflowState.verifications },
    },
    agyCliState: {
      ...agyCliState,
      shellHook: {
        ...agyCliState.shellHook,
        rcFilesUpdated: [...agyCliState.shellHook.rcFilesUpdated],
      },
      statuses: Object.fromEntries(
        Object.entries(agyCliState.statuses).map(([id, st]) => [
          id,
          {
            ...st,
            ...(st.usageGroups
              ? {
                  usageGroups: st.usageGroups.map((g) => ({
                    ...g,
                    buckets: g.buckets.map((b) => ({ ...b })),
                  })),
                }
              : {}),
          },
        ]),
      ),
    },
    colabState: {
      ...colabState,
      profiles: colabState.profiles.map((p) => ({ ...p })),
      queries: { ...colabState.queries },
      credentialFlags: { ...colabState.credentialFlags },
    },
    isRefreshing,
    resolvedLanguage,
    systemLocale,
  };
}

function isUpdateBusy(): boolean {
  return (
    updateState.phase === 'checking' ||
    updateState.phase === 'downloading' ||
    updateState.phase === 'verifying' ||
    updateState.phase === 'installing'
  );
}

function scheduleBroadcastState(delayMs = 40): void {
  if (pendingBroadcastTimer) return;
  pendingBroadcastTimer = setTimeout(() => {
    pendingBroadcastTimer = null;
    broadcastState();
  }, delayMs);
}

function broadcastState(): void {
  if (pendingBroadcastTimer) {
    clearTimeout(pendingBroadcastTimer);
    pendingBroadcastTimer = null;
  }
  const snapshot = getSnapshotState();
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('state:updated', snapshot);
  }
  updateTray();
}

function isWorkflowRunning(): boolean {
  return (
    workflowState.phase !== 'idle' &&
    workflowState.phase !== 'done' &&
    workflowState.phase !== 'error' &&
    workflowState.phase !== 'cancelled'
  );
}

function enrichAppStatusWithAccount(status: AntigravityAppStatus): AntigravityAppStatus {
  if (!status.running || !status.runningProfileHome) {
    return { ...status, runningAccountId: null };
  }
  const settings = store.getSettings();
  const matched = store.listAccounts().find(
    (acc) => getProfileHomeDir(acc, settings.profilesRootDir) === status.runningProfileHome,
  );
  return {
    ...status,
    runningAccountId: matched?.id ?? null,
  };
}

function isAccountCurrentlyRunning(
  account: Pick<AccountProfile, 'id' | 'isolationMode'>,
  profilesRootDir: string,
): boolean {
  if (!appStatus?.running || !appStatus.runningProfileHome) {
    return false;
  }
  return getProfileHomeDir(account, profilesRootDir) === appStatus.runningProfileHome;
}

function updateTray(): void {
  if (!tray) return;
  const data = store.getState();
  const sysLocale = getSystemLocale();
  const lang = resolveLanguage(data.settings.language, sysLocale);
  const detectedLangLabel = getLanguageDisplayLabel(detectLanguageFromLocale(sysLocale));
  const trayMsgs = getMessages(lang).tray;

  const signature = JSON.stringify({
    activeAccountId: data.activeAccountId,
    accounts: data.accounts.map((a) => ({
      id: a.id,
      nickname: a.nickname,
      emailHint: a.emailHint ?? '',
      auth: sessionStatuses[a.id]?.authenticated === true,
    })),
    running: Boolean(appStatus?.running),
    isRefreshing,
    workflowBusy: isWorkflowRunning(),
    updateBusy: isUpdateBusy(),
    showTrayAccount: data.settings.showTrayAccount,
    gflowDefault: gflowState.defaultProfile,
    gflowBusy: gflowState.busy,
    gflowProfiles: gflowState.profiles.map((p) => `${p.name}:${p.isDefault ? 1 : 0}:${p.cookiesPresent ? 1 : 0}`),
    agyCliInstalled: agyCliState.installed,
    agyCliActiveId: agyCliState.activeAccountId,
    agyCliBusy: agyCliState.busy,
    agyCliHookInstalled: agyCliState.shellHook.installed,
    agyCliStatuses: data.accounts.map((a) => `${a.id}:${agyCliState.statuses[a.id]?.authenticated ? 1 : 0}`),
    colabActive: colabState.activeProfile,
    colabBusy: colabState.busy,
    colabProfiles: colabState.profiles.map(
      (p) => `${p.name}:${colabState.credentialFlags[p.name] ? 1 : 0}:${colabState.queries[p.name]?.balance ?? ''}`,
    ),
    language: data.settings.language,
    lang,
    detectedLangLabel,
  });
  if (signature === lastTraySignature) {
    return;
  }
  lastTraySignature = signature;

  const activeIdx = data.activeAccountId
    ? data.accounts.findIndex((a) => a.id === data.activeAccountId)
    : -1;
  const active = activeIdx >= 0 ? data.accounts[activeIdx] : undefined;
  const activeSlotIndex = activeIdx >= 0 ? activeIdx + 1 : null;

  tray.setToolTip(
    active
      ? `Antigravity Account Manager · ${active.nickname}${active.emailHint && active.emailHint !== active.nickname ? ` (${active.emailHint})` : ''}`
      : 'Antigravity Account Manager',
  );

  if (process.platform === 'darwin') {
    if (data.settings.showTrayAccount) {
      tray.setTitle(formatTraySlotBadge(activeSlotIndex), { fontType: 'monospaced' });
    } else {
      tray.setTitle('');
    }
  }

  const menuItems: Electron.MenuItemConstructorOptions[] = [
    {
      label:
        active && activeSlotIndex
          ? trayMsgs.currentPrefix(
              formatTrayMenuAccountLabel(
                active.nickname,
                activeSlotIndex,
                active.emailHint,
                trayMsgs.unnamedAccount,
              ),
            )
          : trayMsgs.noActive,
      enabled: false,
    },
    {
      label: appStatus?.running ? trayMsgs.appRunning : trayMsgs.appStopped,
      enabled: false,
    },
    { type: 'separator' },
  ];

  if (data.accounts.length > 0) {
    menuItems.push({
      label: trayMsgs.switchAccount,
      submenu: data.accounts.map((acc, idx) => {
        const status = sessionStatuses[acc.id];
        const readyTag = status?.authenticated ? '✓' : '○';
        return {
          label: `${acc.id === data.activeAccountId ? '● ' : '   '}#${idx + 1} ${acc.nickname}  ${readyTag}`,
          enabled: !isWorkflowRunning(),
          click: () => {
            showMainWindow();
            void startSwitchAndRestart({ accountId: acc.id });
          },
        };
      }),
    });
  } else {
    menuItems.push({
      label: trayMsgs.noAccounts,
      enabled: false,
    });
  }

  if (gflowState.installed && gflowState.profiles.length > 0) {
    menuItems.push({
      label: trayMsgs.switchGflow(gflowState.defaultProfile),
      submenu: gflowState.profiles.map((p) => {
        const verified = gflowState.verifications[p.name]?.verified;
        const readyTag = verified === true ? '✓' : p.cookiesPresent ? '✓' : '○';
        return {
          label: `${p.isDefault ? '● ' : '   '}${p.name}${p.googleAccount ? ` (${p.googleAccount})` : ''}  ${readyTag}`,
          enabled: !gflowState.busy,
          click: () => {
            void switchGflowProfileInternal(p.name);
          },
        };
      }),
    });
  }

  const activeCliAccount = agyCliState.activeAccountId
    ? data.accounts.find((a) => a.id === agyCliState.activeAccountId)
    : undefined;
  const agyCliSubmenu: Electron.MenuItemConstructorOptions[] = [];
  if (!agyCliState.installed) {
    agyCliSubmenu.push({
      label: trayMsgs.agyCliNotInstalled,
      enabled: false,
    });
  }
  agyCliSubmenu.push(
    {
      label: agyCliState.shellHook.installed
        ? trayMsgs.agyCliHookInstalled
        : trayMsgs.agyCliHookMissing,
      enabled: !agyCliState.shellHook.installed,
      ...(!agyCliState.shellHook.installed ? { click: () => showMainWindow() } : {}),
    },
    {
      label: trayMsgs.agyCliSwitchHint,
      enabled: false,
    },
    { type: 'separator' },
  );
  if (data.accounts.length > 0) {
    for (let idx = 0; idx < data.accounts.length; idx += 1) {
      const acc = data.accounts[idx];
      const cliStatus = agyCliState.statuses[acc.id];
      const desktopStatus = sessionStatuses[acc.id];
      const readyTag =
        cliStatus?.authenticated ?? desktopStatus?.authenticated ? '✓' : '○';
      const isActiveCli = acc.id === agyCliState.activeAccountId;
      agyCliSubmenu.push({
        label: `${isActiveCli ? '● ' : '   '}#${idx + 1} ${acc.nickname}${acc.emailHint && acc.emailHint !== acc.nickname ? ` (${acc.emailHint})` : ''}  ${readyTag}`,
        enabled: !agyCliState.busy,
        click: () => {
          void switchAgyCliAccountInternal(acc.id);
        },
      });
    }
  } else {
    agyCliSubmenu.push({
      label: trayMsgs.noAccounts,
      enabled: false,
    });
  }
  agyCliSubmenu.push(
    { type: 'separator' },
    {
      label: trayMsgs.agyCliOpenPanel,
      click: () => showMainWindow(),
    },
  );
  menuItems.push({
    label: trayMsgs.agyCliMenu(activeCliAccount ? activeCliAccount.nickname : null),
    submenu: agyCliSubmenu,
  });
  if (colabState.installed && colabState.profiles.length > 0) {
    menuItems.push({
      label: trayMsgs.switchColab(colabState.activeProfile),
      submenu: colabState.profiles.map((p) => {
        const hasCred = Boolean(colabState.credentialFlags[p.name]);
        const bal = colabState.queries[p.name]?.balance;
        const balText = typeof bal === 'number' ? ` · ${bal.toFixed(1)}` : '';
        return {
          label: `${p.name === colabState.activeProfile ? '● ' : '   '}${p.name}${p.email ? ` (${p.email})` : ''}${balText}  ${hasCred ? '✓' : '○'}`,
          enabled: !colabState.busy && hasCred,
          click: () => {
            void switchColabProfileInternal(p.name);
          },
        };
      }),
    });
  }

  menuItems.push(
    {
      label: trayMsgs.addAccount,
      enabled: !isWorkflowRunning(),
      click: () => {
        showMainWindow();
        void startQuickAddAccount({ restartAfterLogin: false });
      },
    },
    {
      label: isRefreshing ? trayMsgs.refreshing : trayMsgs.refresh,
      enabled: !isRefreshing && !isWorkflowRunning(),
      click: () => {
        void refreshAll();
      },
    },
    {
      label: isUpdateBusy() ? trayMsgs.updating : trayMsgs.checkUpdate,
      enabled: !isUpdateBusy(),
      click: () => {
        showMainWindow();
        void checkAndAutoUpdate({ autoInstall: true });
      },
    },
    { type: 'separator' },
    ...(process.platform === 'darwin'
      ? [
          {
            label: trayMsgs.showTraySlot,
            type: 'checkbox' as const,
            checked: data.settings.showTrayAccount,
            click: (item: Electron.MenuItem) => {
              store.updateSettings({ showTrayAccount: item.checked });
              broadcastState();
            },
          },
        ]
      : []),
    {
      label: trayMsgs.languageMenu,
      submenu: [
        {
          label: trayMsgs.languageFollowSystem(detectedLangLabel),
          type: 'radio',
          checked: data.settings.language === 'auto',
          click: () => {
            store.updateSettings({ language: 'auto' });
            broadcastState();
          },
        },
        {
          label: '简体中文',
          type: 'radio',
          checked: data.settings.language === 'zh-CN',
          click: () => {
            store.updateSettings({ language: 'zh-CN' });
            broadcastState();
          },
        },
        {
          label: 'English',
          type: 'radio',
          checked: data.settings.language === 'en',
          click: () => {
            store.updateSettings({ language: 'en' });
            broadcastState();
          },
        },
      ],
    },
    {
      label: trayMsgs.openPanel,
      click: () => showMainWindow(),
    },
    {
      label: trayMsgs.quit,
      click: () => app.quit(),
    },
  );

  tray.setContextMenu(Menu.buildFromTemplate(menuItems));
}

async function runWithConcurrency<T>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<void>,
): Promise<void> {
  if (items.length === 0) return;
  const workerCount = Math.max(1, Math.min(limit, items.length));
  let nextIndex = 0;
  const workers = Array.from({ length: workerCount }, async () => {
    while (nextIndex < items.length) {
      const idx = nextIndex++;
      await fn(items[idx]);
    }
  });
  await Promise.all(workers);
}

async function probeAccountInternal(
  account: AccountProfile,
  agyPath: string,
  settings: AppSettings,
  options?: { builtEnv?: BuiltProfileEnv },
): Promise<ProfileSessionStatus> {
  if (!store.getAccount(account.id)) {
    const fallbackBuilt = buildProfileEnv(account, { profilesRootDir: settings.profilesRootDir });
    return {
      accountId: account.id,
      authenticated: false,
      supportsLogout: false,
      checkedAt: new Date().toISOString(),
      profileHome: fallbackBuilt.profileHome,
      envPreview: fallbackBuilt.envPreview,
    };
  }

  const built =
    options?.builtEnv ??
    (account.isolationMode === 'isolated'
      ? await ensureIsolatedProfileReady(account, {
          profilesRootDir: settings.profilesRootDir,
          shareConversationsAndProjects: settings.shareConversationsAndProjects,
          shareGlobalCustomizations: settings.shareGlobalCustomizations,
          symlinkShellConfig: settings.symlinkShellConfig,
          isProfileInUse: isAccountCurrentlyRunning(account, settings.profilesRootDir),
          skipPushSummariesToHost: true,
          onAudit: recordAudit,
        })
      : buildProfileEnv(account, { profilesRootDir: settings.profilesRootDir }));

  const client = new AcpClient({
    agyPath,
    env: built.env,
    onAudit: recordAudit,
  });

  try {
    const initRes = await client.initialize();
    const probe = await client.probeAuthStatus(getProbeCwd());

    // Account may have been deleted while ACP subprocess was running
    if (!store.getAccount(account.id)) {
      return {
        accountId: account.id,
        authenticated: false,
        supportsLogout: false,
        checkedAt: new Date().toISOString(),
        profileHome: built.profileHome,
        envPreview: built.envPreview,
      };
    }

    if (probe.authenticated) {
      store.markVerified(account.id);
      if (probe.email) {
        store.syncDetectedIdentity(account.id, probe.email);
      }
    }

    if (runtimeInfo && !runtimeInfo.acpServerVersion && initRes.agentInfo?.version) {
      runtimeInfo = {
        ...runtimeInfo,
        acpServerVersion: initRes.agentInfo.version,
      };
    }

    const status: ProfileSessionStatus = {
      accountId: account.id,
      authenticated: probe.authenticated,
      detectedEmail: probe.email,
      supportsLogout: initRes.agentCapabilities?.auth?.logout !== undefined,
      checkedAt: new Date().toISOString(),
      profileHome: built.profileHome,
      envPreview: built.envPreview,
    };
    if (store.getAccount(account.id)) {
      sessionStatuses[account.id] = status;
    }
    return status;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const status: ProfileSessionStatus = {
      accountId: account.id,
      authenticated: false,
      supportsLogout: false,
      checkedAt: new Date().toISOString(),
      profileHome: built.profileHome,
      envPreview: built.envPreview,
      error: msg,
    };
    if (store.getAccount(account.id)) {
      sessionStatuses[account.id] = status;
    }
    return status;
  } finally {
    await client.close();
  }
}

async function refreshAll(): Promise<AppStateSnapshot> {
  if (isRefreshing) {
    return getSnapshotState();
  }
  isRefreshing = true;
  broadcastState();

  try {
    const settings = store.getSettings();
    const agyPath = resolveAgyBinary(settings.agyPathOverride);
    const [agyVersion, rawAppStatus] = await Promise.all([
      agyPath ? getAgyVersion(agyPath) : Promise.resolve(null),
      getAntigravityAppStatus(settings.antigravityAppPath),
    ]);
    appStatus = enrichAppStatusWithAccount(rawAppStatus);

    runtimeInfo = {
      platform: process.platform,
      agyPath,
      agyVersion,
      acpServerVersion: runtimeInfo?.acpServerVersion ?? null,
      realHome: os.homedir(),
      profilesRootDir: settings.profilesRootDir,
      checkedAt: new Date().toISOString(),
      error: agyPath ? undefined : getMessages(getResolvedLanguage()).main.agyNotFoundDetail,
    };
    scheduleBroadcastState();

    const accounts = store.listAccounts();
    const gflowPromise = refreshGflowState({ keepFeedback: true });
    const agyCliPromise = refreshAgyCliState({ keepFeedback: true, syncPointer: true });
    const colabPromise = refreshColabState({ keepFeedback: true });
    if (agyPath) {
      await runWithConcurrency(accounts, 3, async (acc) => {
        await probeAccountInternal(acc, agyPath, settings);
        scheduleBroadcastState();
      });
    }
    await Promise.all([gflowPromise, agyCliPromise]);
    await Promise.all([gflowPromise, colabPromise]);

    return getSnapshotState();
  } finally {
    isRefreshing = false;
    broadcastState();
  }
}

async function probeSingleAccount(accountId: string): Promise<AppStateSnapshot> {
  const m = getMessages(getResolvedLanguage()).main;
  const settings = store.getSettings();
  const agyPath = resolveAgyBinary(settings.agyPathOverride);
  const account = store.getAccount(accountId);
  if (!account) {
    throw new Error(m.accountNotFound);
  }
  appStatus = enrichAppStatusWithAccount(await getAntigravityAppStatus(settings.antigravityAppPath));
  if (!agyPath) {
    throw new Error(m.agyCliNotFound);
  }
  await probeAccountInternal(account, agyPath, settings);
  broadcastState();
  return getSnapshotState();
}

async function executeAcpLoginInProfile(
  target: AccountProfile,
  authMode: AuthMode,
  agyPath: string,
  env: NodeJS.ProcessEnv,
  signal: AbortSignal,
): Promise<void> {
  const m = getMessages(getResolvedLanguage()).main;
  if (authMode === 'terminal-login') {
    let terminalArgs = ['acp', '--login'];
    const probeClient = new AcpClient({ agyPath, env, onAudit: recordAudit });
    try {
      const initRes = await probeClient.initialize();
      const termMethod = initRes.authMethods?.find((m) => m.id === 'terminal-login');
      if (termMethod?.args?.length) {
        terminalArgs = ['acp', ...termMethod.args];
      }
    } catch {
      // keep default ['acp', '--login']
    } finally {
      await probeClient.close();
    }

    workflowState = {
      ...workflowState,
      phase: 'awaiting_auth',
      authMode,
      message: m.terminalLoginMsg(target.nickname, target.emailHint),
      terminalOutput: m.terminalLoginOutputInit,
    };
    broadcastState();

    const termSession = new TerminalLoginSession({
      agyPath,
      args: terminalArgs,
      env,
      onAudit: recordAudit,
    });
    activeTerminalSession = termSession;
    try {
      await termSession.start({
        onOutput: (fullOutput, detectedUrl) => {
          workflowState = {
            ...workflowState,
            terminalOutput: fullOutput,
            detectedUrl: detectedUrl ?? workflowState.detectedUrl,
          };
          scheduleBroadcastState();
        },
      });
    } finally {
      activeTerminalSession = null;
    }
    return;
  }

  workflowState = {
    ...workflowState,
    phase: 'awaiting_auth',
    authMode,
    message: m.browserLoginMsg(target.nickname, target.emailHint),
  };
  broadcastState();

  const authClient = new AcpClient({
    agyPath,
    env,
    onAudit: recordAudit,
    onAuthUrl: (url) => {
      if (workflowState.detectedUrl !== url) {
        workflowState = {
          ...workflowState,
          detectedUrl: url,
        };
        broadcastState();
      }
    },
  });
  try {
    await authClient.initialize();
    await authClient.authenticate(authMode, signal);
  } finally {
    await authClient.close();
  }
}

function getEffectivePostRestartCommands(settings: AppSettings): PostRestartCommandItem[] {
  if (settings.postRestartCommands && settings.postRestartCommands.length > 0) {
    return settings.postRestartCommands;
  }
  if (settings.postRestartCommand.trim()) {
    return [
      {
        id: 'legacy-post-cmd',
        name: getMessages(getResolvedLanguage()).main.defaultCommandName,
        command: settings.postRestartCommand.trim(),
        enabled: true,
      },
    ];
  }
  return [];
}

function formatHookWarningSuffix(hooksResult?: PostRestartHooksResult): string {
  if (!hooksResult || hooksResult.failed.length === 0) return '';
  const lang = getResolvedLanguage();
  const failedNames = hooksResult.failed.map((f) => f.name).join(lang === 'zh-CN' ? '、' : ', ');
  return getMessages(lang).main.hookFailureNote(hooksResult.failed.length, failedNames);
}

async function restartAntigravityForAccount(
  target: AccountProfile,
  settings: AppSettings,
  envPreview: Record<string, string>,
  options?: { preserveTargetConfig?: boolean },
): Promise<PostRestartHooksResult> {
  const m = getMessages(getResolvedLanguage()).main;
  if (!fs.existsSync(settings.antigravityAppPath)) {
    throw new Error(m.appNotFound(settings.antigravityAppPath));
  }

  let preservedArgs: string[] = [];
  let runningProfileHomeBeforeQuit: string | null = null;
  try {
    const runningProcs = await findAppProcessPids(settings.antigravityAppPath);
    preservedArgs = extractPreservedLaunchArgs(runningProcs);
    if (runningProcs.length > 0) {
      const statusBeforeQuit = await getAntigravityAppStatus(settings.antigravityAppPath);
      runningProfileHomeBeforeQuit = statusBeforeQuit.runningProfileHome ?? null;
    }
  } catch {
    preservedArgs = [];
    runningProfileHomeBeforeQuit = null;
  }
  const launchArgs = mergeLaunchArgs(parseLaunchArgs(settings.extraLaunchArgs), preservedArgs);

  const previousActiveAccount = store.getAccount(store.getActiveAccountId() ?? '');
  const previousActiveHome = previousActiveAccount
    ? getProfileHomeDir(previousActiveAccount, settings.profilesRootDir)
    : null;

  workflowState = {
    ...workflowState,
    phase: 'quitting_app',
    message: m.quittingApp(target.nickname),
  };
  broadcastState();

  await quitAppGracefully(settings.antigravityAppPath, { onAudit: recordAudit });
  appStatus = enrichAppStatusWithAccount(await getAntigravityAppStatus(settings.antigravityAppPath));

  // Flush the previous account's software configuration back to the canonical host store
  // after Antigravity has exited cleanly and persisted all in-memory settings to disk.
  try {
    if (options?.preserveTargetConfig) {
      if (target.isolationMode === 'isolated') {
        const targetHome = getProfileHomeDir(target, settings.profilesRootDir);
        await syncProfileConfigToHost(targetHome, {
          shareConversationsAndProjects: settings.shareConversationsAndProjects,
          shareGlobalCustomizations: settings.shareGlobalCustomizations,
          authoritative: true,
          onAudit: recordAudit,
        });
      }
    } else {
      const sourceProfileHome = runningProfileHomeBeforeQuit ?? previousActiveHome;
      const isAuthoritativeSource = Boolean(runningProfileHomeBeforeQuit);
      if (sourceProfileHome) {
        await syncProfileConfigToHost(sourceProfileHome, {
          shareConversationsAndProjects: settings.shareConversationsAndProjects,
          shareGlobalCustomizations: settings.shareGlobalCustomizations,
          authoritative: isAuthoritativeSource,
          onAudit: recordAudit,
        });
      }
      if (!sourceProfileHome || sourceProfileHome === os.homedir() || target.isolationMode === 'system') {
        await pruneHostDeletedConversationCaches({
          shareConversationsAndProjects: settings.shareConversationsAndProjects,
        });
      }
    }
  } catch {
    // Error details are already captured in the audit log; continue restarting the app.
  }

  if (target.isolationMode === 'isolated') {
    await ensureIsolatedProfileReady(target, {
      profilesRootDir: settings.profilesRootDir,
      shareConversationsAndProjects: settings.shareConversationsAndProjects,
      shareGlobalCustomizations: settings.shareGlobalCustomizations,
      symlinkShellConfig: settings.symlinkShellConfig,
      isProfileInUse: false,
      configSyncMode: 'pull-from-host',
      onAudit: recordAudit,
    });
  }

  workflowState = {
    ...workflowState,
    phase: 'launching_app',
    message: m.launchingApp(envPreview.HOME, launchArgs),
  };
  broadcastState();

  const launchedAtMs = Date.now();
  await launchAppWithEnv(settings.antigravityAppPath, envPreview, {
    launchArgs,
    onAudit: recordAudit,
  });

  store.setActiveAccount(target.id);
  appStatus = enrichAppStatusWithAccount(await getAntigravityAppStatus(settings.antigravityAppPath));

  if (settings.syncGflowOnAccountSwitch) {
    try {
      const gflowPath = resolveGflowBinary(settings.gflowPathOverride);
      const targetEmail = sessionStatuses[target.id]?.detectedEmail || target.emailHint;
      if (gflowPath && targetEmail) {
        const knownProfiles =
          gflowState.profiles.length > 0
            ? gflowState.profiles
            : await listGflowProfiles(gflowPath, recordAudit);
        const matched = findMatchingGflowProfileByEmail(knownProfiles, targetEmail);
        if (matched && !matched.isDefault) {
          await useGflowProfile(gflowPath, matched.name, recordAudit);
          await refreshGflowState({ keepFeedback: true });
          const lm = getMessages(getResolvedLanguage()).main;
          gflowState = {
            ...gflowState,
            message: lm.gflowSwitched(matched.name),
            error: undefined,
          };
          scheduleBroadcastState();
        }
      }
    } catch {
      // Linked gflow sync errors are captured in audit log without interrupting Antigravity switch.
    }
  }

  if (settings.syncCliOnAccountSwitch && store.getActiveCliAccountId() !== target.id) {
    try {
      await switchAgyCliAccountInternal(target.id, { silentIfBusy: true });
    } catch {
      // Linked agy CLI sync errors are captured in audit log without interrupting Antigravity switch.
    }
  }

  if (settings.syncColabOnAccountSwitch) {
    try {
      const colabPath = resolveColabBinary(settings.colabPathOverride);
      const colabPython = colabPath ? resolveColabPython(colabPath) : null;
      const targetEmail = sessionStatuses[target.id]?.detectedEmail || target.emailHint;
      if (colabPath && colabPython && targetEmail) {
        const matched = findMatchingColabProfileByEmail(
          store.listColabProfiles(),
          colabState.credentialFlags,
          targetEmail,
        );
        if (matched && matched.name !== store.getActiveColabProfile()) {
          const prevActive = store.getActiveColabProfile();
          await activateColabProfileCredential(
            colabPython,
            getColabHelperDir(),
            matched.name,
            prevActive,
            os.homedir(),
            recordAudit,
          );
          store.setActiveColabProfile(matched.name);
          await refreshColabState({ keepFeedback: true });
          const lm = getMessages(getResolvedLanguage()).main;
          colabState = {
            ...colabState,
            message: lm.colabSwitched(matched.name),
            error: undefined,
          };
          scheduleBroadcastState();
        }
      }
    } catch {
      // Linked Colab sync errors are captured in audit log without interrupting Antigravity switch.
    }
  }

  const hasCdpFlag = hasRemoteDebuggingPortFlag(launchArgs);
  const effectiveCommands = getEffectivePostRestartCommands(settings);

  if (hasCdpFlag || effectiveCommands.some((c) => c.enabled && c.command.trim())) {
    workflowState = {
      ...workflowState,
      message: m.attachingHooks,
    };
    broadcastState();
    return await runPostRestartCommands(effectiveCommands, {
      waitForPort: extractRemoteDebuggingPort(launchArgs),
      hasCdpFlag,
      profileHome: envPreview.HOME,
      launchedAtMs,
      onAudit: recordAudit,
    });
  }

  return { total: 0, succeeded: 0, failed: [] };
}

async function startLoginFlow(input: LoginStartInput): Promise<void> {
  const m = getMessages(getResolvedLanguage()).main;
  if (isWorkflowRunning()) {
    throw new Error(m.operationInProgress);
  }

  const target = store.getAccount(input.accountId);
  if (!target) {
    throw new Error(m.accountNotFound);
  }

  const settings = store.getSettings();
  const agyPath = resolveAgyBinary(settings.agyPathOverride);
  if (!agyPath) {
    workflowState = {
      kind: 'login',
      phase: 'error',
      targetAccountId: target.id,
      authMode: input.authMode,
      message: m.loginFailedTitle,
      error: m.agyCliNotFound,
    };
    broadcastState();
    return;
  }

  const abortController = new AbortController();
  activeWorkflowAbort = abortController;

  try {
    workflowState = {
      kind: 'login',
      phase: 'preparing_env',
      targetAccountId: target.id,
      authMode: input.authMode,
      restartAfterLogin: input.restartAfterLogin,
      message: m.preparingEnvWithKeychain(target.nickname),
    };
    broadcastState();

    const built = await ensureIsolatedProfileReady(target, {
      profilesRootDir: settings.profilesRootDir,
      shareConversationsAndProjects: settings.shareConversationsAndProjects,
      shareGlobalCustomizations: settings.shareGlobalCustomizations,
      symlinkShellConfig: settings.symlinkShellConfig,
      isProfileInUse: isAccountCurrentlyRunning(target, settings.profilesRootDir),
      skipPushSummariesToHost: true,
      onAudit: recordAudit,
    });

    if (abortController.signal.aborted) {
      throw new Error('Cancelled by user');
    }

    await executeAcpLoginInProfile(target, input.authMode, agyPath, built.env, abortController.signal);

    if (abortController.signal.aborted) {
      throw new Error('Cancelled by user');
    }

    workflowState = {
      ...workflowState,
      phase: 'probing',
      message: m.probingSession(target.nickname),
    };
    broadcastState();

    const status = await probeAccountInternal(target, agyPath, settings);
    if (!status.authenticated) {
      throw new Error(m.sessionStillUnauthenticated);
    }

    const latestTarget = store.getAccount(target.id) ?? target;

    let hooksResult: PostRestartHooksResult | undefined;
    if (input.restartAfterLogin) {
      hooksResult = await restartAntigravityForAccount(latestTarget, settings, built.envPreview);
    }

    const hookWarning = formatHookWarningSuffix(hooksResult);
    workflowState = {
      kind: 'login',
      phase: 'done',
      targetAccountId: latestTarget.id,
      authMode: input.authMode,
      restartAfterLogin: input.restartAfterLogin,
      message: input.restartAfterLogin
        ? m.loginSuccessRestarted(latestTarget.nickname, latestTarget.emailHint, hookWarning)
        : m.loginSuccessCached(latestTarget.nickname, latestTarget.emailHint),
    };
    broadcastState();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (abortController.signal.aborted || /cancelled by user/i.test(msg)) {
      workflowState = {
        kind: 'login',
        phase: 'cancelled',
        targetAccountId: target.id,
        authMode: input.authMode,
        message: m.loginCancelled,
      };
    } else {
      workflowState = {
        kind: 'login',
        phase: 'error',
        targetAccountId: target.id,
        authMode: input.authMode,
        message: m.loginErrorTitle,
        error: msg,
      };
    }
    broadcastState();
  } finally {
    activeWorkflowAbort = null;
    activeTerminalSession = null;
  }
}

async function startQuickAddAccount(options?: {
  restartAfterLogin?: boolean;
  authMode?: AuthMode;
}): Promise<void> {
  const lang = getResolvedLanguage();
  const m = getMessages(lang).main;
  if (isWorkflowRunning()) {
    throw new Error(m.operationInProgress);
  }

  const settings = store.getSettings();
  const authMode: AuthMode = options?.authMode ?? settings.defaultAuthMode ?? 'terminal-login';
  const agyPath = resolveAgyBinary(settings.agyPathOverride);
  if (!agyPath) {
    workflowState = {
      kind: 'quick_add',
      phase: 'error',
      authMode,
      autoCreatedAccount: true,
      message: m.quickAddFailedTitle,
      error: m.agyNotFoundDetail,
    };
    broadcastState();
    return;
  }

  const defaults = generateNextAccountDefaults(store.listAccounts(), lang);
  const created = store.upsertAccount(
    {
      nickname: defaults.nickname,
      color: defaults.color,
      isolationMode: 'isolated',
      preferredAuthMode: authMode,
    },
    lang,
  );

  const previewBuilt = buildProfileEnv(created, { profilesRootDir: settings.profilesRootDir });
  sessionStatuses[created.id] = {
    accountId: created.id,
    authenticated: false,
    supportsLogout: true,
    checkedAt: new Date().toISOString(),
    profileHome: previewBuilt.profileHome,
    envPreview: previewBuilt.envPreview,
  };

  const abortController = new AbortController();
  activeWorkflowAbort = abortController;

  try {
    workflowState = {
      kind: 'quick_add',
      phase: 'preparing_env',
      targetAccountId: created.id,
      authMode,
      restartAfterLogin: Boolean(options?.restartAfterLogin),
      autoCreatedAccount: true,
      message: m.quickAddPreparing(created.nickname),
    };
    broadcastState();

    const built = await ensureIsolatedProfileReady(created, {
      profilesRootDir: settings.profilesRootDir,
      shareConversationsAndProjects: settings.shareConversationsAndProjects,
      shareGlobalCustomizations: settings.shareGlobalCustomizations,
      symlinkShellConfig: settings.symlinkShellConfig,
      onAudit: recordAudit,
    });

    if (abortController.signal.aborted) {
      throw new Error('Cancelled by user');
    }

    await executeAcpLoginInProfile(
      created,
      authMode,
      agyPath,
      built.env,
      abortController.signal,
    );

    if (abortController.signal.aborted) {
      throw new Error('Cancelled by user');
    }

    workflowState = {
      ...workflowState,
      phase: 'probing',
      message: m.probingSession(created.nickname),
    };
    broadcastState();

    const status = await probeAccountInternal(created, agyPath, settings);
    if (!status.authenticated) {
      throw new Error(m.sessionStillUnauthenticated);
    }

    const latestCreated = store.getAccount(created.id) ?? created;

    let hooksResult: PostRestartHooksResult | undefined;
    if (options?.restartAfterLogin) {
      hooksResult = await restartAntigravityForAccount(latestCreated, settings, built.envPreview);
    }

    const hookWarning = formatHookWarningSuffix(hooksResult);
    workflowState = {
      kind: 'quick_add',
      phase: 'done',
      targetAccountId: latestCreated.id,
      authMode,
      restartAfterLogin: Boolean(options?.restartAfterLogin),
      autoCreatedAccount: true,
      message: options?.restartAfterLogin
        ? m.quickAddSuccessRestarted(latestCreated.nickname, latestCreated.emailHint, hookWarning)
        : latestCreated.emailHint
          ? m.quickAddSuccessEmail(latestCreated.emailHint, latestCreated.nickname)
          : m.quickAddSuccessGeneric(latestCreated.nickname),
    };
    broadcastState();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const isAuthenticated = sessionStatuses[created.id]?.authenticated === true;
    if (!isAuthenticated) {
      try {
        store.deleteAccount(created.id);
      } catch {
        // ignore rollback error
      }
      delete sessionStatuses[created.id];
      void stageAndRemoveIsolatedProfileDirAsync(created, settings.profilesRootDir, {
        onAudit: recordAudit,
      });
    }

    if (abortController.signal.aborted || /cancelled by user/i.test(msg)) {
      workflowState = {
        kind: 'quick_add',
        phase: 'cancelled',
        authMode,
        autoCreatedAccount: true,
        message: m.quickAddCancelled,
      };
    } else {
      workflowState = {
        kind: 'quick_add',
        phase: 'error',
        authMode,
        autoCreatedAccount: true,
        message: m.quickAddErrorTitle,
        error: msg,
      };
    }
    broadcastState();
  } finally {
    activeWorkflowAbort = null;
    activeTerminalSession = null;
  }
}

async function startSwitchAndRestart(
  input: SwitchStartInput,
  internalOptions?: { preserveTargetConfig?: boolean },
): Promise<void> {
  const m = getMessages(getResolvedLanguage()).main;
  if (isWorkflowRunning()) {
    throw new Error(m.operationInProgress);
  }

  const target = store.getAccount(input.accountId);
  if (!target) {
    throw new Error(m.accountNotFound);
  }

  const settings = store.getSettings();
  const agyPath = resolveAgyBinary(settings.agyPathOverride);
  if (!agyPath) {
    workflowState = {
      kind: 'switch',
      phase: 'error',
      targetAccountId: target.id,
      message: m.switchFailedTitle,
      error: m.agyCliNotFound,
    };
    broadcastState();
    return;
  }

  const authMode = input.authModeOverride ?? target.preferredAuthMode;
  const abortController = new AbortController();
  activeWorkflowAbort = abortController;

  try {
    workflowState = {
      kind: 'switch',
      phase: 'preparing_env',
      targetAccountId: target.id,
      authMode,
      restartAfterLogin: true,
      message: m.preparingSwitchEnv(target.nickname),
    };
    broadcastState();

    const built = await ensureIsolatedProfileReady(target, {
      profilesRootDir: settings.profilesRootDir,
      shareConversationsAndProjects: settings.shareConversationsAndProjects,
      shareGlobalCustomizations: settings.shareGlobalCustomizations,
      symlinkShellConfig: settings.symlinkShellConfig,
      isProfileInUse: isAccountCurrentlyRunning(target, settings.profilesRootDir),
      skipPushSummariesToHost: true,
      onAudit: recordAudit,
    });

    workflowState = {
      ...workflowState,
      phase: 'probing',
      message: m.checkingExistingSession(target.nickname),
    };
    broadcastState();

    let status = await probeAccountInternal(target, agyPath, settings, { builtEnv: built });

    if (!status.authenticated) {
      // First time for this slot (or expired session): authenticate via `agy acp`, then restart app.
      await executeAcpLoginInProfile(target, authMode, agyPath, built.env, abortController.signal);
      if (abortController.signal.aborted) {
        throw new Error('Cancelled by user');
      }
      workflowState = {
        ...workflowState,
        phase: 'probing',
        message: m.verifyingFreshSession(target.nickname),
      };
      broadcastState();
      status = await probeAccountInternal(target, agyPath, settings, { builtEnv: built });
      if (!status.authenticated) {
        throw new Error(m.freshSessionUnauthenticated);
      }
    }

    if (abortController.signal.aborted) {
      throw new Error('Cancelled by user');
    }

    const latestTarget = store.getAccount(target.id) ?? target;

    const hooksResult = await restartAntigravityForAccount(latestTarget, settings, built.envPreview, {
      preserveTargetConfig: internalOptions?.preserveTargetConfig,
    });
    const hookWarning = formatHookWarningSuffix(hooksResult);

    workflowState = {
      kind: 'switch',
      phase: 'done',
      targetAccountId: latestTarget.id,
      authMode,
      message: m.switchSuccess(latestTarget.nickname, latestTarget.emailHint, hookWarning),
    };
    broadcastState();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (abortController.signal.aborted || /cancelled by user/i.test(msg)) {
      workflowState = {
        kind: 'switch',
        phase: 'cancelled',
        targetAccountId: target.id,
        message: m.switchCancelled,
      };
    } else {
      workflowState = {
        kind: 'switch',
        phase: 'error',
        targetAccountId: target.id,
        message: m.switchErrorTitle,
        error: msg,
      };
    }
    broadcastState();
  } finally {
    activeWorkflowAbort = null;
    activeTerminalSession = null;
  }
}

async function restartActiveApp(): Promise<void> {
  const m = getMessages(getResolvedLanguage()).main;
  if (isWorkflowRunning()) {
    throw new Error(m.busyShort);
  }
  const activeId = store.getActiveAccountId();
  if (!activeId) {
    throw new Error(m.selectSlotFirst);
  }
  await startSwitchAndRestart({ accountId: activeId });
}

async function checkAndAutoUpdate(options?: {
  autoInstall?: boolean;
}): Promise<AppStateSnapshot> {
  if (isUpdateBusy()) {
    return getSnapshotState();
  }

  const lang = getResolvedLanguage();
  const m = getMessages(lang).main;
  const currentVersion = app.getVersion();
  const auditId = crypto.randomUUID();
  const startedAt = Date.now();

  updateState = {
    phase: 'checking',
    currentVersion,
    releaseUrl: RELEASES_PAGE_URL,
    message: m.checkingUpdate,
  };
  recordAudit({
    id: auditId,
    timestamp: new Date().toISOString(),
    source: 'APP_LIFECYCLE',
    operation: 'check github release',
    status: 'running',
    detail: `current=v${currentVersion}`,
  });

  try {
    const check = await checkGitHubLatestRelease({ currentVersion, lang });
    const checkedAt = new Date().toISOString();

    if (!check.hasUpdate) {
      updateState = {
        phase: 'up_to_date',
        currentVersion: check.currentVersion,
        latestVersion: check.latestVersion,
        releaseUrl: check.releaseUrl,
        checkedAt,
        message: m.upToDate(check.currentVersion),
      };
      recordAudit({
        id: auditId,
        timestamp: new Date().toISOString(),
        source: 'APP_LIFECYCLE',
        operation: 'check github release',
        status: 'ok',
        durationMs: Date.now() - startedAt,
        detail: `up-to-date (v${check.currentVersion})`,
      });
      broadcastState();
      return getSnapshotState();
    }

    recordAudit({
      id: auditId,
      timestamp: new Date().toISOString(),
      source: 'APP_LIFECYCLE',
      operation: 'check github release',
      status: 'ok',
      durationMs: Date.now() - startedAt,
      detail: `found v${check.latestVersion} (current=v${check.currentVersion})`,
    });

    if (process.platform !== 'darwin') {
      const assetHint = check.zipAsset
        ? m.updateAvailableNonMacAsset(process.platform, check.zipAsset.name)
        : m.updateAvailableNonMacPage;
      updateState = {
        phase: 'available',
        currentVersion: check.currentVersion,
        latestVersion: check.latestVersion,
        releaseUrl: check.releaseUrl,
        releaseNotes: check.releaseNotes,
        assetName: check.zipAsset?.name,
        checkedAt,
        message: m.updateAvailableBanner(check.latestVersion, assetHint),
      };
      broadcastState();
      return getSnapshotState();
    }

    const targetAppPath = resolveCurrentAppBundlePath();
    if (options?.autoInstall === false || !targetAppPath || !check.zipAsset) {
      const reasonHint = !targetAppPath
        ? m.devModeUpdateHint
        : !check.zipAsset
          ? m.missingMacZipHint
          : m.clickDownloadHint;
      updateState = {
        phase: 'available',
        currentVersion: check.currentVersion,
        latestVersion: check.latestVersion,
        releaseUrl: check.releaseUrl,
        releaseNotes: check.releaseNotes,
        assetName: check.zipAsset?.name,
        checkedAt,
        message: m.updateAvailableBanner(check.latestVersion, reasonHint),
      };
      broadcastState();
      return getSnapshotState();
    }

    const staged = await prepareAndStageMacUpdate({
      zipUrl: check.zipAsset.browser_download_url,
      assetName: check.zipAsset.name,
      sha256Url: check.sha256Asset?.browser_download_url,
      targetAppPath,
      lang,
      onStage: (phase, message, progressPercent) => {
        updateState = {
          phase,
          currentVersion: check.currentVersion,
          latestVersion: check.latestVersion,
          releaseUrl: check.releaseUrl,
          assetName: check.zipAsset?.name,
          progressPercent,
          checkedAt,
          message,
        };
        broadcastState();
      },
      onAudit: recordAudit,
    });

    updateState = {
      phase: 'installing',
      currentVersion: check.currentVersion,
      latestVersion: check.latestVersion,
      releaseUrl: check.releaseUrl,
      assetName: check.zipAsset.name,
      progressPercent: 100,
      checkedAt,
      message: m.updateInstalledRestarting(check.latestVersion),
    };
    broadcastState();

    launchDetachedApplyScript(staged.applyScriptPath);
    setTimeout(() => {
      app.exit(0);
    }, 300);

    return getSnapshotState();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    updateState = {
      phase: 'error',
      currentVersion,
      releaseUrl: RELEASES_PAGE_URL,
      checkedAt: new Date().toISOString(),
      message: m.updateFailed(msg),
      error: msg,
    };
    recordAudit({
      id: auditId,
      timestamp: new Date().toISOString(),
      source: 'APP_LIFECYCLE',
      operation: 'check github release',
      status: 'error',
      durationMs: Date.now() - startedAt,
      detail: msg,
    });
    broadcastState();
    return getSnapshotState();
  }
}

async function logoutAccount(accountId: string): Promise<AppStateSnapshot> {
  const m = getMessages(getResolvedLanguage()).main;
  const target = store.getAccount(accountId);
  if (!target) {
    throw new Error(m.accountNotFound);
  }
  const settings = store.getSettings();
  const agyPath = resolveAgyBinary(settings.agyPathOverride);
  if (!agyPath) {
    throw new Error(m.agyCliNotFound);
  }

  const built = buildProfileEnv(target, { profilesRootDir: settings.profilesRootDir });
  const client = new AcpClient({ agyPath, env: built.env, onAudit: recordAudit });
  try {
    await client.initialize();
    const probe = await client.probeAuthStatus(getProbeCwd());
    if (probe.authenticated) {
      await client.logout();
    }
  } finally {
    await client.close();
  }

  delete agyCliState.statuses[accountId];
  return await probeSingleAccount(accountId);
}

function applyThemeSetting(theme: AppSettings['theme']): void {
  nativeTheme.themeSource = theme;
}

function showMainWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createMainWindow();
  }
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  }
}

function resolveAppIconPath(): string | null {
  const candidates = [
    path.join(__dirname, '../icon.png'),
    path.join(__dirname, '../docs/icon.png'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

function createMainWindow(): void {
  const isSmokeTest = process.env.ACP_MANAGER_SMOKE_TEST === '1';

  const appIconPath = resolveAppIconPath();

  mainWindow = new BrowserWindow({
    width: 1160,
    height: 780,
    minWidth: 940,
    minHeight: 640,
    show: !isSmokeTest,
    title: 'Antigravity Account Manager',
    ...(process.platform === 'darwin'
      ? {
          titleBarStyle: 'hiddenInset' as const,
          trafficLightPosition: { x: 16, y: 19 },
          ...(isSmokeTest
            ? { backgroundColor: '#0b0f19' }
            : {
                vibrancy: 'under-window' as const,
                visualEffectState: 'active' as const,
                backgroundColor: '#00000000',
              }),
        }
      : {
          autoHideMenuBar: true,
          backgroundColor: '#0b0f19',
          ...(appIconPath ? { icon: appIconPath } : {}),
        }),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.webContents.on('preload-error', (_event, preloadPath, error) => {
    console.error('PRELOAD_ERROR', preloadPath, error);
    if (isSmokeTest) app.exit(1);
  });

  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    console.error('RENDER_GONE', details);
    if (isSmokeTest) app.exit(1);
  });

  if (isSmokeTest) {
    const smokeTimeout = setTimeout(() => {
      console.error('ELECTRON_SMOKE_TIMEOUT');
      app.exit(1);
    }, 10000);

    mainWindow.webContents.once('did-finish-load', () => {
      setTimeout(() => {
        if (!mainWindow || mainWindow.isDestroyed()) {
          clearTimeout(smokeTimeout);
          app.exit(1);
          return;
        }
        mainWindow.webContents
          .executeJavaScript(
            `(() => ({
              hasBridge: typeof window.accountManager === 'object' && window.accountManager !== null,
              rootLen: document.getElementById('root')?.innerHTML.length ?? 0,
              title: document.body.innerText.slice(0, 80),
            }))()`,
          )
          .then((result: { hasBridge: boolean; rootLen: number; title: string }) => {
            clearTimeout(smokeTimeout);
            if (result.hasBridge && result.rootLen > 50) {
              console.log('ELECTRON_SMOKE_OK', JSON.stringify(result));
              app.exit(0);
            } else {
              console.error('ELECTRON_SMOKE_FAIL', JSON.stringify(result));
              app.exit(1);
            }
          })
          .catch((err: unknown) => {
            clearTimeout(smokeTimeout);
            console.error('ELECTRON_SMOKE_EXEC_ERROR', err);
            app.exit(1);
          });
      }, 800);
    });
  }

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    void mainWindow.loadURL(devUrl);
  } else {
    void mainWindow.loadFile(path.join(__dirname, '../dist/index.html'));
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

async function refreshGflowState(options?: { keepFeedback?: boolean }): Promise<GflowState> {
  const settings = store.getSettings();
  const gflowPath = resolveGflowBinary(settings.gflowPathOverride);
  if (!gflowPath) {
    gflowState = {
      installed: false,
      binaryPath: null,
      version: null,
      profiles: [],
      defaultProfile: null,
      verifications: {},
      busy: gflowState.busy,
      activeOp: gflowState.activeOp,
      activeProfile: gflowState.activeProfile,
      checkedAt: new Date().toISOString(),
      ...(options?.keepFeedback
        ? { message: gflowState.message, error: gflowState.error, output: gflowState.output }
        : {}),
    };
    scheduleBroadcastState();
    return gflowState;
  }

  try {
    const [version, profiles] = await Promise.all([
      getGflowVersion(gflowPath),
      listGflowProfiles(gflowPath, recordAudit),
    ]);
    const validNames = new Set(profiles.map((p) => p.name));
    const retainedVerifications: GflowState['verifications'] = {};
    for (const [name, v] of Object.entries(gflowState.verifications)) {
      if (validNames.has(name)) {
        retainedVerifications[name] = v;
      }
    }
    const defaultProfile = profiles.find((p) => p.isDefault)?.name ?? null;
    gflowState = {
      installed: true,
      binaryPath: gflowPath,
      version,
      profiles,
      defaultProfile,
      verifications: retainedVerifications,
      busy: gflowState.busy,
      activeOp: gflowState.activeOp,
      activeProfile: gflowState.activeProfile,
      checkedAt: new Date().toISOString(),
      ...(options?.keepFeedback
        ? { message: gflowState.message, error: gflowState.error, output: gflowState.output }
        : {}),
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    gflowState = {
      ...gflowState,
      installed: true,
      binaryPath: gflowPath,
      error: msg,
      checkedAt: new Date().toISOString(),
    };
  }
  scheduleBroadcastState();
  return gflowState;
}

function requireGflowBinary(): string {
  const m = getMessages(getResolvedLanguage()).main;
  const gflowPath = resolveGflowBinary(store.getSettings().gflowPathOverride);
  if (!gflowPath) {
    throw new Error(m.gflowNotFound);
  }
  return gflowPath;
}

async function switchGflowProfileInternal(profileName: string): Promise<AppStateSnapshot> {
  const m = getMessages(getResolvedLanguage()).main;
  if (gflowState.busy) {
    throw new Error(m.busyShort);
  }
  const gflowPath = requireGflowBinary();
  gflowState = {
    ...gflowState,
    busy: true,
    activeOp: 'use',
    activeProfile: profileName,
    message: undefined,
    error: undefined,
    output: undefined,
  };
  broadcastState();

  try {
    await useGflowProfile(gflowPath, profileName, recordAudit);
    gflowState = { ...gflowState, busy: false, activeOp: 'idle', activeProfile: undefined };
    await refreshGflowState({ keepFeedback: true });
    gflowState = {
      ...gflowState,
      message: m.gflowSwitched(profileName),
      error: undefined,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    gflowState = {
      ...gflowState,
      busy: false,
      activeOp: 'idle',
      activeProfile: undefined,
      error: msg,
    };
  }
  broadcastState();
  return getSnapshotState();
}

async function verifyGflowProfileInternal(profileName: string): Promise<AppStateSnapshot> {
  const m = getMessages(getResolvedLanguage()).main;
  if (gflowState.busy) {
    throw new Error(m.busyShort);
  }
  const gflowPath = requireGflowBinary();
  gflowState = {
    ...gflowState,
    busy: true,
    activeOp: 'status',
    activeProfile: profileName,
    message: m.gflowStatusRunning(profileName),
    error: undefined,
    output: undefined,
  };
  broadcastState();

  try {
    const verification = await checkGflowProfileStatus(gflowPath, profileName, recordAudit);
    const prev = gflowState.verifications[profileName];
    let merged: GflowState['verifications'][string] = {
      ...verification,
      ...(prev?.credits !== undefined ? { credits: prev.credits } : {}),
      ...(prev?.subscriptionCredits !== undefined
        ? { subscriptionCredits: prev.subscriptionCredits }
        : {}),
      ...(prev?.tier !== undefined ? { tier: prev.tier } : {}),
      ...(prev?.creditsCheckedAt ? { creditsCheckedAt: prev.creditsCheckedAt } : {}),
    };
    let statusMessage = verification.message || undefined;

    if (verification.verified) {
      try {
        const entry = await getGflowProfileCredits(gflowPath, profileName, recordAudit);
        const now = new Date().toISOString();
        if (entry.status === 'ok') {
          merged = {
            ...merged,
            account: verification.account || entry.email,
            credits: entry.credits,
            subscriptionCredits: entry.subscriptionCredits,
            tier: entry.tier,
            creditsCheckedAt: now,
            creditsError: undefined,
          };
          if (typeof entry.credits === 'number') {
            statusMessage = m.gflowStatusWithCredits(
              verification.account || entry.email || profileName,
              entry.credits,
            );
          }
        } else {
          merged = {
            ...merged,
            creditsError: entry.error || 'Credits check failed',
          };
        }
      } catch (creditsErr) {
        merged = {
          ...merged,
          creditsError: creditsErr instanceof Error ? creditsErr.message : String(creditsErr),
        };
      }
    }

    gflowState = {
      ...gflowState,
      busy: false,
      activeOp: 'idle',
      activeProfile: undefined,
      verifications: {
        ...gflowState.verifications,
        [profileName]: merged,
      },
      message: statusMessage,
      error: verification.verified ? undefined : verification.message || undefined,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    gflowState = {
      ...gflowState,
      busy: false,
      activeOp: 'idle',
      activeProfile: undefined,
      error: msg,
    };
  }
  broadcastState();
  return getSnapshotState();
}

async function checkGflowCreditsInternal(options?: {
  profile?: string;
  all?: boolean;
}): Promise<AppStateSnapshot> {
  const m = getMessages(getResolvedLanguage()).main;
  if (gflowState.busy) {
    throw new Error(m.busyShort);
  }
  const gflowPath = requireGflowBinary();
  const isAll = Boolean(options?.all || !options?.profile);
  const targetLabel = isAll ? 'all' : (options?.profile ?? 'all');

  gflowState = {
    ...gflowState,
    busy: true,
    activeOp: 'credits',
    activeProfile: isAll ? undefined : options?.profile,
    message: m.gflowCreditsRunning(targetLabel),
    error: undefined,
    output: undefined,
  };
  broadcastState();

  try {
    const now = new Date().toISOString();
    const nextVerifications = { ...gflowState.verifications };
    let message: string | undefined;
    let errorMsg: string | undefined;

    if (isAll) {
      const { entries, totalCredits } = await listGflowCredits(gflowPath, recordAudit);
      let okCount = 0;
      for (const entry of entries) {
        const prev = nextVerifications[entry.profile];
        if (entry.status === 'ok') {
          okCount += 1;
          nextVerifications[entry.profile] = {
            verified: entry.authenticated,
            account: entry.email || prev?.account,
            message: prev?.message,
            checkedAt: now,
            credits: entry.credits,
            subscriptionCredits: entry.subscriptionCredits,
            tier: entry.tier,
            creditsCheckedAt: now,
            creditsError: undefined,
          };
        } else {
          nextVerifications[entry.profile] = {
            verified: prev?.verified ?? entry.authenticated,
            account: entry.email || prev?.account,
            message: prev?.message,
            checkedAt: prev?.checkedAt ?? now,
            ...(prev?.credits !== undefined ? { credits: prev.credits } : {}),
            ...(prev?.subscriptionCredits !== undefined
              ? { subscriptionCredits: prev.subscriptionCredits }
              : {}),
            ...(prev?.tier !== undefined ? { tier: prev.tier } : {}),
            ...(prev?.creditsCheckedAt ? { creditsCheckedAt: prev.creditsCheckedAt } : {}),
            creditsError: entry.error || 'Credits check failed',
          };
        }
      }
      message = m.gflowCreditsListDone(okCount, totalCredits);
    } else if (options?.profile) {
      const entry = await getGflowProfileCredits(gflowPath, options.profile, recordAudit);
      const prev = nextVerifications[options.profile];
      if (entry.status === 'ok') {
        nextVerifications[options.profile] = {
          verified: entry.authenticated,
          account: entry.email || prev?.account,
          message: prev?.message,
          checkedAt: now,
          credits: entry.credits,
          subscriptionCredits: entry.subscriptionCredits,
          tier: entry.tier,
          creditsCheckedAt: now,
          creditsError: undefined,
        };
        message = m.gflowCreditsUserDone(options.profile, entry.credits);
      } else {
        nextVerifications[options.profile] = {
          verified: prev?.verified ?? entry.authenticated,
          account: entry.email || prev?.account,
          message: prev?.message,
          checkedAt: prev?.checkedAt ?? now,
          ...(prev?.credits !== undefined ? { credits: prev.credits } : {}),
          creditsError: entry.error || 'Credits check failed',
        };
        errorMsg = entry.error || m.gflowCreditsUserDone(options.profile, null);
      }
    }

    gflowState = {
      ...gflowState,
      busy: false,
      activeOp: 'idle',
      activeProfile: undefined,
      verifications: nextVerifications,
      message,
      error: errorMsg,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    gflowState = {
      ...gflowState,
      busy: false,
      activeOp: 'idle',
      activeProfile: undefined,
      error: msg,
    };
  }
  broadcastState();
  return getSnapshotState();
}

async function renewGflowInternal(options?: {
  profile?: string;
  all?: boolean;
}): Promise<AppStateSnapshot> {
  const m = getMessages(getResolvedLanguage()).main;
  if (gflowState.busy) {
    throw new Error(m.busyShort);
  }
  const gflowPath = requireGflowBinary();
  const targetLabel = options?.all || !options?.profile ? 'all' : options.profile;
  gflowState = {
    ...gflowState,
    busy: true,
    activeOp: 'renew',
    activeProfile: options?.profile,
    message: m.gflowRenewRunning(targetLabel),
    error: undefined,
    output: undefined,
  };
  broadcastState();

  try {
    const res = await renewGflowProfiles(gflowPath, {
      profile: options?.profile,
      all: options?.all,
      onAudit: recordAudit,
    });
    gflowState = { ...gflowState, busy: false, activeOp: 'idle', activeProfile: undefined };
    await refreshGflowState({ keepFeedback: true });
    gflowState = {
      ...gflowState,
      message: m.gflowRenewDone,
      output: res.output || undefined,
      error: res.ok ? undefined : res.output || m.gflowRenewDone,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    gflowState = {
      ...gflowState,
      busy: false,
      activeOp: 'idle',
      activeProfile: undefined,
      error: msg,
    };
  }
  broadcastState();
  return getSnapshotState();
}

async function startGflowLoginInternal(input: GflowLoginInput): Promise<void> {
  const m = getMessages(getResolvedLanguage()).main;
  if (gflowState.busy) {
    throw new Error(m.busyShort);
  }
  let gflowPath: string;
  try {
    gflowPath = requireGflowBinary();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    gflowState = { ...gflowState, error: msg };
    broadcastState();
    return;
  }

  gflowState = {
    ...gflowState,
    busy: true,
    activeOp: 'login',
    activeProfile: input.profile,
    message: m.gflowLoginRunning(input.profile),
    output: '',
    error: undefined,
  };
  broadcastState();

  const session = new GflowLoginSession({ gflowPath, input, onAudit: recordAudit });
  activeGflowLoginSession = session;

  try {
    await session.start({
      onOutput: (fullOutput) => {
        gflowState = {
          ...gflowState,
          output: fullOutput,
        };
        scheduleBroadcastState();
      },
    });
    gflowState = { ...gflowState, busy: false, activeOp: 'idle', activeProfile: undefined };
    await refreshGflowState({ keepFeedback: true });
    let loginSuccessMessage = m.gflowLoginSuccess(input.profile);
    try {
      const entry = await getGflowProfileCredits(gflowPath, input.profile, recordAudit);
      if (entry.status === 'ok') {
        const now = new Date().toISOString();
        gflowState = {
          ...gflowState,
          verifications: {
            ...gflowState.verifications,
            [input.profile]: {
              verified: entry.authenticated,
              account: entry.email || gflowState.verifications[input.profile]?.account,
              checkedAt: now,
              credits: entry.credits,
              subscriptionCredits: entry.subscriptionCredits,
              tier: entry.tier,
              creditsCheckedAt: now,
            },
          },
        };
        if (typeof entry.credits === 'number') {
          loginSuccessMessage = `${loginSuccessMessage} · ${m.gflowStatusWithCredits(
            entry.email || input.profile,
            entry.credits,
          )}`;
        }
      }
    } catch {
      // credits lookup after login is best-effort
    }
    gflowState = {
      ...gflowState,
      message: loginSuccessMessage,
      error: undefined,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const isCancelled = /cancelled by user/i.test(msg);
    gflowState = {
      ...gflowState,
      busy: false,
      activeOp: 'idle',
      activeProfile: undefined,
      message: isCancelled ? m.gflowLoginCancelled : gflowState.message,
      error: isCancelled ? undefined : msg,
    };
  } finally {
    if (activeGflowLoginSession === session) {
      activeGflowLoginSession = null;
    }
    broadcastState();
  }
}

async function logoutGflowProfileInternal(profileName: string): Promise<AppStateSnapshot> {
  const m = getMessages(getResolvedLanguage()).main;
  if (gflowState.busy) {
    throw new Error(m.busyShort);
  }
  const gflowPath = requireGflowBinary();
  gflowState = {
    ...gflowState,
    busy: true,
    activeOp: 'logout',
    activeProfile: profileName,
    message: undefined,
    error: undefined,
    output: undefined,
  };
  broadcastState();

  try {
    await logoutGflowProfile(gflowPath, profileName, recordAudit);
    gflowState = { ...gflowState, busy: false, activeOp: 'idle', activeProfile: undefined };
    await refreshGflowState({ keepFeedback: true });
    gflowState = {
      ...gflowState,
      message: m.gflowLoggedOut(profileName),
      error: undefined,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    gflowState = {
      ...gflowState,
      busy: false,
      activeOp: 'idle',
      activeProfile: undefined,
      error: msg,
    };
  }
  broadcastState();
  return getSnapshotState();
}

function getAgyCliFeedbackText(lang: ResolvedLanguage) {
  if (lang === 'zh-CN') {
    return {
      switching: (name: string) => `正在切换 agy CLI 当前槽位至「${name}」...`,
      switchedWithHook: (name: string) =>
        `已将 agy CLI 切换至「${name}」（已打开的终端下次运行 agy 立即生效）`,
      switchedNoHook: (name: string) =>
        `已将 agy CLI 指针切换至「${name}」（请安装 Shell Hook 以在任意终端直接运行 agy，或复制槽位启动命令）`,
      checkingStatusAll: '正在检测全部槽位的 agy CLI 登录状态...',
      checkingStatusOne: (name: string) => `正在检测「${name}」的 agy CLI 登录状态...`,
      statusDoneAll: (authed: number, total: number) =>
        `已完成 ${total} 个槽位的 agy CLI 状态检测（${authed} 个已登录）`,
      statusDoneOne: (name: string, email?: string, authed?: boolean) =>
        authed
          ? `「${name}」已登录 agy CLI${email ? ` (${email})` : ''}`
          : `「${name}」尚未登录 agy CLI`,
      checkingUsageAll: '正在查询全部槽位的 agy CLI 官方用量...',
      checkingUsageOne: (name: string) => `正在查询「${name}」的 agy CLI 官方用量...`,
      usageDoneAll: (checked: number, total: number) =>
        `已完成 ${checked}/${total} 个槽位的 agy CLI 用量查询`,
      usageDoneOne: (name: string) => `已更新「${name}」的 agy CLI 用量`,
      usageUnauthenticated: (name: string) =>
        `「${name}」尚未登录 agy CLI，请先在该槽位完成 agy login 或 ACP 登录`,
      installingHook: '正在安装 agy CLI Shell Hook...',
      installedHook: (files: string[]) =>
        `已安装 agy CLI Shell Hook（${files.join(', ')}）。请新开终端或执行一次 source 生效，之后所有终端切号均即时生效。`,
      uninstallingHook: '正在卸载 agy CLI Shell Hook...',
      uninstalledHook: '已卸载 agy CLI Shell Hook，你的 Shell 配置文件其余内容均已保留。',
    };
  }
  return {
    switching: (name: string) => `Switching agy CLI active slot to "${name}"...`,
    switchedWithHook: (name: string) =>
      `Switched agy CLI to "${name}" (takes effect immediately on the next agy command in all terminals)`,
    switchedNoHook: (name: string) =>
      `Updated agy CLI pointer to "${name}" (install the Shell Hook for seamless terminal switching, or copy the launch command)`,
    checkingStatusAll: 'Checking agy CLI login status across all slots...',
    checkingStatusOne: (name: string) => `Checking agy CLI login status for "${name}"...`,
    statusDoneAll: (authed: number, total: number) =>
      `Checked agy CLI login status for ${total} slot(s) (${authed} signed in)`,
    statusDoneOne: (name: string, email?: string, authed?: boolean) =>
      authed
        ? `"${name}" is signed in to agy CLI${email ? ` (${email})` : ''}`
        : `"${name}" is not signed in to agy CLI`,
    checkingUsageAll: 'Checking official agy CLI usage across all slots...',
    checkingUsageOne: (name: string) => `Checking official agy CLI usage for "${name}"...`,
    usageDoneAll: (checked: number, total: number) =>
      `Fetched agy CLI usage for ${checked}/${total} slot(s)`,
    usageDoneOne: (name: string) => `Updated agy CLI usage for "${name}"`,
    usageUnauthenticated: (name: string) =>
      `"${name}" is not signed in to agy CLI — sign in via ACP or agy login first`,
    installingHook: 'Installing agy CLI Shell Hook...',
    installedHook: (files: string[]) =>
      `Installed agy CLI Shell Hook (${files.join(', ')}). Open a new terminal or source your RC file once; future switches apply instantly.`,
    uninstallingHook: 'Removing agy CLI Shell Hook...',
    uninstalledHook: 'Removed agy CLI Shell Hook while preserving the rest of your shell config.',
  };
}

async function ensureAccountEnvForCli(
  account: AccountProfile,
  settings: AppSettings,
): Promise<BuiltProfileEnv> {
  if (account.isolationMode === 'isolated') {
    return await ensureIsolatedProfileReady(account, {
      profilesRootDir: settings.profilesRootDir,
      shareConversationsAndProjects: settings.shareConversationsAndProjects,
      shareGlobalCustomizations: settings.shareGlobalCustomizations,
      symlinkShellConfig: settings.symlinkShellConfig,
      isProfileInUse: isAccountCurrentlyRunning(account, settings.profilesRootDir),
      skipPushSummariesToHost: true,
      onAudit: recordAudit,
    });
  }
  return buildProfileEnv(account, { profilesRootDir: settings.profilesRootDir });
}

function syncActiveAgyCliPointerIfNeeded(agyPath: string | null): void {
  const settings = store.getSettings();
  const activeCliId = store.getActiveCliAccountId();
  if (!activeCliId) return;
  const activeAccount = store.getAccount(activeCliId);
  if (!activeAccount) {
    store.setActiveCliAccount(null);
    clearActiveAgyCliPointer(settings.profilesRootDir, recordAudit);
    return;
  }
  const built = buildProfileEnv(activeAccount, { profilesRootDir: settings.profilesRootDir });
  writeActiveAgyCliPointer({
    profilesRootDir: settings.profilesRootDir,
    account: activeAccount,
    builtEnv: built,
    agyBinaryPath: agyPath,
    email:
      agyCliState.statuses[activeAccount.id]?.email ||
      sessionStatuses[activeAccount.id]?.detectedEmail ||
      activeAccount.emailHint,
  });
}

function pruneAgyCliStatuses(
  statuses: Record<string, AgyCliAccountStatus>,
): Record<string, AgyCliAccountStatus> {
  const validIds = new Set(store.listAccounts().map((a) => a.id));
  const pruned: Record<string, AgyCliAccountStatus> = {};
  for (const [id, st] of Object.entries(statuses)) {
    if (validIds.has(id)) {
      pruned[id] = st;
    }
  }
  return pruned;
}

async function refreshAgyCliState(options?: {
  keepFeedback?: boolean;
  syncPointer?: boolean;
}): Promise<AgyCliState> {
  const settings = store.getSettings();
  const agyPath = resolveAgyBinary(settings.agyPathOverride);
  const version = agyPath ? await getAgyVersion(agyPath) : null;
  const rawHook = getAgyCliShellHookStatus({ profilesRootDir: settings.profilesRootDir });
  const shellHook = {
    ...rawHook,
    ...(options?.keepFeedback && agyCliState.shellHook.needsReloadHint && rawHook.installed
      ? { needsReloadHint: true }
      : {}),
  };

  let activeAccountId = store.getActiveCliAccountId();
  const validIds = new Set(store.listAccounts().map((a) => a.id));
  if (activeAccountId && !validIds.has(activeAccountId)) {
    store.setActiveCliAccount(null);
    clearActiveAgyCliPointer(settings.profilesRootDir, recordAudit);
    activeAccountId = null;
  }

  if (options?.syncPointer !== false && activeAccountId) {
    try {
      syncActiveAgyCliPointerIfNeeded(agyPath);
    } catch {
      // Non-fatal pointer refresh error
    }
  }

  const retainedStatuses: Record<string, AgyCliAccountStatus> = {};
  for (const [id, st] of Object.entries(agyCliState.statuses)) {
    if (validIds.has(id)) {
      retainedStatuses[id] = st;
    }
  }

  agyCliState = {
    installed: Boolean(agyPath),
    binaryPath: agyPath,
    version,
    activeAccountId,
    shellHook,
    statuses: retainedStatuses,
    busy: agyCliState.busy,
    activeOp: agyCliState.activeOp,
    targetAccountId: agyCliState.targetAccountId,
    checkedAt: new Date().toISOString(),
    ...(options?.keepFeedback
      ? {
          message: agyCliState.message,
          output: agyCliState.output,
          error: agyCliState.error,
        }
      : {}),
  };
  scheduleBroadcastState();
  return agyCliState;
}

async function switchAgyCliAccountInternal(
  accountId: string,
  options?: { silentIfBusy?: boolean },
): Promise<AppStateSnapshot> {
  const lang = getResolvedLanguage();
  const m = getMessages(lang).main;
  const feedback = getAgyCliFeedbackText(lang);

  if (agyCliState.busy) {
    if (options?.silentIfBusy) {
      return getSnapshotState();
    }
    throw new Error(m.busyShort);
  }

  const target = store.getAccount(accountId);
  if (!target) {
    throw new Error(m.accountNotFound);
  }

  const settings = store.getSettings();
  const previousCliId = store.getActiveCliAccountId();
  const previousAccount =
    previousCliId && previousCliId !== target.id ? store.getAccount(previousCliId) : undefined;

  agyCliState = {
    ...agyCliState,
    busy: true,
    activeOp: 'switch',
    targetAccountId: target.id,
    message: feedback.switching(target.nickname),
    error: undefined,
    output: undefined,
  };
  broadcastState();

  try {
    const agyPath = resolveAgyBinary(settings.agyPathOverride);
    const version = agyPath
      ? agyCliState.binaryPath === agyPath && agyCliState.version
        ? agyCliState.version
        : await getAgyVersion(agyPath)
      : null;

    const built = await ensureAccountEnvForCli(target, settings);

    try {
      const previousHome = previousAccount
        ? getProfileHomeDir(previousAccount, settings.profilesRootDir)
        : null;
      syncAgyCliSettings({
        previousHome,
        targetHome: built.profileHome,
        onAudit: recordAudit,
      });
    } catch {
      // Non-credential settings sync is best-effort and never blocks switching
    }

    writeActiveAgyCliPointer({
      profilesRootDir: settings.profilesRootDir,
      account: target,
      builtEnv: built,
      agyBinaryPath: agyPath,
      email:
        agyCliState.statuses[target.id]?.email ||
        sessionStatuses[target.id]?.detectedEmail ||
        target.emailHint,
      onAudit: recordAudit,
    });

    store.setActiveCliAccount(target.id);
    const rawHook = getAgyCliShellHookStatus({ profilesRootDir: settings.profilesRootDir });
    const shellHook = {
      ...rawHook,
      ...(agyCliState.shellHook.needsReloadHint && rawHook.installed
        ? { needsReloadHint: true }
        : {}),
    };

    agyCliState = {
      ...agyCliState,
      installed: Boolean(agyPath),
      binaryPath: agyPath,
      version,
      activeAccountId: target.id,
      shellHook,
      busy: false,
      activeOp: 'idle',
      targetAccountId: undefined,
      checkedAt: new Date().toISOString(),
      message: shellHook.installed
        ? feedback.switchedWithHook(target.nickname)
        : feedback.switchedNoHook(target.nickname),
      error: undefined,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    agyCliState = {
      ...agyCliState,
      busy: false,
      activeOp: 'idle',
      targetAccountId: undefined,
      error: msg,
    };
  }
  broadcastState();
  return getSnapshotState();
}

async function checkAgyCliStatusInternal(options?: {
  accountId?: string;
  all?: boolean;
}): Promise<AppStateSnapshot> {
  const lang = getResolvedLanguage();
  const m = getMessages(lang).main;
  const feedback = getAgyCliFeedbackText(lang);

  if (agyCliState.busy) {
    throw new Error(m.busyShort);
  }

  const settings = store.getSettings();
  const agyPath = resolveAgyBinary(settings.agyPathOverride);
  if (!agyPath) {
    throw new Error(m.agyCliNotFound);
  }

  const isAll = Boolean(options?.all || !options?.accountId);
  let targets: AccountProfile[];
  if (isAll) {
    targets = store.listAccounts();
  } else {
    const single = store.getAccount(options?.accountId ?? '');
    if (!single) {
      throw new Error(m.accountNotFound);
    }
    targets = [single];
  }

  agyCliState = {
    ...agyCliState,
    installed: true,
    binaryPath: agyPath,
    busy: true,
    activeOp: 'status',
    targetAccountId: isAll ? undefined : targets[0]?.id,
    message: isAll
      ? feedback.checkingStatusAll
      : feedback.checkingStatusOne(targets[0].nickname),
    error: undefined,
    output: undefined,
  };
  broadcastState();

  try {
    let authedCount = 0;

    await runWithConcurrency(targets, 3, async (acc) => {
      if (!store.getAccount(acc.id)) return;
      const built = await ensureAccountEnvForCli(acc, settings);
      const checked = await checkAgyCliLoginStatus(agyPath, built, acc.id, recordAudit);
      if (!store.getAccount(acc.id)) return;

      const prev = agyCliState.statuses[acc.id];
      const merged: AgyCliAccountStatus = checked.authenticated
        ? {
            ...checked,
            ...(prev?.usageGroups ? { usageGroups: prev.usageGroups } : {}),
            ...(prev?.usageSummaryText ? { usageSummaryText: prev.usageSummaryText } : {}),
            ...(prev?.usageCheckedAt ? { usageCheckedAt: prev.usageCheckedAt } : {}),
            ...(prev?.usageError ? { usageError: prev.usageError } : {}),
          }
        : checked;

      if (checked.authenticated) {
        authedCount += 1;
        store.markVerified(acc.id);
        if (checked.email) {
          store.syncDetectedIdentity(acc.id, checked.email);
        }
      }
      agyCliState = {
        ...agyCliState,
        statuses: pruneAgyCliStatuses({
          ...agyCliState.statuses,
          [acc.id]: merged,
        }),
      };
      scheduleBroadcastState();
    });

    if (store.getActiveCliAccountId()) {
      try {
        syncActiveAgyCliPointerIfNeeded(agyPath);
      } catch {
        // Non-fatal
      }
    }

    const finalStatuses = pruneAgyCliStatuses(agyCliState.statuses);
    const singleStatus = !isAll && targets[0] ? finalStatuses[targets[0].id] : undefined;
    const latestSingle = !isAll && targets[0] ? store.getAccount(targets[0].id) ?? targets[0] : undefined;
    agyCliState = {
      ...agyCliState,
      statuses: finalStatuses,
      busy: false,
      activeOp: 'idle',
      targetAccountId: undefined,
      checkedAt: new Date().toISOString(),
      message: isAll
        ? feedback.statusDoneAll(authedCount, targets.length)
        : latestSingle
          ? feedback.statusDoneOne(
              latestSingle.nickname,
              singleStatus?.email,
              singleStatus?.authenticated,
            )
          : undefined,
      error: !isAll ? singleStatus?.error : undefined,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    agyCliState = {
      ...agyCliState,
      busy: false,
      activeOp: 'idle',
      targetAccountId: undefined,
      error: msg,
    };
  }
  broadcastState();
  return getSnapshotState();
}

async function checkAgyCliUsageInternal(options?: {
  accountId?: string;
  all?: boolean;
}): Promise<AppStateSnapshot> {
  const lang = getResolvedLanguage();
  const m = getMessages(lang).main;
  const feedback = getAgyCliFeedbackText(lang);

  if (agyCliState.busy) {
    throw new Error(m.busyShort);
  }

  const settings = store.getSettings();
  const agyPath = resolveAgyBinary(settings.agyPathOverride);
  if (!agyPath) {
    throw new Error(m.agyCliNotFound);
  }

  const isAll = Boolean(options?.all || !options?.accountId);
  let targets: AccountProfile[];
  if (isAll) {
    targets = store.listAccounts();
  } else {
    const single = store.getAccount(options?.accountId ?? '');
    if (!single) {
      throw new Error(m.accountNotFound);
    }
    targets = [single];
  }

  agyCliState = {
    ...agyCliState,
    installed: true,
    binaryPath: agyPath,
    busy: true,
    activeOp: 'usage',
    targetAccountId: isAll ? undefined : targets[0]?.id,
    message: isAll
      ? feedback.checkingUsageAll
      : feedback.checkingUsageOne(targets[0].nickname),
    error: undefined,
    output: undefined,
  };
  broadcastState();

  try {
    let checkedUsageCount = 0;

    await runWithConcurrency(targets, 3, async (acc) => {
      if (!store.getAccount(acc.id)) return;
      const built = await ensureAccountEnvForCli(acc, settings);
      const loginStatus = await checkAgyCliLoginStatus(agyPath, built, acc.id, recordAudit);
      if (!store.getAccount(acc.id)) return;

      if (!loginStatus.authenticated) {
        agyCliState = {
          ...agyCliState,
          statuses: pruneAgyCliStatuses({
            ...agyCliState.statuses,
            [acc.id]: loginStatus,
          }),
        };
        scheduleBroadcastState();
        return;
      }

      store.markVerified(acc.id);
      if (loginStatus.email) {
        store.syncDetectedIdentity(acc.id, loginStatus.email);
      }

      const usage = await checkAgyCliUsage(agyPath, built, acc.id, recordAudit);
      if (!store.getAccount(acc.id)) return;

      if (!usage.usageError) {
        checkedUsageCount += 1;
      }

      agyCliState = {
        ...agyCliState,
        statuses: pruneAgyCliStatuses({
          ...agyCliState.statuses,
          [acc.id]: {
            ...loginStatus,
            ...usage,
          },
        }),
      };
      scheduleBroadcastState();
    });

    const finalStatuses = pruneAgyCliStatuses(agyCliState.statuses);
    const singleStatus = !isAll && targets[0] ? finalStatuses[targets[0].id] : undefined;
    const latestSingle = !isAll && targets[0] ? store.getAccount(targets[0].id) ?? targets[0] : undefined;

    let doneMsg: string | undefined;
    let doneErr: string | undefined;
    if (isAll) {
      doneMsg = feedback.usageDoneAll(checkedUsageCount, targets.length);
    } else if (latestSingle) {
      if (singleStatus && !singleStatus.authenticated) {
        doneMsg = feedback.usageUnauthenticated(latestSingle.nickname);
        doneErr = singleStatus.error;
      } else {
        doneMsg = feedback.usageDoneOne(latestSingle.nickname);
        doneErr = singleStatus?.usageError;
      }
    }

    agyCliState = {
      ...agyCliState,
      statuses: finalStatuses,
      busy: false,
      activeOp: 'idle',
      targetAccountId: undefined,
      checkedAt: new Date().toISOString(),
      message: doneMsg,
      error: doneErr,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    agyCliState = {
      ...agyCliState,
      busy: false,
      activeOp: 'idle',
      targetAccountId: undefined,
      error: msg,
    };
  }
  broadcastState();
  return getSnapshotState();
}

function getColabHelperDir(): string {
  return path.join(app.getPath('userData'), 'colab-helper');
}

function requireColabRuntime(): { colabPath: string; pythonPath: string; helperDir: string } {
  const m = getMessages(getResolvedLanguage()).main;
  const colabPath = resolveColabBinary(store.getSettings().colabPathOverride);
  if (!colabPath) {
    throw new Error(m.colabNotFound);
  }
  const pythonPath = resolveColabPython(colabPath);
  if (!pythonPath) {
    throw new Error(m.colabPythonNotFound);
  }
  return { colabPath, pythonPath, helperDir: getColabHelperDir() };
}

async function refreshColabState(options?: {
  keepFeedback?: boolean;
  probeSystemWhoami?: boolean;
}): Promise<ColabState> {
  const settings = store.getSettings();
  const colabPath = resolveColabBinary(settings.colabPathOverride);
  const profiles = store.listColabProfiles();
  let activeProfile = store.getActiveColabProfile();
  if (activeProfile && !profiles.some((p) => p.name === activeProfile)) {
    store.setActiveColabProfile(null);
    activeProfile = null;
  }

  if (!colabPath) {
    colabState = {
      installed: false,
      binaryPath: null,
      pythonPath: null,
      version: null,
      profiles,
      activeProfile,
      systemHasCredential: false,
      queries: {},
      credentialFlags: {},
      busy: colabState.busy,
      activeOp: colabState.activeOp,
      opProfile: colabState.opProfile,
      checkedAt: new Date().toISOString(),
      ...(options?.keepFeedback
        ? {
            message: colabState.message,
            error: colabState.error,
            output: colabState.output,
            loginUrl: colabState.loginUrl,
          }
        : {}),
    };
    scheduleBroadcastState();
    return colabState;
  }

  const pythonPath = resolveColabPython(colabPath);
  const helperDir = getColabHelperDir();

  try {
    const [version, credCheck] = await Promise.all([
      getColabVersion(colabPath),
      pythonPath
        ? checkColabCredentialsPresence(
            pythonPath,
            helperDir,
            profiles.map((p) => p.name),
            recordAudit,
          )
        : Promise.resolve<{ systemHasCredential: boolean; profiles: Record<string, boolean> }>({
            systemHasCredential: false,
            profiles: {},
          }),
    ]);

    let systemEmail = credCheck.systemHasCredential ? colabState.systemEmail : undefined;
    if (credCheck.systemHasCredential && (options?.probeSystemWhoami || !systemEmail)) {
      const sysWho = await probeSystemColabWhoami(colabPath, recordAudit);
      if (sysWho.authenticated && sysWho.email) {
        systemEmail = sysWho.email;
      }
    }

    const validNames = new Set(profiles.map((p) => p.name));
    const retainedQueries: ColabState['queries'] = {};
    for (const [name, q] of Object.entries(colabState.queries)) {
      if (validNames.has(name)) {
        retainedQueries[name] = {
          ...q,
          hasCredential: Boolean(credCheck.profiles[name]),
        };
      }
    }

    colabState = {
      installed: true,
      binaryPath: colabPath,
      pythonPath,
      version,
      profiles,
      activeProfile,
      systemHasCredential: credCheck.systemHasCredential,
      systemEmail,
      queries: retainedQueries,
      credentialFlags: credCheck.profiles,
      busy: colabState.busy,
      activeOp: colabState.activeOp,
      opProfile: colabState.opProfile,
      checkedAt: new Date().toISOString(),
      ...(options?.keepFeedback
        ? {
            message: colabState.message,
            error: colabState.error,
            output: colabState.output,
            loginUrl: colabState.loginUrl,
          }
        : {}),
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    colabState = {
      ...colabState,
      installed: true,
      binaryPath: colabPath,
      pythonPath,
      profiles,
      activeProfile,
      error: msg,
      checkedAt: new Date().toISOString(),
    };
  }

  scheduleBroadcastState();
  return colabState;
}

async function adoptSystemColabInternal(customName?: string): Promise<AppStateSnapshot> {
  const m = getMessages(getResolvedLanguage()).main;
  if (colabState.busy) {
    throw new Error(m.busyShort);
  }
  const { colabPath, pythonPath, helperDir } = requireColabRuntime();
  colabState = {
    ...colabState,
    busy: true,
    activeOp: 'adopt',
    message: undefined,
    error: undefined,
    output: undefined,
    loginUrl: undefined,
  };
  broadcastState();

  let adoptedName: string | null = null;
  try {
    let detectedEmail = colabState.systemEmail;
    if (!detectedEmail) {
      const sysWho = await probeSystemColabWhoami(colabPath, recordAudit);
      if (sysWho.authenticated && sysWho.email) {
        detectedEmail = sysWho.email;
      }
    }
    const baseName = customName?.trim() || deriveColabProfileNameFromEmail(detectedEmail);
    const validated = validateColabProfileName(baseName);
    await adoptSystemColabCredential(pythonPath, helperDir, validated, recordAudit);
    const profileDir = getColabProfileDir(validated, os.homedir());
    fs.mkdirSync(profileDir, { recursive: true });
    store.upsertColabProfile({
      name: validated,
      email: detectedEmail,
      profileDir,
    });
    store.setActiveColabProfile(validated);
    adoptedName = validated;
    colabState = {
      ...colabState,
      busy: false,
      activeOp: 'idle',
      opProfile: undefined,
      systemEmail: detectedEmail,
    };
    await refreshColabState({ keepFeedback: true });
    colabState = {
      ...colabState,
      message: m.colabAdopted(validated),
      error: undefined,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    colabState = {
      ...colabState,
      busy: false,
      activeOp: 'idle',
      opProfile: undefined,
      error: msg,
    };
  }
  broadcastState();
  if (adoptedName) {
    return await queryColabProfileInternal(adoptedName);
  }
  return getSnapshotState();
}

async function switchColabProfileInternal(profileName: string): Promise<AppStateSnapshot> {
  const m = getMessages(getResolvedLanguage()).main;
  if (colabState.busy) {
    throw new Error(m.busyShort);
  }
  const { pythonPath, helperDir } = requireColabRuntime();
  colabState = {
    ...colabState,
    busy: true,
    activeOp: 'use',
    opProfile: profileName,
    message: undefined,
    error: undefined,
    output: undefined,
    loginUrl: undefined,
  };
  broadcastState();

  try {
    const prevActive = store.getActiveColabProfile();
    await activateColabProfileCredential(
      pythonPath,
      helperDir,
      profileName,
      prevActive,
      os.homedir(),
      recordAudit,
    );
    store.setActiveColabProfile(profileName);
    colabState = { ...colabState, busy: false, activeOp: 'idle', opProfile: undefined };
    await refreshColabState({ keepFeedback: true, probeSystemWhoami: true });
    colabState = {
      ...colabState,
      message: m.colabSwitched(profileName),
      error: undefined,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    colabState = {
      ...colabState,
      busy: false,
      activeOp: 'idle',
      opProfile: undefined,
      error: msg,
    };
  }
  broadcastState();
  return getSnapshotState();
}

async function queryColabProfileInternal(profileName: string): Promise<AppStateSnapshot> {
  const m = getMessages(getResolvedLanguage()).main;
  if (colabState.busy) {
    throw new Error(m.busyShort);
  }
  const { colabPath, pythonPath, helperDir } = requireColabRuntime();
  colabState = {
    ...colabState,
    busy: true,
    activeOp: 'query',
    opProfile: profileName,
    message: m.colabQueryRunning(profileName),
    error: undefined,
    output: undefined,
    loginUrl: undefined,
  };
  broadcastState();

  try {
    const result = await queryColabProfile({
      colabPath,
      pythonPath,
      helperDir,
      profileName,
      homeDir: os.homedir(),
      onAudit: recordAudit,
    });
    store.markColabQueried(profileName, result.email);
    colabState = {
      ...colabState,
      busy: false,
      activeOp: 'idle',
      opProfile: undefined,
      profiles: store.listColabProfiles(),
      credentialFlags: {
        ...colabState.credentialFlags,
        [profileName]: result.hasCredential,
      },
      queries: {
        ...colabState.queries,
        [profileName]: result,
      },
      message: result.authenticated
        ? m.colabQueryDone(
            profileName,
            result.balance ?? null,
            result.activeAssignments ?? result.sessions.length,
          )
        : undefined,
      error: result.authenticated ? result.error : result.error || m.colabNotFound,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    colabState = {
      ...colabState,
      busy: false,
      activeOp: 'idle',
      opProfile: undefined,
      error: msg,
    };
  }
  broadcastState();
  return getSnapshotState();
}

async function queryAllColabProfilesInternal(): Promise<AppStateSnapshot> {
  const m = getMessages(getResolvedLanguage()).main;
  if (colabState.busy) {
    throw new Error(m.busyShort);
  }
  const { colabPath, pythonPath, helperDir } = requireColabRuntime();
  const profiles = store.listColabProfiles();
  if (profiles.length === 0) {
    return getSnapshotState();
  }
  colabState = {
    ...colabState,
    busy: true,
    activeOp: 'query_all',
    opProfile: undefined,
    message: m.colabQueryAllRunning,
    error: undefined,
    output: undefined,
    loginUrl: undefined,
  };
  broadcastState();

  try {
    const nextQueries = { ...colabState.queries };
    const nextCredFlags = { ...colabState.credentialFlags };
    let okCount = 0;
    let totalBalance: number | null = null;
    let totalSessions = 0;

    await runWithConcurrency(profiles, 2, async (prof) => {
      const res = await queryColabProfile({
        colabPath,
        pythonPath,
        helperDir,
        profileName: prof.name,
        homeDir: os.homedir(),
        onAudit: recordAudit,
      });
      nextQueries[prof.name] = res;
      nextCredFlags[prof.name] = res.hasCredential;
      store.markColabQueried(prof.name, res.email);
      if (res.authenticated) {
        okCount += 1;
        if (typeof res.balance === 'number') {
          totalBalance = (totalBalance ?? 0) + res.balance;
        }
        totalSessions += res.activeAssignments ?? res.sessions.length;
      }
      colabState = {
        ...colabState,
        profiles: store.listColabProfiles(),
        queries: { ...nextQueries },
        credentialFlags: { ...nextCredFlags },
      };
      scheduleBroadcastState();
    });

    colabState = {
      ...colabState,
      busy: false,
      activeOp: 'idle',
      opProfile: undefined,
      profiles: store.listColabProfiles(),
      queries: nextQueries,
      credentialFlags: nextCredFlags,
      message: m.colabQueryAllDone(okCount, totalBalance, totalSessions),
      error: undefined,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    colabState = {
      ...colabState,
      busy: false,
      activeOp: 'idle',
      opProfile: undefined,
      error: msg,
    };
  }
  broadcastState();
  return getSnapshotState();
}

async function installAgyCliHookInternal(): Promise<AppStateSnapshot> {
  const lang = getResolvedLanguage();
  const m = getMessages(lang).main;
  const feedback = getAgyCliFeedbackText(lang);

  if (agyCliState.busy) {
    throw new Error(m.busyShort);
  }

  const settings = store.getSettings();
  agyCliState = {
    ...agyCliState,
    busy: true,
    activeOp: 'install_hook',
    targetAccountId: undefined,
    message: feedback.installingHook,
    error: undefined,
    output: undefined,
  };
  broadcastState();

  try {
    const shellHook = installAgyCliShellHook({
      profilesRootDir: settings.profilesRootDir,
      onAudit: recordAudit,
    });
    const agyPath = resolveAgyBinary(settings.agyPathOverride);
    if (store.getActiveCliAccountId()) {
      syncActiveAgyCliPointerIfNeeded(agyPath);
    }
    agyCliState = {
      ...agyCliState,
      installed: Boolean(agyPath),
      binaryPath: agyPath,
      shellHook,
      busy: false,
      activeOp: 'idle',
      checkedAt: new Date().toISOString(),
      message: feedback.installedHook(shellHook.rcFilesUpdated),
      error: undefined,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    agyCliState = {
      ...agyCliState,
      busy: false,
      activeOp: 'idle',
      error: msg,
    };
  }
  broadcastState();
  return getSnapshotState();
}

async function uninstallAgyCliHookInternal(): Promise<AppStateSnapshot> {
  const lang = getResolvedLanguage();
  const m = getMessages(lang).main;
  const feedback = getAgyCliFeedbackText(lang);

  if (agyCliState.busy) {
    throw new Error(m.busyShort);
  }

  const settings = store.getSettings();
  agyCliState = {
    ...agyCliState,
    busy: true,
    activeOp: 'uninstall_hook',
    targetAccountId: undefined,
    message: feedback.uninstallingHook,
    error: undefined,
    output: undefined,
  };
  broadcastState();

  try {
    const shellHook = uninstallAgyCliShellHook({
      profilesRootDir: settings.profilesRootDir,
      onAudit: recordAudit,
    });
    agyCliState = {
      ...agyCliState,
      shellHook,
      busy: false,
      activeOp: 'idle',
      checkedAt: new Date().toISOString(),
      message: feedback.uninstalledHook,
      error: undefined,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    agyCliState = {
      ...agyCliState,
      busy: false,
      activeOp: 'idle',
      error: msg,
    };
  }
  broadcastState();
  return getSnapshotState();
}

function getAgyCliLaunchCommandInternal(accountId: string): string {
  const m = getMessages(getResolvedLanguage()).main;
  const account = store.getAccount(accountId);
  if (!account) {
    throw new Error(m.accountNotFound);
  }
  const settings = store.getSettings();
  const built = buildProfileEnv(account, { profilesRootDir: settings.profilesRootDir });
  const agyPath = resolveAgyBinary(settings.agyPathOverride);
  return buildAgyCliLaunchCommand(account, built, agyPath, process.platform);
}

async function startColabLoginInternal(input: ColabLoginInput): Promise<void> {
  const m = getMessages(getResolvedLanguage()).main;
  if (colabState.busy) {
    throw new Error(m.busyShort);
  }
  let colabPath: string;
  let pythonPath: string;
  let helperDir: string;
  let profileName: string;
  try {
    const runtime = requireColabRuntime();
    colabPath = runtime.colabPath;
    pythonPath = runtime.pythonPath;
    helperDir = runtime.helperDir;
    profileName = validateColabProfileName(input.profile);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    colabState = { ...colabState, error: msg };
    broadcastState();
    return;
  }

  const profileDir = getColabProfileDir(profileName, os.homedir());
  fs.mkdirSync(profileDir, { recursive: true });

  colabState = {
    ...colabState,
    busy: true,
    activeOp: 'login',
    opProfile: profileName,
    message: m.colabLoginRunning(profileName),
    output: '',
    loginUrl: undefined,
    error: undefined,
  };
  broadcastState();

  try {
    // Clear only this isolated profile's credential so `colab whoami` triggers fresh OAuth2 consent
    await deleteColabProfileCredential(pythonPath, helperDir, profileName, undefined, recordAudit);
  } catch {
    // proceed cleanly even if slot had no credential
  }

  const session = new ColabLoginSession({
    colabPath,
    helperDir,
    input: { profile: profileName, note: input.note },
    homeDir: os.homedir(),
    onAudit: recordAudit,
  });
  activeColabLoginSession = session;

  let succeeded = false;
  try {
    const { email } = await session.start({
      onOutput: (fullOutput) => {
        colabState = { ...colabState, output: fullOutput };
        scheduleBroadcastState();
      },
      onUrl: (url) => {
        colabState = { ...colabState, loginUrl: url };
        broadcastState();
      },
    });
    store.upsertColabProfile({
      name: profileName,
      email,
      note: input.note,
      profileDir,
    });
    if (!store.getActiveColabProfile()) {
      await activateColabProfileCredential(
        pythonPath,
        helperDir,
        profileName,
        null,
        os.homedir(),
        recordAudit,
      );
      store.setActiveColabProfile(profileName);
    }
    succeeded = true;
    colabState = {
      ...colabState,
      busy: false,
      activeOp: 'idle',
      opProfile: undefined,
      loginUrl: undefined,
    };
    await refreshColabState({ keepFeedback: true });
    colabState = {
      ...colabState,
      message: m.colabLoginSuccess(profileName, email),
      error: undefined,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const isCancelled = /cancelled by user/i.test(msg);
    colabState = {
      ...colabState,
      busy: false,
      activeOp: 'idle',
      opProfile: undefined,
      loginUrl: undefined,
      message: isCancelled ? m.colabLoginCancelled : colabState.message,
      error: isCancelled ? undefined : msg,
    };
  } finally {
    if (activeColabLoginSession === session) {
      activeColabLoginSession = null;
    }
    broadcastState();
  }

  if (succeeded) {
    await queryColabProfileInternal(profileName);
  }
}

async function stopColabSessionInternal(
  profileName: string,
  endpointOrName: string,
): Promise<AppStateSnapshot> {
  const m = getMessages(getResolvedLanguage()).main;
  if (colabState.busy) {
    throw new Error(m.busyShort);
  }
  const { colabPath, helperDir } = requireColabRuntime();
  colabState = {
    ...colabState,
    busy: true,
    activeOp: 'stop_session',
    opProfile: profileName,
    message: undefined,
    error: undefined,
    output: undefined,
  };
  broadcastState();

  let stopped = false;
  try {
    const out = await stopColabProfileSession({
      colabPath,
      helperDir,
      profileName,
      endpointOrName,
      homeDir: os.homedir(),
      onAudit: recordAudit,
    });
    stopped = true;
    colabState = {
      ...colabState,
      busy: false,
      activeOp: 'idle',
      opProfile: undefined,
      message: m.colabSessionStopped(endpointOrName),
      output: out || undefined,
      error: undefined,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    colabState = {
      ...colabState,
      busy: false,
      activeOp: 'idle',
      opProfile: undefined,
      error: msg,
    };
  }
  broadcastState();
  if (stopped) {
    return await queryColabProfileInternal(profileName);
  }
  return getSnapshotState();
}

async function deleteColabProfileInternal(profileName: string): Promise<AppStateSnapshot> {
  const m = getMessages(getResolvedLanguage()).main;
  if (colabState.busy) {
    throw new Error(m.busyShort);
  }
  const colabPath = resolveColabBinary(store.getSettings().colabPathOverride);
  const pythonPath = colabPath ? resolveColabPython(colabPath) : null;
  const helperDir = getColabHelperDir();

  colabState = {
    ...colabState,
    busy: true,
    activeOp: 'delete',
    opProfile: profileName,
    message: undefined,
    error: undefined,
    output: undefined,
  };
  broadcastState();

  try {
    if (pythonPath) {
      await deleteColabProfileCredential(pythonPath, helperDir, profileName, undefined, recordAudit);
    }
    const profileDir = getColabProfileDir(profileName, os.homedir());
    fs.rmSync(profileDir, { recursive: true, force: true });
    store.deleteColabProfile(profileName);
    colabState = { ...colabState, busy: false, activeOp: 'idle', opProfile: undefined };
    await refreshColabState({ keepFeedback: true });
    colabState = {
      ...colabState,
      message: m.colabDeleted(profileName),
      error: undefined,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    colabState = {
      ...colabState,
      busy: false,
      activeOp: 'idle',
      opProfile: undefined,
      error: msg,
    };
  }
  broadcastState();
  return getSnapshotState();
}

function registerIpcHandlers(): void {
  ipcMain.handle('state:get', () => getSnapshotState());

  ipcMain.handle('acp:refreshAll', async () => await refreshAll());

  ipcMain.handle('acp:probeAccount', async (_evt, accountId: string) => {
    return await probeSingleAccount(accountId);
  });

  ipcMain.handle('account:save', async (_evt, input: AccountSaveInput) => {
    const isEditingExisting = Boolean(input.id && sessionStatuses[input.id]);
    const saved = store.upsertAccount(input, getResolvedLanguage());
    const settings = store.getSettings();
    const built =
      saved.isolationMode === 'isolated'
        ? await ensureIsolatedProfileReady(saved, {
            profilesRootDir: settings.profilesRootDir,
            shareConversationsAndProjects: settings.shareConversationsAndProjects,
            shareGlobalCustomizations: settings.shareGlobalCustomizations,
            symlinkShellConfig: settings.symlinkShellConfig,
            onAudit: recordAudit,
          })
        : buildProfileEnv(saved, { profilesRootDir: settings.profilesRootDir });

    if (!sessionStatuses[saved.id]) {
      sessionStatuses[saved.id] = {
        accountId: saved.id,
        authenticated: false,
        supportsLogout: true,
        checkedAt: new Date().toISOString(),
        profileHome: built.profileHome,
        envPreview: built.envPreview,
      };
    } else {
      sessionStatuses[saved.id] = {
        ...sessionStatuses[saved.id],
        profileHome: built.profileHome,
        envPreview: built.envPreview,
      };
    }

    if (!isEditingExisting) {
      const agyPath = resolveAgyBinary(settings.agyPathOverride);
      if (agyPath) {
        await probeAccountInternal(saved, agyPath, settings);
      }
    } else if (saved.id === store.getActiveCliAccountId()) {
      try {
        syncActiveAgyCliPointerIfNeeded(resolveAgyBinary(settings.agyPathOverride));
      } catch {
        // Non-fatal
      }
    }
    broadcastState();
    return {
      ...getSnapshotState(),
      savedAccountId: saved.id,
    };
  });

  ipcMain.handle(
    'account:quickAdd',
    async (_evt, options?: { restartAfterLogin?: boolean; authMode?: AuthMode }) => {
      void startQuickAddAccount(options);
    },
  );

  ipcMain.handle('account:delete', async (_evt, id: string, removeProfileDir?: boolean) => {
    const target = store.getAccount(id);
    const settings = store.getSettings();
    const wasActiveCli = store.getActiveCliAccountId() === id;
    store.deleteAccount(id);
    delete sessionStatuses[id];
    delete agyCliState.statuses[id];
    if (wasActiveCli) {
      clearActiveAgyCliPointer(settings.profilesRootDir, recordAudit);
      agyCliState = {
        ...agyCliState,
        activeAccountId: null,
      };
    }
    if (target && removeProfileDir && target.isolationMode === 'isolated') {
      await stageAndRemoveIsolatedProfileDirAsync(target, settings.profilesRootDir, {
        onAudit: recordAudit,
      });
    }
    broadcastState();
    return getSnapshotState();
  });

  ipcMain.handle('acp:loginStart', async (_evt, input: LoginStartInput) => {
    void startLoginFlow(input);
  });

  ipcMain.handle('app:switchAndRestart', async (_evt, input: SwitchStartInput) => {
    void startSwitchAndRestart(input);
  });

  ipcMain.handle('app:restartActive', async () => {
    void restartActiveApp();
  });

  ipcMain.handle('app:syncActiveToRunning', () => {
    const runningId = appStatus?.runningAccountId;
    if (runningId && store.getAccount(runningId)) {
      store.setActiveAccount(runningId);
      broadcastState();
    }
    return getSnapshotState();
  });

  ipcMain.handle('app:runPostRestartHooks', async () => {
    const settings = store.getSettings();
    const activeAccount = settings ? store.getAccount(store.getActiveAccountId() ?? '') : undefined;
    const profileHome = activeAccount
      ? getProfileHomeDir(activeAccount, settings.profilesRootDir)
      : undefined;

    let preservedArgs: string[] = [];
    try {
      const runningProcs = await findAppProcessPids(settings.antigravityAppPath);
      preservedArgs = extractPreservedLaunchArgs(runningProcs);
    } catch {
      preservedArgs = [];
    }
    const launchArgs = mergeLaunchArgs(parseLaunchArgs(settings.extraLaunchArgs), preservedArgs);
    const result = await runPostRestartCommands(getEffectivePostRestartCommands(settings), {
      waitForPort: extractRemoteDebuggingPort(launchArgs),
      hasCdpFlag: hasRemoteDebuggingPortFlag(launchArgs),
      profileHome,
      onAudit: recordAudit,
    });
    broadcastState();
    return {
      snapshot: getSnapshotState(),
      result,
    };
  });

  ipcMain.handle('app:checkForUpdates', async (_evt, options?: { autoInstall?: boolean }) => {
    return await checkAndAutoUpdate(options);
  });

  ipcMain.handle('app:dismissUpdateNotice', () => {
    if (!isUpdateBusy()) {
      updateState = {
        phase: 'idle',
        currentVersion: app.getVersion(),
        releaseUrl: RELEASES_PAGE_URL,
        message: '',
      };
      broadcastState();
    }
    return getSnapshotState();
  });

  ipcMain.handle('acp:submitCode', async (_evt, code: string) => {
    if (!activeTerminalSession) {
      throw new Error(getMessages(getResolvedLanguage()).main.noTerminalSession);
    }
    activeTerminalSession.submitCode(code);
  });

  ipcMain.handle('workflow:cancel', async () => {
    activeWorkflowAbort?.abort();
    activeTerminalSession?.cancel();
    if (
      workflowState.phase === 'done' ||
      workflowState.phase === 'error' ||
      workflowState.phase === 'cancelled'
    ) {
      workflowState = { kind: 'idle', phase: 'idle', message: '' };
      broadcastState();
    }
  });

  ipcMain.handle('acp:logoutAccount', async (_evt, accountId: string) => {
    return await logoutAccount(accountId);
  });

  ipcMain.handle('settings:update', async (_evt, partial: Partial<AppSettings>) => {
    const updated = store.updateSettings(partial);
    applyThemeSetting(updated.theme);
    if (
      partial.shareConversationsAndProjects !== undefined ||
      partial.shareGlobalCustomizations !== undefined ||
      partial.symlinkShellConfig !== undefined
    ) {
      const isolatedAccounts = store
        .listAccounts()
        .filter((acc) => acc.isolationMode === 'isolated');
      await runWithConcurrency(isolatedAccounts, 3, async (acc) => {
        await ensureIsolatedProfileReady(acc, {
          profilesRootDir: updated.profilesRootDir,
          shareConversationsAndProjects: updated.shareConversationsAndProjects,
          shareGlobalCustomizations: updated.shareGlobalCustomizations,
          symlinkShellConfig: updated.symlinkShellConfig,
          isProfileInUse: isAccountCurrentlyRunning(acc, updated.profilesRootDir),
          onAudit: recordAudit,
        });
      });
    }
    if (partial.gflowPathOverride !== undefined) {
      await refreshGflowState({ keepFeedback: true });
    }
    if (partial.agyPathOverride !== undefined || partial.profilesRootDir !== undefined) {
      await refreshAgyCliState({ keepFeedback: true, syncPointer: true });
    }
    if (partial.colabPathOverride !== undefined) {
      await refreshColabState({ keepFeedback: true });
    }
    broadcastState();
    return getSnapshotState();
  });

  ipcMain.handle('colab:refresh', async () => {
    await refreshColabState({ keepFeedback: false, probeSystemWhoami: true });
    return getSnapshotState();
  });

  ipcMain.handle('colab:adoptSystem', async (_evt, profileName?: string) => {
    return await adoptSystemColabInternal(profileName);
  });

  ipcMain.handle('colab:use', async (_evt, profileName: string) => {
    return await switchColabProfileInternal(profileName);
  });

  ipcMain.handle('colab:query', async (_evt, profileName: string) => {
    return await queryColabProfileInternal(profileName);
  });

  ipcMain.handle('colab:queryAll', async () => {
    return await queryAllColabProfilesInternal();
  });

  ipcMain.handle('colab:loginStart', async (_evt, input: ColabLoginInput) => {
    void startColabLoginInternal(input);
  });

  ipcMain.handle('colab:submitCode', (_evt, code: string) => {
    const m = getMessages(getResolvedLanguage()).main;
    if (!activeColabLoginSession) {
      throw new Error(m.colabNoLoginSession);
    }
    activeColabLoginSession.submitCode(code);
  });

  ipcMain.handle('colab:cancelOp', () => {
    activeColabLoginSession?.cancel();
  });

  ipcMain.handle(
    'colab:stopSession',
    async (_evt, profileName: string, endpointOrName: string) => {
      return await stopColabSessionInternal(profileName, endpointOrName);
    },
  );

  ipcMain.handle('colab:delete', async (_evt, profileName: string) => {
    return await deleteColabProfileInternal(profileName);
  });

  ipcMain.handle('colab:openProfileFolder', async (_evt, profileName: string) => {
    const profileDir = getColabProfileDir(profileName, os.homedir());
    fs.mkdirSync(profileDir, { recursive: true });
    await shell.openPath(profileDir);
  });

  ipcMain.handle('colab:clearFeedback', () => {
    if (!colabState.busy) {
      colabState = {
        ...colabState,
        message: undefined,
        error: undefined,
        output: undefined,
        loginUrl: undefined,
      };
      broadcastState();
    }
    return getSnapshotState();
  });

  ipcMain.handle('gflow:refresh', async () => {
    await refreshGflowState({ keepFeedback: false });
    return getSnapshotState();
  });

  ipcMain.handle('gflow:use', async (_evt, profileName: string) => {
    return await switchGflowProfileInternal(profileName);
  });

  ipcMain.handle('gflow:status', async (_evt, profileName: string) => {
    return await verifyGflowProfileInternal(profileName);
  });

  ipcMain.handle(
    'gflow:credits',
    async (_evt, options?: { profile?: string; all?: boolean }) => {
      return await checkGflowCreditsInternal(options);
    },
  );

  ipcMain.handle(
    'gflow:renew',
    async (_evt, options?: { profile?: string; all?: boolean }) => {
      return await renewGflowInternal(options);
    },
  );

  ipcMain.handle('gflow:loginStart', async (_evt, input: GflowLoginInput) => {
    void startGflowLoginInternal(input);
  });

  ipcMain.handle('gflow:cancelOp', () => {
    activeGflowLoginSession?.cancel();
  });

  ipcMain.handle('gflow:logout', async (_evt, profileName: string) => {
    return await logoutGflowProfileInternal(profileName);
  });

  ipcMain.handle('gflow:openProfileFolder', async (_evt, profileName: string) => {
    const profile = gflowState.profiles.find((p) => p.name === profileName);
    if (profile?.profileDir && fs.existsSync(profile.profileDir)) {
      await shell.openPath(profile.profileDir);
    }
  });

  ipcMain.handle('gflow:clearFeedback', () => {
    if (!gflowState.busy) {
      gflowState = {
        ...gflowState,
        message: undefined,
        error: undefined,
        output: undefined,
      };
      broadcastState();
    }
    return getSnapshotState();
  });

  ipcMain.handle('agyCli:refresh', async () => {
    await refreshAgyCliState({ keepFeedback: false, syncPointer: true });
    return getSnapshotState();
  });

  ipcMain.handle('agyCli:use', async (_evt, accountId: string) => {
    return await switchAgyCliAccountInternal(accountId);
  });

  ipcMain.handle(
    'agyCli:status',
    async (_evt, options?: { accountId?: string; all?: boolean }) => {
      return await checkAgyCliStatusInternal(options);
    },
  );

  ipcMain.handle(
    'agyCli:usage',
    async (_evt, options?: { accountId?: string; all?: boolean }) => {
      return await checkAgyCliUsageInternal(options);
    },
  );

  ipcMain.handle('agyCli:installHook', async () => {
    return await installAgyCliHookInternal();
  });

  ipcMain.handle('agyCli:uninstallHook', async () => {
    return await uninstallAgyCliHookInternal();
  });

  ipcMain.handle('agyCli:clearFeedback', () => {
    if (!agyCliState.busy) {
      agyCliState = {
        ...agyCliState,
        message: undefined,
        error: undefined,
        output: undefined,
        shellHook: {
          ...agyCliState.shellHook,
          needsReloadHint: false,
        },
      };
      broadcastState();
    }
    return getSnapshotState();
  });

  ipcMain.handle('agyCli:getLaunchCommand', (_evt, accountId: string) => {
    return getAgyCliLaunchCommandInternal(accountId);
  });

  ipcMain.handle('shell:openProfileFolder', async (_evt, accountId?: string) => {
    const settings = store.getSettings();
    let targetDir = settings.profilesRootDir;
    if (accountId) {
      const account = store.getAccount(accountId);
      if (account) {
        targetDir = getProfileHomeDir(account, settings.profilesRootDir);
      }
    }
    fs.mkdirSync(targetDir, { recursive: true });
    await shell.openPath(targetDir);
  });

  ipcMain.handle('audit:clear', () => {
    auditLog = [];
    broadcastState();
    return getSnapshotState();
  });

  ipcMain.handle('shell:openExternal', async (_evt, rawUrl: string) => {
    const m = getMessages(getResolvedLanguage()).main;
    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      throw new Error(m.invalidUrl);
    }
    if (parsed.protocol !== 'https:') {
      throw new Error(m.httpsOnlyError);
    }
    await shell.openExternal(parsed.toString());
  });

  ipcMain.handle('clipboard:writeText', (_evt, text: string) => {
    clipboard.writeText(text);
  });
}

function startAppLifecycleMonitor(): void {
  let polling = false;
  let lastObservedRunning: boolean | null = null;
  const handledMismatchRootPids = new Set<number>();

  const scheduleNext = () => {
    const isWindowVisible = Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible());
    const delayMs = isWindowVisible ? 3000 : 6000;
    setTimeout(() => {
      void tick();
    }, delayMs);
  };

  const tick = async () => {
    if (polling) {
      scheduleNext();
      return;
    }
    polling = true;
    try {
      const settings = store.getSettings();
      const next = enrichAppStatusWithAccount(
        await getAntigravityAppStatus(settings.antigravityAppPath),
      );

      const prev = appStatus;
      const changed =
        !prev ||
        prev.running !== next.running ||
        prev.runningAccountId !== next.runningAccountId ||
        prev.runningProfileHome !== next.runningProfileHome ||
        (prev.rootPids ?? []).join(',') !== (next.rootPids ?? []).join(',') ||
        prev.pids.length !== next.pids.length;

      if (!next.running) {
        handledMismatchRootPids.clear();
        if (prev?.running && prev.runningProfileHome && !isWorkflowRunning()) {
          try {
            await syncProfileConfigToHost(prev.runningProfileHome, {
              shareConversationsAndProjects: settings.shareConversationsAndProjects,
              shareGlobalCustomizations: settings.shareGlobalCustomizations,
              authoritative: true,
              onAudit: recordAudit,
            });
          } catch {
            // Error already captured in audit log
          }
        }
      }

      if (changed) {
        appStatus = next;
        broadcastState();
      }

      if (
        lastObservedRunning !== null &&
        next.running &&
        settings.autoRestoreActiveAccount &&
        !isWorkflowRunning() &&
        !isRefreshing
      ) {
        const activeAccount = store.getAccount(store.getActiveAccountId() ?? '');
        if (
          activeAccount?.isolationMode === 'isolated' &&
          sessionStatuses[activeAccount.id]?.authenticated === true &&
          next.runningProfileHome
        ) {
          const expectedHome = getProfileHomeDir(activeAccount, settings.profilesRootDir);
          if (next.runningProfileHome !== expectedHome) {
            const rootPids = next.rootPids ?? [];
            const freshRootPids = rootPids.filter((pid) => !handledMismatchRootPids.has(pid));
            if (freshRootPids.length > 0) {
              for (const pid of rootPids) {
                handledMismatchRootPids.add(pid);
              }
              recordAudit({
                id: crypto.randomUUID(),
                timestamp: new Date().toISOString(),
                source: 'APP_LIFECYCLE',
                operation: 'auto-restore active slot',
                status: 'ok',
                detail: `detected=${next.runningProfileHome} -> restoring ${activeAccount.nickname}`,
              });
              void startSwitchAndRestart(
                { accountId: activeAccount.id },
                { preserveTargetConfig: true },
              );
            }
          }
        }
      }

      lastObservedRunning = next.running;
    } catch {
      // ignore transient monitor polling errors
    } finally {
      polling = false;
      scheduleNext();
    }
  };

  scheduleNext();
}

app.whenReady().then(() => {
  updateState = {
    phase: 'idle',
    currentVersion: app.getVersion(),
    releaseUrl: RELEASES_PAGE_URL,
    message: '',
  };
  const userDataDir = app.getPath('userData');
  const storePath = path.join(userDataDir, 'profiles.json');
  if (process.env.ACP_MANAGER_SMOKE_TEST !== '1' && !fs.existsSync(storePath)) {
    const legacyStorePath = path.join(
      app.getPath('appData'),
      'antigravity-account-manager',
      'profiles.json',
    );
    if (legacyStorePath !== storePath && fs.existsSync(legacyStorePath)) {
      fs.mkdirSync(userDataDir, { recursive: true });
      fs.copyFileSync(legacyStorePath, storePath);
    }
  }
  store = new ProfileStore(storePath);
  applyThemeSetting(store.getSettings().theme);

  {
    const bootSettings = store.getSettings();
    const bootAgyPath = resolveAgyBinary(bootSettings.agyPathOverride);
    const bootHook = getAgyCliShellHookStatus({ profilesRootDir: bootSettings.profilesRootDir });
    const bootActiveCliId = store.getActiveCliAccountId();
    const validBootActiveCliId =
      bootActiveCliId && store.getAccount(bootActiveCliId) ? bootActiveCliId : null;
    if (bootActiveCliId && !validBootActiveCliId) {
      store.setActiveCliAccount(null);
      clearActiveAgyCliPointer(bootSettings.profilesRootDir, recordAudit);
    }
    agyCliState = {
      ...agyCliState,
      installed: Boolean(bootAgyPath),
      binaryPath: bootAgyPath,
      activeAccountId: validBootActiveCliId,
      shellHook: bootHook,
    };
    if (validBootActiveCliId) {
      try {
        syncActiveAgyCliPointerIfNeeded(bootAgyPath);
      } catch {
        // Non-fatal boot pointer sync
      }
    }
  }

  registerIpcHandlers();

  if (process.platform === 'darwin' && process.env.ACP_MANAGER_SMOKE_TEST !== '1') {
    const dockIconPath = resolveAppIconPath();
    if (dockIconPath) {
      try {
        app.dock?.setIcon(nativeImage.createFromPath(dockIconPath));
      } catch {
        // ignore dock icon update errors
      }
    }
  }

  if (process.env.ACP_MANAGER_SMOKE_TEST !== '1') {
    tray = new Tray(createTrayTemplateIcon());
    tray.setToolTip('Antigravity Account Manager');
    updateTray();
  }

  createMainWindow();

  if (process.env.ACP_MANAGER_SMOKE_TEST !== '1') {
    void refreshAll();
    startAppLifecycleMonitor();
    setTimeout(() => {
      void cleanupStaleProfileTrash(store.getSettings().profilesRootDir, recordAudit);
    }, 3000);
  }

  app.on('activate', () => {
    showMainWindow();
  });
});

app.on('window-all-closed', () => {
  // Keep macOS Menu Bar Tray active when window closes
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
