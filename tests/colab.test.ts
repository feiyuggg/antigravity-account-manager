import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ColabLoginSession,
  deriveColabProfileNameFromEmail,
  extractColabOAuthUrl,
  findMatchingColabProfileByEmail,
  getColabVersion,
  parseColabSessionsOutput,
  parseColabUsageOutput,
  parseColabVersionOutput,
  parseColabWhoamiOutput,
  queryColabProfile,
  readLocalColabSessionNames,
  resetColabApiCapabilityCache,
  resolveColabPython,
  stopColabProfileSession,
  validateColabProfileName,
} from '../electron/colab';
import type { AuditEntry, ColabProfile } from '../shared/types';

function createMockColabEnv(tmpDir: string): {
  colabPath: string;
  pythonPath: string;
  helperDir: string;
  homeDir: string;
  stateFile: string;
} {
  const helperDir = path.join(tmpDir, 'helper');
  const homeDir = path.join(tmpDir, 'home');
  const stateFile = path.join(tmpDir, 'mock-colab-state.json');
  fs.mkdirSync(helperDir, { recursive: true });
  fs.mkdirSync(homeDir, { recursive: true });

  fs.writeFileSync(
    stateFile,
    JSON.stringify({
      creds: {
        'gpu-pro': {
          email: 'ml-lab@example.com',
          balance: 128.5,
          rate: 2.15,
          sessions: [
            {
              name: '?',
              endpoint: 'm-s-abc123',
              hardware: 'L4',
              shape: 'Standard',
              variant: 'GPU',
            },
          ],
        },
        expired: {
          email: null,
          expired: true,
        },
      },
    }),
    'utf8',
  );

  // Local state files containing endpoint->name AND a dummy token to confirm we never leak tokens
  const colabCfgDir = path.join(homeDir, '.config', 'colab-cli', 'configs');
  fs.mkdirSync(colabCfgDir, { recursive: true });
  fs.writeFileSync(
    path.join(colabCfgDir, 'render-task.json'),
    JSON.stringify({
      'render-job-1': {
        name: 'render-job-1',
        endpoint: 'm-s-abc123',
        token: 'SECRET_SHOULD_NEVER_BE_READ',
      },
    }),
    'utf8',
  );

  const scriptBody = [
    process.platform !== 'win32' ? `#!/usr/bin/env node` : '',
    `const fs = require('node:fs');`,
    `const readline = require('node:readline');`,
    `const args = process.argv.slice(2);`,
    `const stateFile = ${JSON.stringify(stateFile)};`,
    `const readState = () => JSON.parse(fs.readFileSync(stateFile, 'utf8'));`,
    `const writeState = (s) => fs.writeFileSync(stateFile, JSON.stringify(s, null, 2));`,
    `// Handle keyring helper invocation: <helper> --action ...`,
    `if (args[0] && args[0].endsWith('colab_profile_keyring.py')) {`,
    `  const actionIdx = args.indexOf('--action');`,
    `  const action = actionIdx !== -1 ? args[actionIdx + 1] : '';`,
    `  const profIdx = args.indexOf('--profile');`,
    `  const prof = profIdx !== -1 ? args[profIdx + 1] : '';`,
    `  const st = readState();`,
    `  if (action === 'has') {`,
    `    console.log(JSON.stringify({ has: Boolean(st.creds[prof]) }));`,
    `    process.exit(0);`,
    `  }`,
    `  if (action === 'has-many') {`,
    `    const listIdx = args.indexOf('--profiles');`,
    `    const names = (listIdx !== -1 ? args[listIdx + 1] : '').split(',').filter(Boolean);`,
    `    const profiles = {};`,
    `    for (const n of names) profiles[n] = Boolean(st.creds[n]);`,
    `    console.log(JSON.stringify({ system: false, profiles }));`,
    `    process.exit(0);`,
    `  }`,
    `  console.log(JSON.stringify({ ok: true }));`,
    `  process.exit(0);`,
    `}`,
    `// Handle colab CLI invocations`,
    `if (args[0] === 'version') {`,
    `  console.log('Version: 0.8.1');`,
    `  process.exit(0);`,
    `}`,
    `const filtered = [];`,
    `for (let i = 0; i < args.length; i++) {`,
    `  if (args[i] === '--config' || args[i] === '-c') { i++; continue; }`,
    `  if (args[i].startsWith('--auth=')) continue;`,
    `  filtered.push(args[i]);`,
    `}`,
    `const sub = filtered[0];`,
    `const profile = process.env.COLAB_PROFILE_KEYRING_ACCOUNT || 'default';`,
    `const st = readState();`,
    `const cred = st.creds[profile];`,
    `if (sub === 'whoami') {`,
    `  if (!cred || cred.expired) {`,
    `    if (profile === 'hang-login') {`,
    `      console.error('To authorize colab-cli, visit this URL in any browser:');`,
    `      console.error('  https://accounts.google.com/o/oauth2/auth?client_id=mock-hang');`,
    `      setInterval(() => {}, 1000);`,
    `      return;`,
    `    }`,
    `    if (profile === 'new-account') {`,
    `      console.error('To authorize colab-cli, visit this URL in any browser:');`,
    `      console.error('  https://accounts.google.com/o/oauth2/auth?client_id=mock-new');`,
    `      const rl = readline.createInterface({ input: process.stdin, output: process.stderr });`,
    `      rl.question('Enter the authorization code: ', (code) => {`,
    `        rl.close();`,
    `        if (code.trim() === 'AUTH_CODE_OK') {`,
    `          st.creds[profile] = { email: 'new-dev@example.com', balance: 50.0, rate: 0, sessions: [] };`,
    `          writeState(st);`,
    `          console.log('Auth provider: oauth2');`,
    `          console.log('Email:         new-dev@example.com');`,
    `          console.log('Expires in:    59m');`,
    `          process.exit(0);`,
    `        }`,
    `        console.error('Invalid auth code');`,
    `        process.exit(1);`,
    `      });`,
    `      return;`,
    `    }`,
    `    console.error('invalid_grant: token expired');`,
    `    process.exit(1);`,
    `  }`,
    `  console.log('Auth provider: oauth2');`,
    `  console.log('Email:         ' + cred.email);`,
    `  console.log('Expires in:    55m');`,
    `  console.log('Scopes:');`,
    `  console.log('  - https://www.googleapis.com/auth/colaboratory');`,
    `  console.log('  - https://www.googleapis.com/auth/userinfo.email');`,
    `  process.exit(0);`,
    `}`,
    `if (sub === 'usage') {`,
    `  if (!cred) process.exit(1);`,
    `  console.log('Current balance: ' + cred.balance.toFixed(2) + ' compute units');`,
    `  console.log('Usage rate: ' + cred.rate.toFixed(2) + '/hr');`,
    `  console.log('Active assignments: ' + cred.sessions.length);`,
    `  process.exit(0);`,
    `}`,
    `if (sub === 'sessions') {`,
    `  if (!cred) process.exit(1);`,
    `  if (cred.sessions.length === 0) {`,
    `    console.log('[colab] No active sessions found on server.');`,
    `  } else {`,
    `    for (const s of cred.sessions) {`,
    `      console.log('[' + s.name + '] ' + s.endpoint + ' | Hardware: ' + s.hardware + ' | Shape: ' + s.shape + ' | Variant: ' + s.variant);`,
    `    }`,
    `  }`,
    `  process.exit(0);`,
    `}`,
    `if (sub === 'stop') {`,
    `  const sIdx = filtered.indexOf('-s');`,
    `  const target = sIdx !== -1 ? filtered[sIdx + 1] : '';`,
    `  if (!cred) process.exit(1);`,
    `  cred.sessions = cred.sessions.filter((s) => s.endpoint !== target && s.name !== target);`,
    `  cred.rate = 0;`,
    `  writeState(st);`,
    `  console.log('[colab] Session terminated.');`,
    `  process.exit(0);`,
    `}`,
    `console.error('Unhandled mock colab args: ' + args.join(' '));`,
    `process.exit(2);`,
  ]
    .filter(Boolean)
    .join('\n');

  const scriptPath = path.join(tmpDir, 'mock-colab.cjs');
  fs.writeFileSync(scriptPath, scriptBody, 'utf8');
  if (process.platform !== 'win32') {
    fs.chmodSync(scriptPath, 0o755);
    return { colabPath: scriptPath, pythonPath: scriptPath, helperDir, homeDir, stateFile };
  }
  const cmdPath = path.join(tmpDir, 'mock-colab.cmd');
  fs.writeFileSync(cmdPath, `@echo off\r\n"${process.execPath}" "${scriptPath}" %*\r\n`, 'utf8');
  return { colabPath: cmdPath, pythonPath: process.execPath, helperDir, homeDir, stateFile };
}

describe('Colab CLI multi-account integration & parsers', () => {
  it('validates profile names and derives safe defaults from email', () => {
    expect(validateColabProfileName(' gpu-pro_1.0 ')).toBe('gpu-pro_1.0');
    expect(() => validateColabProfileName('')).toThrow();
    expect(() => validateColabProfileName('-bad')).toThrow();
    expect(() => validateColabProfileName('bad space')).toThrow();
    expect(() => validateColabProfileName('bad;echo')).toThrow();

    expect(deriveColabProfileNameFromEmail('dev.lab+gpu@gmail.com')).toBe('dev.lab-gpu');
    expect(deriveColabProfileNameFromEmail(undefined)).toBe('default');
  });

  it('parses colab version, whoami, usage, sessions, OAuth URL, and email matching', () => {
    expect(parseColabVersionOutput('Version: 0.8.1\n')).toBe('0.8.1');

    const okWhoami = parseColabWhoamiOutput(
      [
        'Auth provider: oauth2',
        'Email:         dev@example.com',
        'Expires in:    58m',
        'Scopes:',
        '  - https://www.googleapis.com/auth/colaboratory',
        '  - https://www.googleapis.com/auth/userinfo.email',
      ].join('\n'),
      0,
    );
    expect(okWhoami.authenticated).toBe(true);
    expect(okWhoami.email).toBe('dev@example.com');
    expect(okWhoami.expiresIn).toBe('58m');
    expect(okWhoami.scopes).toHaveLength(2);

    const expiredWhoami = parseColabWhoamiOutput(
      'To authorize colab-cli, visit this URL:\nEnter the authorization code: EOFError',
      1,
    );
    expect(expiredWhoami.authenticated).toBe(false);
    expect(expiredWhoami.needsRelogin).toBe(true);

    const usage = parseColabUsageOutput(
      [
        '[colab] Update available: 0.8.2',
        'Current balance: 128.50 compute units',
        'Usage rate: 2.15/hr',
        'Active assignments: 1',
      ].join('\n'),
    );
    expect(usage).toEqual({ balance: 128.5, usageRateHourly: 2.15, activeAssignments: 1 });

    const sessions = parseColabSessionsOutput(
      [
        '[?] m-s-abc123 | Hardware: L4 | Shape: Standard | Variant: GPU',
        '[train-1] m-s-xyz789 | Hardware: T4 | Shape: High-RAM | Variant: GPU | Status: IDLE',
      ].join('\n'),
      { 'm-s-abc123': 'render-job-1' },
    );
    expect(sessions).toEqual([
      {
        name: 'render-job-1',
        endpoint: 'm-s-abc123',
        hardware: 'L4',
        shape: 'Standard',
        variant: 'GPU',
      },
      {
        name: 'train-1',
        endpoint: 'm-s-xyz789',
        hardware: 'T4',
        shape: 'High-RAM',
        variant: 'GPU',
        status: 'IDLE',
      },
    ]);

    expect(
      extractColabOAuthUrl(
        'Visit:\n  \x1b[36mhttps://accounts.google.com/o/oauth2/auth?client_id=123&scope=abc\x1b[0m\n',
      ),
    ).toBe('https://accounts.google.com/o/oauth2/auth?client_id=123&scope=abc');

    const profiles: ColabProfile[] = [
      { name: 'no-cred', email: 'User@Example.com', createdAt: '2026-12-01T00:00:00Z' },
      { name: 'with-cred', email: 'user@example.com', createdAt: '2026-12-01T00:00:00Z' },
    ];
    expect(
      findMatchingColabProfileByEmail(profiles, { 'no-cred': false, 'with-cred': true }, ' USER@example.com ')
        ?.name,
    ).toBe('with-cred');
  });

  it('reads local endpoint->name mappings without exposing tokens and resets API capability cache safely', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'colab-local-meta-'));
    try {
      const cfgDir = path.join(tmpDir, '.config', 'colab-cli');
      fs.mkdirSync(path.join(cfgDir, 'configs'), { recursive: true });
      fs.writeFileSync(
        path.join(cfgDir, 'sessions.json'),
        JSON.stringify({
          main: { name: 'main', endpoint: 'ep-main', token: 'NEVER_EXPOSE' },
        }),
        'utf8',
      );
      fs.writeFileSync(
        path.join(cfgDir, 'configs', 'job.json'),
        JSON.stringify({
          jobA: { name: 'jobA', endpoint: 'ep-job', token: 'SECRET_2' },
        }),
        'utf8',
      );

      const lookup = readLocalColabSessionNames(tmpDir);
      expect(lookup).toEqual({ 'ep-main': 'main', 'ep-job': 'jobA' });
      expect(JSON.stringify(lookup)).not.toContain('NEVER_EXPOSE');
      expect(JSON.stringify(lookup)).not.toContain('SECRET_2');

      const settingsPath = path.join(cfgDir, 'settings.json');
      fs.writeFileSync(
        settingsPath,
        JSON.stringify({
          enable_update_check: true,
          public_api_supported: true,
          tunnel_api_supported: false,
        }),
        'utf8',
      );
      resetColabApiCapabilityCache(tmpDir);
      const updated = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
      expect(updated.enable_update_check).toBe(true);
      expect(updated.public_api_supported).toBeNull();
      expect(updated.tunnel_api_supported).toBeNull();
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('queries balance/sessions, stops sessions, handles remote OAuth login & cancel, and emits COLAB_CLI audits', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'colab-mock-cli-'));
    try {
      const { colabPath, pythonPath, helperDir, homeDir } = createMockColabEnv(tmpDir);
      const audits: AuditEntry[] = [];
      const onAudit = (entry: AuditEntry) => {
        const idx = audits.findIndex((a) => a.id === entry.id);
        if (idx >= 0) audits[idx] = entry;
        else audits.push(entry);
      };

      expect(await getColabVersion(colabPath)).toBe('0.8.1');
      if (process.platform !== 'win32') {
        expect(resolveColabPython(colabPath)).toBeTruthy();
      }

      const missing = await queryColabProfile({
        colabPath,
        pythonPath,
        helperDir,
        profileName: 'missing-slot',
        homeDir,
        onAudit,
      });
      expect(missing.authenticated).toBe(false);
      expect(missing.hasCredential).toBe(false);

      const queried = await queryColabProfile({
        colabPath,
        pythonPath,
        helperDir,
        profileName: 'gpu-pro',
        homeDir,
        onAudit,
      });
      expect(queried.authenticated).toBe(true);
      expect(queried.email).toBe('ml-lab@example.com');
      expect(queried.balance).toBe(128.5);
      expect(queried.usageRateHourly).toBe(2.15);
      expect(queried.sessions).toHaveLength(1);
      expect(queried.sessions[0].name).toBe('render-job-1');

      await stopColabProfileSession({
        colabPath,
        helperDir,
        profileName: 'gpu-pro',
        endpointOrName: 'm-s-abc123',
        homeDir,
        onAudit,
      });

      const afterStop = await queryColabProfile({
        colabPath,
        pythonPath,
        helperDir,
        profileName: 'gpu-pro',
        homeDir,
        onAudit,
      });
      expect(afterStop.sessions).toHaveLength(0);
      expect(afterStop.usageRateHourly).toBe(0);

      // Interactive copy-paste OAuth2 login
      const loginSession = new ColabLoginSession({
        colabPath,
        helperDir,
        input: { profile: 'new-account' },
        homeDir,
        onAudit,
      });
      let seenUrl = '';
      const loginResult = await loginSession.start({
        onOutput: () => undefined,
        onUrl: (url) => {
          seenUrl = url;
          loginSession.submitCode('AUTH_CODE_OK');
        },
      });
      expect(seenUrl).toContain('https://accounts.google.com/o/oauth2/auth');
      expect(loginResult.email).toBe('new-dev@example.com');

      // Cancel support
      const cancelSession = new ColabLoginSession({
        colabPath,
        helperDir,
        input: { profile: 'hang-login' },
        homeDir,
        onAudit,
      });
      const cancelPromise = cancelSession.start({
        onOutput: () => undefined,
        onUrl: () => {
          cancelSession.cancel();
        },
      });
      await expect(cancelPromise).rejects.toThrow(/Cancelled by user/i);

      expect(
        audits.some((a) => a.source === 'COLAB_CLI' && a.operation === 'colab usage' && a.status === 'ok'),
      ).toBe(true);
      expect(
        audits.some((a) => a.source === 'COLAB_CLI' && a.operation === 'colab stop' && a.status === 'ok'),
      ).toBe(true);
      expect(
        audits.some(
          (a) => a.source === 'COLAB_CLI' && a.operation === 'colab oauth2 login' && a.status === 'ok',
        ),
      ).toBe(true);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }, 15000);
});
