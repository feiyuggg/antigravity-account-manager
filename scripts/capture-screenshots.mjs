import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { app, BrowserWindow, ipcMain, nativeTheme } from 'electron';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const OUT_DIR = process.env.SCREENSHOT_OUT_DIR
  ? path.resolve(process.env.SCREENSHOT_OUT_DIR)
  : path.join(ROOT_DIR, 'docs', 'screenshots');

function buildDemoSnapshot(overrides = {}) {
  const accounts = [
    {
      id: 'slot-system-1',
      nickname: 'personal@example.com',
      emailHint: 'personal@example.com',
      note: '主账号（保留系统默认 HOME）',
      color: '#3b82f6',
      isolationMode: 'system',
      preferredAuthMode: 'terminal-login',
      createdAt: '2026-11-26T08:30:00.000Z',
      lastVerifiedAt: '2026-11-27T04:05:10.000Z',
      lastSwitchedAt: '2026-11-26T16:12:00.000Z',
    },
    {
      id: '8f4a92c1-3b7e-4d12-9a50-6c18e2f09b34',
      nickname: 'studio-dev@workspace.io',
      emailHint: 'studio-dev@workspace.io',
      note: '日常开发独立环境（已缓存 ACP 会话）',
      color: '#10b981',
      isolationMode: 'isolated',
      preferredAuthMode: 'terminal-login',
      createdAt: '2026-11-26T09:15:00.000Z',
      lastVerifiedAt: '2026-11-27T04:08:22.000Z',
      lastSwitchedAt: '2026-11-27T04:08:30.000Z',
    },
    {
      id: 'c31e4d07-91a2-4c88-b201-7f4e9012ad88',
      nickname: 'research-lab@example.org',
      emailHint: 'research-lab@example.org',
      note: '实验项目备用号',
      color: '#8b5cf6',
      isolationMode: 'isolated',
      preferredAuthMode: 'terminal-login',
      createdAt: '2026-11-27T01:20:00.000Z',
      lastVerifiedAt: '2026-11-27T03:42:18.000Z',
    },
  ];

  const settings = {
    agyPathOverride: '',
    gflowPathOverride: '',
    colabPathOverride: '',
    antigravityAppPath: '/Applications/Antigravity.app',
    profilesRootDir: '/Users/developer/.antigravity-accounts/profiles',
    defaultAuthMode: 'terminal-login',
    extraLaunchArgs: '--remote-debugging-port=58321',
    postRestartCommand: '',
    postRestartCommands: [
      {
        id: 'hook-prism',
        name: 'Obsidian Prism',
        command: 'cd ~/plugins/obsidian-prism && npm run inject',
        enabled: true,
      },
      {
        id: 'hook-context-viewer',
        name: 'Context Viewer',
        command: 'node ~/plugins/antigravity-context-viewer/cli.js live --no-launch',
        enabled: true,
      },
    ],
    shareConversationsAndProjects: true,
    shareGlobalCustomizations: true,
    symlinkShellConfig: true,
    autoRestoreActiveAccount: true,
    syncGflowOnAccountSwitch: true,
    syncCliOnAccountSwitch: true,
    syncColabOnAccountSwitch: false,
    showTrayAccount: false,
    theme: 'dark',
    language: 'zh-CN',
  };

  const profileHome2 = '/Users/developer/.antigravity-accounts/profiles/8f4a92c1-3b7e-4d12-9a50-6c18e2f09b34';
  const profileHome3 = '/Users/developer/.antigravity-accounts/profiles/c31e4d07-91a2-4c88-b201-7f4e9012ad88';

  const sessionStatuses = {
    'slot-system-1': {
      accountId: 'slot-system-1',
      authenticated: true,
      detectedEmail: 'personal@example.com',
      supportsLogout: true,
      checkedAt: '2026-11-27T04:05:10.000Z',
      profileHome: '/Users/developer',
      envPreview: {
        HOME: '/Users/developer',
        CFFIXED_USER_HOME: '/Users/developer',
        AGY_PROFILE_ID: 'slot-system-1',
        AGY_PROFILE_MODE: 'system',
      },
    },
    '8f4a92c1-3b7e-4d12-9a50-6c18e2f09b34': {
      accountId: '8f4a92c1-3b7e-4d12-9a50-6c18e2f09b34',
      authenticated: true,
      detectedEmail: 'studio-dev@workspace.io',
      supportsLogout: true,
      checkedAt: '2026-11-27T04:08:22.000Z',
      profileHome: profileHome2,
      envPreview: {
        HOME: profileHome2,
        CFFIXED_USER_HOME: profileHome2,
        XDG_CONFIG_HOME: `${profileHome2}/.config`,
        AGY_PROFILE_ID: '8f4a92c1-3b7e-4d12-9a50-6c18e2f09b34',
        AGY_PROFILE_MODE: 'isolated',
      },
    },
    'c31e4d07-91a2-4c88-b201-7f4e9012ad88': {
      accountId: 'c31e4d07-91a2-4c88-b201-7f4e9012ad88',
      authenticated: true,
      detectedEmail: 'research-lab@example.org',
      supportsLogout: true,
      checkedAt: '2026-11-27T03:42:18.000Z',
      profileHome: profileHome3,
      envPreview: {
        HOME: profileHome3,
        CFFIXED_USER_HOME: profileHome3,
        XDG_CONFIG_HOME: `${profileHome3}/.config`,
        AGY_PROFILE_ID: 'c31e4d07-91a2-4c88-b201-7f4e9012ad88',
        AGY_PROFILE_MODE: 'isolated',
      },
    },
  };

  const auditLog = [
    {
      id: 'audit-10',
      timestamp: '2026-11-27T04:08:38.210Z',
      source: 'AGY_CLI',
      operation: 'agy usage --json (studio-dev@workspace.io)',
      status: 'ok',
      durationMs: 640,
      detail: 'Gemini 2.5 Pro: 68% remaining · Weekly Pool: 44% remaining',
    },
    {
      id: 'audit-9',
      timestamp: '2026-11-27T04:08:37.120Z',
      source: 'AGY_CLI',
      operation: 'switch active CLI slot (studio-dev@workspace.io)',
      status: 'ok',
      durationMs: 42,
      detail: 'Updated active-cli-env.sh -> isolated profile (shell hook active)',
    },
    {
      id: 'audit-8',
      timestamp: '2026-11-27T04:08:36.420Z',
      source: 'APP_LIFECYCLE',
      operation: 'post-restart hook: Context Viewer',
      status: 'ok',
      durationMs: 412,
      detail: 'node ~/plugins/antigravity-context-viewer/cli.js live --no-launch | 已通过 CDP 热注入当前运行的 1/1 个 Antigravity 窗口',
    },
    {
      id: 'audit-7',
      timestamp: '2026-11-27T04:08:35.110Z',
      source: 'APP_LIFECYCLE',
      operation: 'post-restart hook: Obsidian Prism',
      status: 'ok',
      durationMs: 385,
      detail: 'cd ~/plugins/obsidian-prism && npm run inject | 调试端口 58321，发现 1 个窗口 (obsidian-prism · 状态: ok)',
    },
    {
      id: 'audit-6',
      timestamp: '2026-11-27T04:08:33.240Z',
      source: 'APP_LIFECYCLE',
      operation: 'sync DevToolsActivePort',
      status: 'ok',
      durationMs: 820,
      detail: 'port=58321 -> /Users/developer/Library/Application Support/Antigravity/DevToolsActivePort',
    },
    {
      id: 'audit-5',
      timestamp: '2026-11-27T04:08:31.500Z',
      source: 'APP_LIFECYCLE',
      operation: 'launch Antigravity.app',
      status: 'ok',
      durationMs: 295,
      detail: `HOME=${profileHome2}, CFFIXED_USER_HOME=${profileHome2} | args=--remote-debugging-port=58321`,
    },
    {
      id: 'audit-4',
      timestamp: '2026-11-27T04:08:29.880Z',
      source: 'APP_LIFECYCLE',
      operation: 'quit Antigravity.app',
      status: 'ok',
      durationMs: 1120,
      detail: 'Exited cleanly',
    },
    {
      id: 'audit-3',
      timestamp: '2026-11-27T04:08:22.410Z',
      source: 'ACP_RPC',
      operation: 'session/new (probe auth)',
      status: 'ok',
      durationMs: 188,
      detail: 'authenticated=true | email=studio-dev@workspace.io',
    },
    {
      id: 'audit-2',
      timestamp: '2026-11-27T04:08:22.120Z',
      source: 'ACP_RPC',
      operation: 'initialize',
      status: 'ok',
      durationMs: 96,
      detail: 'agy acp protocolVersion=1 (methods: oauth-personal, oauth-business, terminal-login)',
    },
    {
      id: 'audit-1',
      timestamp: '2026-11-27T04:08:21.540Z',
      source: 'ENV_ISOLATION',
      operation: 'prepare isolated env (studio-dev@workspace.io)',
      status: 'ok',
      durationMs: 164,
      detail: profileHome2,
    },
  ];

  return {
    accounts,
    activeAccountId: '8f4a92c1-3b7e-4d12-9a50-6c18e2f09b34',
    settings,
    runtimeInfo: {
      agyPath: '/Users/developer/.local/bin/agy',
      agyVersion: 'agy 1.18.4',
      acpServerVersion: '1.0.0',
      realHome: '/Users/developer',
      profilesRootDir: settings.profilesRootDir,
      checkedAt: '2026-11-27T04:08:22.000Z',
    },
    appStatus: {
      appPath: '/Applications/Antigravity.app',
      exists: true,
      running: true,
      pids: [41280, 41295, 41302],
      checkedAt: '2026-11-27T04:08:33.500Z',
    },
    sessionStatuses,
    auditLog,
    workflowState: {
      kind: 'idle',
      phase: 'idle',
      message: '',
    },
    updateState: {
      phase: 'idle',
      currentVersion: '1.5.0',
      releaseUrl: 'https://github.com/feiyuggg/antigravity-account-manager/releases',
      message: '',
    },
    agyCliState: {
      installed: true,
      binaryPath: '/Users/developer/.local/bin/agy',
      version: '1.18.4',
      activeAccountId: '8f4a92c1-3b7e-4d12-9a50-6c18e2f09b34',
      shellHook: {
        installed: true,
        shell: 'zsh',
        rcFilePath: '/Users/developer/.zshrc',
        rcFilesUpdated: ['/Users/developer/.zshrc'],
        hookScriptPath: '/Users/developer/.antigravity-accounts/profiles/cli/shell-hook.sh',
        envFilePath: '/Users/developer/.antigravity-accounts/profiles/cli/active-cli-env.sh',
        needsReloadHint: false,
      },
      statuses: {
        'slot-system-1': {
          accountId: 'slot-system-1',
          authenticated: true,
          email: 'personal@example.com',
          authMethod: 'Google OAuth',
          statusMessage: 'Signed in as personal@example.com (Google OAuth).',
          checkedAt: '2026-11-27T04:06:10.000Z',
          usageGroups: [
            {
              name: 'Gemini Models',
              description: 'Official agy usage --json quota buckets',
              buckets: [
                {
                  id: 'gemini-5h',
                  name: 'Gemini 2.5 Pro',
                  window: '5h',
                  remainingFraction: 0.92,
                  resetTime: '3h 40m',
                },
                {
                  id: 'gemini-weekly',
                  name: 'Weekly Pool',
                  window: '7d',
                  remainingFraction: 0.81,
                  resetTime: '4d 12h',
                },
              ],
            },
          ],
          usageSummaryText: 'Gemini 2.5 Pro: 92% · Weekly Pool: 81%',
          usageCheckedAt: '2026-11-27T04:06:14.000Z',
        },
        '8f4a92c1-3b7e-4d12-9a50-6c18e2f09b34': {
          accountId: '8f4a92c1-3b7e-4d12-9a50-6c18e2f09b34',
          authenticated: true,
          email: 'studio-dev@workspace.io',
          authMethod: 'Google OAuth',
          statusMessage: 'Signed in as studio-dev@workspace.io (Google OAuth).',
          checkedAt: '2026-11-27T04:08:37.000Z',
          usageGroups: [
            {
              name: 'Gemini Models',
              description: 'Official agy usage --json quota buckets',
              buckets: [
                {
                  id: 'gemini-5h',
                  name: 'Gemini 2.5 Pro',
                  window: '5h',
                  remainingFraction: 0.68,
                  resetTime: '2h 15m',
                },
                {
                  id: 'gemini-weekly',
                  name: 'Weekly Pool',
                  window: '7d',
                  remainingFraction: 0.44,
                  resetTime: '3d 6h',
                },
              ],
            },
          ],
          usageSummaryText: 'Gemini 2.5 Pro: 68% · Weekly Pool: 44%',
          usageCheckedAt: '2026-11-27T04:08:38.000Z',
        },
        'c31e4d07-91a2-4c88-b201-7f4e9012ad88': {
          accountId: 'c31e4d07-91a2-4c88-b201-7f4e9012ad88',
          authenticated: true,
          email: 'research-lab@example.org',
          authMethod: 'Google Workspace',
          statusMessage: 'Signed in as research-lab@example.org (Google Workspace).',
          checkedAt: '2026-11-27T03:45:00.000Z',
          usageSummaryText: 'Google Workspace Team quota active (organization-managed).',
          usageCheckedAt: '2026-11-27T03:45:04.000Z',
        },
      },
      busy: false,
      activeOp: 'idle',
      checkedAt: '2026-11-27T04:08:38.000Z',
    },
    gflowState: {
      installed: true,
      binaryPath: '/Users/developer/.local/bin/gflow',
      version: '0.115.0',
      profiles: [
        {
          name: 'work',
          googleAccount: 'work-dev@gmail.com',
          isDefault: true,
          cookiesPresent: true,
          lastUsedAt: '2026-11-27T04:05:00.000Z',
          profileDir: '/Users/developer/Library/Application Support/gflow-cli/profile_work',
        },
        {
          name: 'personal',
          googleAccount: 'personal-lab@gmail.com',
          isDefault: false,
          cookiesPresent: true,
          lastUsedAt: '2026-11-26T18:22:00.000Z',
          profileDir: '/Users/developer/Library/Application Support/gflow-cli/profile_personal',
        },
      ],
      defaultProfile: 'work',
      verifications: {
        work: {
          verified: true,
          account: 'work-dev@gmail.com',
          checkedAt: '2026-11-27T04:05:10.000Z',
          credits: 420,
          creditsCheckedAt: '2026-11-27T04:05:12.000Z',
        },
        personal: {
          verified: true,
          account: 'personal-lab@gmail.com',
          checkedAt: '2026-11-27T04:05:10.000Z',
          credits: 85,
          creditsCheckedAt: '2026-11-27T04:05:12.000Z',
        },
      },
      busy: false,
      activeOp: 'idle',
      checkedAt: '2026-11-27T04:08:33.500Z',
    },
    colabState: {
      installed: true,
      binaryPath: '/Users/developer/.local/bin/colab',
      pythonPath: '/Users/developer/.local/share/uv/tools/google-colab-cli/bin/python3',
      version: '0.8.1',
      profiles: [
        {
          name: 'gpu-pro',
          email: 'ml-lab@gmail.com',
          note: 'Pro+ 主力算力号',
          color: '#f59e0b',
          createdAt: '2026-11-25T08:00:00.000Z',
          lastQueriedAt: '2026-11-27T04:07:10.000Z',
          profileDir: '/Users/developer/.config/colab-cli/profiles/gpu-pro',
        },
        {
          name: 'sandbox',
          email: 'sandbox-dev@gmail.com',
          note: '轻量实验备用号',
          color: '#3b82f6',
          createdAt: '2026-11-26T10:00:00.000Z',
          lastQueriedAt: '2026-11-27T04:07:12.000Z',
          profileDir: '/Users/developer/.config/colab-cli/profiles/sandbox',
        },
      ],
      activeProfile: 'gpu-pro',
      systemHasCredential: true,
      systemEmail: 'ml-lab@gmail.com',
      credentialFlags: {
        'gpu-pro': true,
        sandbox: true,
      },
      queries: {
        'gpu-pro': {
          authenticated: true,
          hasCredential: true,
          email: 'ml-lab@gmail.com',
          authProvider: 'oauth2',
          expiresIn: '54m',
          balance: 128.5,
          usageRateHourly: 2.15,
          activeAssignments: 1,
          sessions: [
            {
              name: 'render-job-1',
              endpoint: 'm-s-demo-l4',
              hardware: 'L4',
              shape: 'Standard',
              variant: 'GPU',
            },
          ],
          checkedAt: '2026-11-27T04:07:10.000Z',
        },
        sandbox: {
          authenticated: true,
          hasCredential: true,
          email: 'sandbox-dev@gmail.com',
          authProvider: 'oauth2',
          expiresIn: '48m',
          balance: 24.0,
          usageRateHourly: 0,
          activeAssignments: 0,
          sessions: [],
          checkedAt: '2026-11-27T04:07:12.000Z',
        },
      },
      busy: false,
      activeOp: 'idle',
      checkedAt: '2026-11-27T04:07:12.000Z',
    },
    isRefreshing: false,
    resolvedLanguage: 'zh-CN',
    systemLocale: 'zh-CN',
    ...overrides,
  };
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function captureFrame(win, filename) {
  await win.webContents.executeJavaScript(
    'new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 240))))',
  );
  await sleep(160);
  const image = await win.webContents.capturePage();
  const pngBuffer = image.toPNG();
  const outPath = path.join(OUT_DIR, filename);
  fs.writeFileSync(outPath, pngBuffer);
  const size = fs.statSync(outPath).size;
  console.log(`Captured ${filename}: ${size} bytes`);
  if (size < 20480) {
    throw new Error(`Screenshot ${filename} looks blank or too small (${size} bytes)`);
  }
}

app.whenReady().then(async () => {
  app.dock?.hide();
  nativeTheme.themeSource = 'dark';
  fs.mkdirSync(OUT_DIR, { recursive: true });

  let currentState = buildDemoSnapshot();

  ipcMain.handle('state:get', () => currentState);
  ipcMain.handle('acp:refreshAll', () => currentState);
  ipcMain.handle('acp:probeAccount', () => currentState);
  ipcMain.handle('account:save', () => currentState);
  ipcMain.handle('account:quickAdd', () => undefined);
  ipcMain.handle('account:delete', () => currentState);
  ipcMain.handle('acp:loginStart', () => undefined);
  ipcMain.handle('app:switchAndRestart', () => undefined);
  ipcMain.handle('app:restartActive', () => undefined);
  ipcMain.handle('app:syncActiveToRunning', () => currentState);
  ipcMain.handle('app:runPostRestartHooks', () => ({
    snapshot: currentState,
    result: { total: 2, succeeded: 2, failed: [] },
  }));
  ipcMain.handle('app:checkForUpdates', () => currentState);
  ipcMain.handle('app:dismissUpdateNotice', () => currentState);
  ipcMain.handle('acp:submitCode', () => undefined);
  ipcMain.handle('workflow:cancel', () => undefined);
  ipcMain.handle('acp:logoutAccount', () => currentState);
  ipcMain.handle('settings:update', () => currentState);
  ipcMain.handle('shell:openProfileFolder', () => undefined);
  ipcMain.handle('audit:clear', () => currentState);
  ipcMain.handle('shell:openExternal', () => undefined);
  ipcMain.handle('clipboard:writeText', () => undefined);
  ipcMain.handle('gflow:refresh', () => currentState);
  ipcMain.handle('gflow:use', () => currentState);
  ipcMain.handle('gflow:status', () => currentState);
  ipcMain.handle('gflow:credits', () => currentState);
  ipcMain.handle('gflow:renew', () => currentState);
  ipcMain.handle('gflow:loginStart', () => undefined);
  ipcMain.handle('gflow:cancelOp', () => undefined);
  ipcMain.handle('gflow:logout', () => currentState);
  ipcMain.handle('gflow:openProfileFolder', () => undefined);
  ipcMain.handle('gflow:clearFeedback', () => currentState);
  ipcMain.handle('agyCli:refresh', () => currentState);
  ipcMain.handle('agyCli:use', () => currentState);
  ipcMain.handle('agyCli:status', () => currentState);
  ipcMain.handle('agyCli:usage', () => currentState);
  ipcMain.handle('agyCli:installHook', () => currentState);
  ipcMain.handle('agyCli:uninstallHook', () => currentState);
  ipcMain.handle('agyCli:clearFeedback', () => currentState);
  ipcMain.handle(
    'agyCli:getLaunchCommand',
    () => `HOME='${profileHome2}' CFFIXED_USER_HOME='${profileHome2}' '/Users/developer/.local/bin/agy'`,
  );
  ipcMain.handle('colab:refresh', () => currentState);
  ipcMain.handle('colab:adoptSystem', () => currentState);
  ipcMain.handle('colab:use', () => currentState);
  ipcMain.handle('colab:query', () => currentState);
  ipcMain.handle('colab:queryAll', () => currentState);
  ipcMain.handle('colab:loginStart', () => undefined);
  ipcMain.handle('colab:submitCode', () => undefined);
  ipcMain.handle('colab:cancelOp', () => undefined);
  ipcMain.handle('colab:stopSession', () => currentState);
  ipcMain.handle('colab:delete', () => currentState);
  ipcMain.handle('colab:openProfileFolder', () => undefined);
  ipcMain.handle('colab:clearFeedback', () => currentState);

  const win = new BrowserWindow({
    width: 1160,
    height: 780,
    show: false,
    paintWhenInitiallyHidden: true,
    backgroundColor: '#0b0f19',
    title: 'Antigravity Account Manager',
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 16, y: 19 },
    webPreferences: {
      offscreen: true,
      preload: path.join(ROOT_DIR, 'dist-electron', 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  const finishedLoad = new Promise((resolve) => {
    win.webContents.once('did-finish-load', resolve);
  });
  await win.loadFile(path.join(ROOT_DIR, 'dist', 'index.html'));
  await finishedLoad;
  await sleep(300);

  // 1. Dashboard with env drawer expanded on second card
  await win.webContents.executeJavaScript(`(() => {
    const btns = Array.from(document.querySelectorAll('button')).filter(b => b.textContent?.includes('隔离环境变量'));
    if (btns[1]) btns[1].click();
    else if (btns[0]) btns[0].click();
  })()`);
  await captureFrame(win, 'dashboard.png');

  // 2. Quick-add ACP browser login completion modal
  currentState = buildDemoSnapshot({
    workflowState: {
      kind: 'quick_add',
      phase: 'done',
      targetAccountId: '8f4a92c1-3b7e-4d12-9a50-6c18e2f09b34',
      authMode: 'terminal-login',
      restartAfterLogin: false,
      autoCreatedAccount: true,
      detectedUrl: 'https://accounts.google.com/o/oauth2/v2/auth?client_id=agy-acp-demo',
      message: '已自动识别邮箱 studio-dev@workspace.io 并保存至独立隔离环境',
    },
  });
  win.webContents.send('state:updated', currentState);
  await captureFrame(win, 'quick-add-auth.png');

  // Close modal & switch to agy CLI tab
  currentState = buildDemoSnapshot();
  win.webContents.send('state:updated', currentState);
  await win.webContents.executeJavaScript(`(() => {
    const tabs = document.querySelectorAll('[role="tablist"] button');
    if (tabs[1]) tabs[1].click();
  })()`);
  await captureFrame(win, 'agy-cli.png');

  // 3. Switch to gflow tab
  await win.webContents.executeJavaScript(`(() => {
    const tabs = document.querySelectorAll('[role="tablist"] button');
    if (tabs[2]) tabs[2].click();
  })()`);
  await captureFrame(win, 'gflow.png');

  // 4. Switch to Colab tab
  await win.webContents.executeJavaScript(`(() => {
    const tabs = document.querySelectorAll('[role="tablist"] button');
    if (tabs[3]) tabs[3].click();
  })()`);
  await captureFrame(win, 'colab.png');

  // 5. Switch to Settings tab
  await win.webContents.executeJavaScript(`(() => {
    const tabs = document.querySelectorAll('[role="tablist"] button');
    if (tabs[4]) tabs[4].click();
  })()`);
  await captureFrame(win, 'settings.png');

  // 6. Switch to Audit Log tab
  await win.webContents.executeJavaScript(`(() => {
    const tabs = document.querySelectorAll('[role="tablist"] button');
    if (tabs[5]) tabs[5].click();
  })()`);
  await captureFrame(win, 'audit-log.png');

  win.destroy();
  app.exit(0);
});
