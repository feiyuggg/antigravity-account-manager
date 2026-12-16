import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  AGY_CLI_HOOK_END,
  AGY_CLI_HOOK_START,
  buildAgyCliLaunchCommand,
  checkAgyCliLoginStatus,
  checkAgyCliUsage,
  clearActiveAgyCliPointer,
  getAgyCliPaths,
  getAgyCliShellHookStatus,
  installAgyCliShellHook,
  parseAgyLoginStatusOutput,
  parseAgyUsageJson,
  posixSingleQuote,
  powershellSingleQuote,
  readActiveAgyCliPointer,
  sanitizeAgyCliSettingsObject,
  syncAgyCliSettings,
  uninstallAgyCliShellHook,
  writeActiveAgyCliPointer,
} from '../electron/agyCli';
import { buildProfileEnv } from '../electron/envIsolation';
import type { AuditEntry } from '../shared/types';

function createMockAgyCli(tmpDir: string): string {
  const scriptPath = path.join(tmpDir, 'mock-agy.cjs');
  const scriptBody = [
    `#!${process.execPath}`,
    `const args = process.argv.slice(2);`,
    `if (args[0] === '--version') { console.log('1.5.32'); process.exit(0); }`,
    `if (args[0] === 'dump-env' || args[0] === 'update' || args[0] === '-m') {`,
    `  console.log(JSON.stringify({`,
    `    argv: args,`,
    `    HOME: process.env.HOME ?? null,`,
    `    CFFIXED_USER_HOME: process.env.CFFIXED_USER_HOME ?? null,`,
    `    XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME ?? null,`,
    `    AGY_PROFILE_ID: process.env.AGY_PROFILE_ID ?? null,`,
    `    AGY_PROFILE_MODE: process.env.AGY_PROFILE_MODE ?? null,`,
    `  }));`,
    `  process.exit(0);`,
    `}`,
    `if (args[0] === 'login' && args[1] === '--status') {`,
    `  const id = process.env.AGY_PROFILE_ID || '';`,
    `  if (id === 'slot-authed') {`,
    `    console.log('Signed in as alice@example.com (Google OAuth).');`,
    `    process.exit(0);`,
    `  }`,
    `  if (id === 'slot-workspace') {`,
    `    console.log('Signed in as team@corp.example.com (Google Workspace).');`,
    `    process.exit(0);`,
    `  }`,
    `  if (id === 'slot-error') {`,
    `    console.error('Keychain database could not be opened');`,
    `    process.exit(2);`,
    `  }`,
    `  console.log('Not signed in.');`,
    `  process.exit(1);`,
    `}`,
    `if (args[0] === 'usage' && args[1] === '--json') {`,
    `  const id = process.env.AGY_PROFILE_ID || '';`,
    `  if (id === 'slot-authed') {`,
    `    console.log(JSON.stringify({`,
    `      conversation_id: '',`,
    `      status: 'SUCCESS',`,
    `      response: 'Gemini Models\\tWeekly Limit Remaining\\t90%\\t2026-12-22T13:24:18Z',`,
    `      command: {`,
    `        name: 'usage',`,
    `        data: {`,
    `          groups: [`,
    `            {`,
    `              name: 'Gemini Models',`,
    `              description: 'Gemini 4 Neon, Carbon, Hydrogen',`,
    `              buckets: [`,
    `                {`,
    `                  id: 'gemini-weekly',`,
    `                  name: 'Weekly Limit Remaining',`,
    `                  window: 'weekly',`,
    `                  remaining_fraction: 0.904,`,
    `                  reset_time: '2026-12-22T13:24:18Z',`,
    `                  description: 'Refreshes in 5 days',`,
    `                },`,
    `                {`,
    `                  id: 'gemini-5h',`,
    `                  name: 'Five Hour Limit Remaining',`,
    `                  window: '5h',`,
    `                  remaining_fraction: 0.68,`,
    `                  reset_time: '2026-12-16T21:08:33Z',`,
    `                },`,
    `              ],`,
    `            },`,
    `          ],`,
    `        },`,
    `      },`,
    `    }));`,
    `    process.exit(0);`,
    `  }`,
    `  if (id === 'slot-workspace') {`,
    `    console.log(JSON.stringify({`,
    `      status: 'SUCCESS',`,
    `      response: 'Usage limits are managed by your Google Workspace Team plan.',`,
    `      command: { name: 'usage', data: { groups: [] } },`,
    `    }));`,
    `    process.exit(0);`,
    `  }`,
    `  if (id === 'slot-usage-fail-stdout') {`,
    `    console.log('Error: quota backend temporarily unavailable');`,
    `    process.exit(1);`,
    `  }`,
    `  console.error('Not signed in');`,
    `  process.exit(1);`,
    `}`,
    `console.error('Unknown args: ' + args.join(' '));`,
    `process.exit(2);`,
  ].join('\n');

  fs.writeFileSync(scriptPath, scriptBody, 'utf8');
  if (process.platform !== 'win32') {
    fs.chmodSync(scriptPath, 0o755);
    return scriptPath;
  }
  const cmdPath = path.join(tmpDir, 'mock-agy.cmd');
  fs.writeFileSync(cmdPath, `@echo off\r\n"${process.execPath}" "${scriptPath}" %*\r\n`, 'utf8');
  return cmdPath;
}

describe('agy CLI one-click switcher core', () => {
  it('writes, reads, escapes, and clears atomic active CLI pointer files across platforms', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-cli-ptr-o'connor-"));
    const realHome = path.join(tmpDir, 'real home');
    const profilesRoot = path.join(tmpDir, 'profiles root');
    fs.mkdirSync(realHome, { recursive: true });
    fs.mkdirSync(profilesRoot, { recursive: true });
    const audits: AuditEntry[] = [];

    try {
      const account = {
        id: 'acc-work',
        nickname: `Work 'Main' $USER`,
        emailHint: 'work@example.com',
        isolationMode: 'isolated' as const,
      };
      const builtLinux = buildProfileEnv(account, {
        profilesRootDir: profilesRoot,
        realHome,
        platform: 'linux',
      });

      const meta = writeActiveAgyCliPointer({
        profilesRootDir: profilesRoot,
        account,
        builtEnv: builtLinux,
        agyBinaryPath: '/usr/local/bin/agy',
        realHome,
        platform: 'linux',
        onAudit: (entry) => audits.push(entry),
      });

      expect(meta.version).toBe(1);
      expect(meta.accountId).toBe('acc-work');
      expect(meta.isolationMode).toBe('isolated');
      expect(audits.some((a) => a.source === 'AGY_CLI' && a.status === 'ok')).toBe(true);

      const loaded = readActiveAgyCliPointer(profilesRoot);
      expect(loaded).toEqual(meta);

      const paths = getAgyCliPaths(profilesRoot, 'linux');
      const shContent = fs.readFileSync(paths.envShPath, 'utf8');
      expect(shContent).toContain(`export AAM_CLI_ACCOUNT_LABEL=${posixSingleQuote(account.nickname)}`);
      expect(shContent).toContain(`export AAM_CLI_PROFILE_HOME=${posixSingleQuote(builtLinux.profileHome)}`);
      expect(shContent).toContain(`export AAM_CLI_XDG_CONFIG_HOME=${posixSingleQuote(builtLinux.envPreview.XDG_CONFIG_HOME)}`);
      expect(shContent).toContain(`export AAM_CLI_XDG_DATA_HOME=${posixSingleQuote(builtLinux.envPreview.XDG_DATA_HOME)}`);
      expect(shContent).toContain(`export AAM_CLI_XDG_CACHE_HOME=${posixSingleQuote(builtLinux.envPreview.XDG_CACHE_HOME)}`);

      const ps1Content = fs.readFileSync(paths.envPs1Path, 'utf8');
      expect(ps1Content).toContain(`$AAM_CLI_ACCOUNT_LABEL = ${powershellSingleQuote(account.nickname)}`);
      expect(ps1Content).toContain(`$AAM_CLI_ISOLATION_MODE = 'isolated'`);

      const cmdContent = fs.readFileSync(paths.envCmdPath, 'utf8');
      expect(cmdContent).toContain('set "AAM_CLI_ACCOUNT_ID=acc-work"');
      expect(cmdContent).toContain('set "AAM_CLI_ISOLATION_MODE=isolated"');

      clearActiveAgyCliPointer(profilesRoot, (entry) => audits.push(entry));
      expect(readActiveAgyCliPointer(profilesRoot)).toBeNull();
      expect(fs.existsSync(paths.envShPath)).toBe(false);
      expect(fs.existsSync(paths.envPs1Path)).toBe(false);
      expect(fs.existsSync(paths.envCmdPath)).toBe(false);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('installs and uninstalls POSIX shell hook idempotently with absolute path and preserves user RC + symlinks', () => {
    const tmpDir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'agy-cli-hook-posix-')));
    const realHome = path.join(tmpDir, 'home');
    const dotfilesDir = path.join(tmpDir, 'dotfiles');
    const profilesRoot = path.join(tmpDir, 'profiles');
    fs.mkdirSync(realHome, { recursive: true });
    fs.mkdirSync(dotfilesDir, { recursive: true });
    fs.mkdirSync(profilesRoot, { recursive: true });

    try {
      const targetZshrc = path.join(dotfilesDir, 'zshrc');
      const userZshrcOriginal = '# user config\nexport EDITOR=vim\nalias ll="ls -la"\n';
      fs.writeFileSync(targetZshrc, userZshrcOriginal, 'utf8');
      const homeZshrc = path.join(realHome, '.zshrc');
      fs.symlinkSync(targetZshrc, homeZshrc);

      const homeBashrc = path.join(realHome, '.bashrc');
      const userBashrcOriginal = '# bash config\nexport PATH="$HOME/bin:$PATH"\n';
      fs.writeFileSync(homeBashrc, userBashrcOriginal, 'utf8');

      const before = getAgyCliShellHookStatus({
        profilesRootDir: profilesRoot,
        realHome,
        platform: 'darwin',
        shellEnv: '/bin/zsh',
      });
      expect(before.installed).toBe(false);
      expect(before.shell).toBe('zsh');

      const installed = installAgyCliShellHook({
        profilesRootDir: profilesRoot,
        realHome,
        platform: 'darwin',
        shellEnv: '/bin/zsh',
      });
      expect(installed.installed).toBe(true);
      expect(installed.needsReloadHint).toBe(true);
      expect(installed.rcFilesUpdated).toEqual([homeZshrc, homeBashrc]);
      expect(fs.existsSync(installed.hookScriptPath)).toBe(true);
      expect(fs.lstatSync(homeZshrc).isSymbolicLink()).toBe(true);

      const zshContentOnce = fs.readFileSync(targetZshrc, 'utf8');
      expect(zshContentOnce).toContain(AGY_CLI_HOOK_START);
      expect(zshContentOnce).toContain(AGY_CLI_HOOK_END);
      expect(zshContentOnce).toContain(installed.hookScriptPath);
      // Must NEVER reference $HOME inside the fenced block because .zshrc is symlinked into isolated slots
      const fencedSlice = zshContentOnce.slice(
        zshContentOnce.indexOf(AGY_CLI_HOOK_START),
        zshContentOnce.indexOf(AGY_CLI_HOOK_END),
      );
      expect(fencedSlice).not.toContain('$HOME');

      // Re-installing must be idempotent (no duplicate fenced blocks)
      installAgyCliShellHook({
        profilesRootDir: profilesRoot,
        realHome,
        platform: 'darwin',
        shellEnv: '/bin/zsh',
      });
      const zshContentTwice = fs.readFileSync(targetZshrc, 'utf8');
      expect(zshContentTwice).toBe(zshContentOnce);
      expect(zshContentTwice.split(AGY_CLI_HOOK_START)).toHaveLength(2);

      const statusAfter = getAgyCliShellHookStatus({
        profilesRootDir: profilesRoot,
        realHome,
        platform: 'darwin',
        shellEnv: '/bin/zsh',
      });
      expect(statusAfter.installed).toBe(true);
      expect(statusAfter.rcFilesUpdated).toEqual([homeZshrc, homeBashrc]);

      // Uninstall cleanly removes ONLY the fenced block and hook script
      const uninstalled = uninstallAgyCliShellHook({
        profilesRootDir: profilesRoot,
        realHome,
        platform: 'darwin',
        shellEnv: '/bin/zsh',
      });
      expect(uninstalled.installed).toBe(false);
      expect(fs.existsSync(installed.hookScriptPath)).toBe(false);
      expect(fs.lstatSync(homeZshrc).isSymbolicLink()).toBe(true);
      expect(fs.readFileSync(targetZshrc, 'utf8')).toBe(userZshrcOriginal);
      expect(fs.readFileSync(homeBashrc, 'utf8')).toBe(userBashrcOriginal);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('installs and uninstalls Windows PowerShell hook cleanly across PowerShell profiles', () => {
    const tmpDir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'agy-cli-hook-win-')));
    const realHome = path.join(tmpDir, 'win-home');
    const profilesRoot = path.join(tmpDir, 'profiles');
    const pwsh7Dir = path.join(realHome, 'Documents', 'PowerShell');
    const winPsDir = path.join(realHome, 'Documents', 'WindowsPowerShell');
    fs.mkdirSync(pwsh7Dir, { recursive: true });
    fs.mkdirSync(winPsDir, { recursive: true });
    fs.mkdirSync(profilesRoot, { recursive: true });

    try {
      const pwsh7Profile = path.join(pwsh7Dir, 'Microsoft.PowerShell_profile.ps1');
      const winPsProfile = path.join(winPsDir, 'Microsoft.PowerShell_profile.ps1');
      fs.writeFileSync(pwsh7Profile, 'Set-Alias ll Get-ChildItem\r\n', 'utf8');

      const installed = installAgyCliShellHook({
        profilesRootDir: profilesRoot,
        realHome,
        platform: 'win32',
      });
      expect(installed.installed).toBe(true);
      expect(installed.shell).toBe('powershell');
      expect(installed.rcFilesUpdated).toEqual([pwsh7Profile, winPsProfile]);

      const hookPs1 = fs.readFileSync(installed.hookScriptPath, 'utf8');
      expect(hookPs1).toContain('function agy');
      expect(hookPs1).toContain('AAM_BYPASS_CLI_SWITCH');
      expect(hookPs1).toContain('try {');
      expect(hookPs1).toContain('} finally {');

      const status = getAgyCliShellHookStatus({
        profilesRootDir: profilesRoot,
        realHome,
        platform: 'win32',
      });
      expect(status.installed).toBe(true);
      expect(status.rcFilesUpdated).toEqual([pwsh7Profile, winPsProfile]);

      const uninstalled = uninstallAgyCliShellHook({
        profilesRootDir: profilesRoot,
        realHome,
        platform: 'win32',
      });
      expect(uninstalled.installed).toBe(false);
      expect(fs.readFileSync(pwsh7Profile, 'utf8')).toBe('Set-Alias ll Get-ChildItem\r\n');
      expect(fs.readFileSync(winPsProfile, 'utf8')).toBe('');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  if (process.platform !== 'win32') {
    it('executes real zsh/bash shell hook with instant switching, aliases, update, system override, and bypass', () => {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-cli-shell-exec-'));
      const realHome = path.join(tmpDir, 'real-home');
      const profilesRoot = path.join(tmpDir, 'profiles');
      const binDir = path.join(tmpDir, 'bin');
      fs.mkdirSync(realHome, { recursive: true });
      fs.mkdirSync(profilesRoot, { recursive: true });
      fs.mkdirSync(binDir, { recursive: true });

      try {
        const mockAgyPath = createMockAgyCli(tmpDir);
        const pathAgy = path.join(binDir, 'agy');
        fs.symlinkSync(mockAgyPath, pathAgy);

        const hookStatus = installAgyCliShellHook({
          profilesRootDir: profilesRoot,
          realHome,
          platform: process.platform,
          shellEnv: '/bin/zsh',
        });

        const slotA = { id: 'slot-a', nickname: 'Slot A', isolationMode: 'isolated' as const };
        const slotB = { id: 'slot-b', nickname: 'Slot B', isolationMode: 'isolated' as const };
        const slotSys = { id: 'slot-sys', nickname: 'System', isolationMode: 'system' as const };

        const builtA = buildProfileEnv(slotA, { profilesRootDir: profilesRoot, realHome });
        const builtB = buildProfileEnv(slotB, { profilesRootDir: profilesRoot, realHome });
        const builtSys = buildProfileEnv(slotSys, { profilesRootDir: profilesRoot, realHome });

        writeActiveAgyCliPointer({
          profilesRootDir: profilesRoot,
          account: slotA,
          builtEnv: builtA,
          agyBinaryPath: mockAgyPath,
          realHome,
        });

        const shellsToTest = ['/bin/bash', '/bin/zsh'].filter((sh) => fs.existsSync(sh));
        expect(shellsToTest.length).toBeGreaterThan(0);

        for (const shellBin of shellsToTest) {
          // 1) Isolated slot invocation + caller HOME untouched + alias + `agy update` + bypass
          const cmd = [
            shellBin.endsWith('bash') ? 'shopt -s expand_aliases' : '',
            `. ${posixSingleQuote(hookStatus.hookScriptPath)}`,
            `alias neon='agy -m neon'`,
            'OUT_ISO="$(agy dump-env --one)"',
            'AFTER_HOME="$HOME"',
            'OUT_ALIAS="$(neon)"',
            'OUT_UPDATE="$(agy update)"',
            'OUT_BYPASS="$(AAM_BYPASS_CLI_SWITCH=1 agy dump-env --bypass)"',
            'printf "%s\\n%s\\n%s\\n%s\\n%s\\n" "$OUT_ISO" "$AFTER_HOME" "$OUT_ALIAS" "$OUT_UPDATE" "$OUT_BYPASS"',
          ]
            .filter(Boolean)
            .join('\n');

          const rawOut = execFileSync(shellBin, ['-c', cmd], {
            env: {
              ...process.env,
              HOME: realHome,
              PATH: `${binDir}:${process.env.PATH ?? '/usr/bin:/bin'}`,
            },
            encoding: 'utf8',
          }).trim();

          const lines = rawOut.split('\n');
          expect(lines).toHaveLength(5);

          const isoJson = JSON.parse(lines[0]) as Record<string, unknown>;
          expect(isoJson.HOME).toBe(builtA.profileHome);
          expect(isoJson.AGY_PROFILE_ID).toBe('slot-a');
          expect(isoJson.AGY_PROFILE_MODE).toBe('isolated');
          if (process.platform === 'darwin') {
            expect(isoJson.CFFIXED_USER_HOME).toBe(builtA.profileHome);
          }

          // Caller's interactive $HOME must NEVER be mutated
          expect(lines[1]).toBe(realHome);

          // Alias forwarding works through the agy() function
          const aliasJson = JSON.parse(lines[2]) as Record<string, unknown>;
          expect(aliasJson.argv).toEqual(['-m', 'neon']);
          expect(aliasJson.HOME).toBe(builtA.profileHome);

          // `agy update` forces realHome
          const updateJson = JSON.parse(lines[3]) as Record<string, unknown>;
          expect(updateJson.argv).toEqual(['update']);
          expect(updateJson.HOME).toBe(fs.realpathSync(realHome));
          if (process.platform === 'darwin') {
            expect(updateJson.CFFIXED_USER_HOME).toBe(fs.realpathSync(realHome));
          }

          // AAM_BYPASS_CLI_SWITCH=1 bypasses hook and uses caller's original HOME
          const bypassJson = JSON.parse(lines[4]) as Record<string, unknown>;
          expect(bypassJson.HOME).toBe(realHome);
        }

        // 2) Switch pointer to Slot B and verify instant pickup without re-installing hook
        writeActiveAgyCliPointer({
          profilesRootDir: profilesRoot,
          account: slotB,
          builtEnv: builtB,
          agyBinaryPath: mockAgyPath,
          realHome,
        });
        const outB = execFileSync(
          shellsToTest[0],
          ['-c', `. ${posixSingleQuote(hookStatus.hookScriptPath)} && agy dump-env`],
          {
            env: { ...process.env, HOME: realHome, PATH: `${binDir}:${process.env.PATH ?? ''}` },
            encoding: 'utf8',
          },
        ).trim();
        expect((JSON.parse(outB) as Record<string, unknown>).HOME).toBe(builtB.profileHome);

        // 3) System mode inside an inherited isolated Desktop terminal cleanly switches to realHome & clears stale XDG
        writeActiveAgyCliPointer({
          profilesRootDir: profilesRoot,
          account: slotSys,
          builtEnv: builtSys,
          agyBinaryPath: mockAgyPath,
          realHome,
        });
        const outSysFromIsolatedParent = execFileSync(
          shellsToTest[0],
          ['-c', `. ${posixSingleQuote(hookStatus.hookScriptPath)} && agy dump-env`],
          {
            env: {
              ...process.env,
              HOME: builtA.profileHome,
              CFFIXED_USER_HOME: builtA.profileHome,
              XDG_CONFIG_HOME: path.join(builtA.profileHome, '.config'),
              AGY_PROFILE_MODE: 'isolated',
              PATH: `${binDir}:${process.env.PATH ?? ''}`,
            },
            encoding: 'utf8',
          },
        ).trim();
        const sysJson = JSON.parse(outSysFromIsolatedParent) as Record<string, unknown>;
        expect(sysJson.HOME).toBe(fs.realpathSync(realHome));
        expect(sysJson.AGY_PROFILE_MODE).toBe('system');
        expect(sysJson.XDG_CONFIG_HOME).toBeNull();
        if (process.platform === 'darwin') {
          expect(sysJson.CFFIXED_USER_HOME).toBe(fs.realpathSync(realHome));
        }
      } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    });
  }

  it('parses official agy login --status and agy usage --json outputs including Workspace/PAYG fallback', () => {
    const signedIn = parseAgyLoginStatusOutput(
      '\x1b[32mSigned in as dev@example.com (Google OAuth).\x1b[0m\n',
      0,
    );
    expect(signedIn).toEqual({
      authenticated: true,
      email: 'dev@example.com',
      authMethod: 'Google OAuth',
      statusMessage: 'Signed in as dev@example.com (Google OAuth).',
    });

    const signedOut = parseAgyLoginStatusOutput('Not signed in.\n', 1);
    expect(signedOut.authenticated).toBe(false);
    expect(signedOut.email).toBeUndefined();

    const usageConsumer = parseAgyUsageJson(
      JSON.stringify({
        status: 'SUCCESS',
        response: 'Gemini Models\tWeekly Limit Remaining\t90%\t2026-12-22T13:24:18Z',
        command: {
          name: 'usage',
          data: {
            groups: [
              {
                name: 'Gemini Models',
                description: 'Gemini 4 family',
                buckets: [
                  {
                    id: 'gemini-weekly',
                    name: 'Weekly Limit Remaining',
                    window: 'weekly',
                    remaining_fraction: 0.9049,
                    reset_time: '2026-12-22T13:24:18Z',
                  },
                ],
              },
            ],
          },
        },
      }),
    );
    expect(usageConsumer.groups).toHaveLength(1);
    expect(usageConsumer.groups[0].buckets[0]).toMatchObject({
      id: 'gemini-weekly',
      window: 'weekly',
      remainingFraction: 0.9049,
      resetTime: '2026-12-22T13:24:18Z',
    });
    expect(usageConsumer.summaryText).toContain('90%');

    const usagePayg = parseAgyUsageJson(
      'log preamble\n' +
        JSON.stringify({
          status: 'SUCCESS',
          response: 'Pay-as-you-go billing active via Google Cloud.',
          command: { name: 'usage', data: { groups: [] } },
        }),
    );
    expect(usagePayg.groups).toEqual([]);
    expect(usagePayg.summaryText).toBe('Pay-as-you-go billing active via Google Cloud.');
    expect(usagePayg.structuredJson).toBe(true);
    expect(usagePayg.error).toBeUndefined();

    // Workspace/Team/PAYG payload with empty-bucket groups and no top-level response falls back to data/group descriptions
    const usageEmptyBucketDataDesc = parseAgyUsageJson(
      JSON.stringify({
        status: 'SUCCESS',
        command: {
          name: 'usage',
          data: {
            description: 'Organization-managed quota applies to this workspace.',
            groups: [{ name: 'Workspace Plan', description: 'Team Standard', buckets: [] }],
          },
        },
      }),
    );
    expect(usageEmptyBucketDataDesc.structuredJson).toBe(true);
    expect(usageEmptyBucketDataDesc.summaryText).toBe(
      'Organization-managed quota applies to this workspace.',
    );

    const usageEmptyBucketGroupDesc = parseAgyUsageJson(
      JSON.stringify({
        status: 'SUCCESS',
        command: {
          name: 'usage',
          data: {
            groups: [{ name: 'Workspace Plan', description: 'Team Standard quota', buckets: [] }],
          },
        },
      }),
    );
    expect(usageEmptyBucketGroupDesc.structuredJson).toBe(true);
    expect(usageEmptyBucketGroupDesc.summaryText).toBe('Workspace Plan: Team Standard quota');

    const plainTextOut = parseAgyUsageJson('Error: quota service down');
    expect(plainTextOut.structuredJson).toBe(false);
    expect(plainTextOut.groups).toEqual([]);
  });

  it('invokes mock official agy binary for checkAgyCliLoginStatus and checkAgyCliUsage with isolated env', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-cli-exec-'));
    const profilesRoot = path.join(tmpDir, 'profiles');
    fs.mkdirSync(profilesRoot, { recursive: true });
    const audits: AuditEntry[] = [];

    try {
      const mockAgy = createMockAgyCli(tmpDir);

      const authedEnv = buildProfileEnv(
        { id: 'slot-authed', isolationMode: 'isolated' },
        { profilesRootDir: profilesRoot },
      );
      const authedStatus = await checkAgyCliLoginStatus(
        mockAgy,
        authedEnv,
        'slot-authed',
        (e) => audits.push(e),
      );
      expect(authedStatus.authenticated).toBe(true);
      expect(authedStatus.email).toBe('alice@example.com');
      expect(authedStatus.authMethod).toBe('Google OAuth');
      expect(authedStatus.error).toBeUndefined();

      const authedUsage = await checkAgyCliUsage(
        mockAgy,
        authedEnv,
        'slot-authed',
        (e) => audits.push(e),
      );
      expect(authedUsage.usageError).toBeUndefined();
      expect(authedUsage.usageGroups).toHaveLength(1);
      expect(authedUsage.usageGroups?.[0].buckets).toHaveLength(2);
      expect(authedUsage.usageGroups?.[0].buckets[0].remainingFraction).toBeCloseTo(0.904, 3);
      expect(authedUsage.usageSummaryText).toContain('90%');

      const workspaceEnv = buildProfileEnv(
        { id: 'slot-workspace', isolationMode: 'isolated' },
        { profilesRootDir: profilesRoot },
      );
      const wsUsage = await checkAgyCliUsage(mockAgy, workspaceEnv, 'slot-workspace');
      expect(wsUsage.usageError).toBeUndefined();
      expect(wsUsage.usageGroups).toBeUndefined();
      expect(wsUsage.usageSummaryText).toContain('Google Workspace Team');

      // Non-zero exit with plain-text error on stdout must be treated as an error, never masked as usageSummaryText
      const failStdoutAudits: AuditEntry[] = [];
      const failStdoutEnv = buildProfileEnv(
        { id: 'slot-usage-fail-stdout', isolationMode: 'isolated' },
        { profilesRootDir: profilesRoot },
      );
      const failStdoutUsage = await checkAgyCliUsage(
        mockAgy,
        failStdoutEnv,
        'slot-usage-fail-stdout',
        (e) => failStdoutAudits.push(e),
      );
      expect(failStdoutUsage.usageError).toContain('quota backend temporarily unavailable');
      expect(failStdoutUsage.usageSummaryText).toBeUndefined();
      expect(failStdoutUsage.usageGroups).toBeUndefined();
      expect(failStdoutAudits.some((e) => e.status === 'error')).toBe(true);

      const loggedOutEnv = buildProfileEnv(
        { id: 'slot-logged-out', isolationMode: 'isolated' },
        { profilesRootDir: profilesRoot },
      );
      const loggedOutStatus = await checkAgyCliLoginStatus(mockAgy, loggedOutEnv, 'slot-logged-out');
      expect(loggedOutStatus.authenticated).toBe(false);
      expect(loggedOutStatus.error).toBeUndefined();
      expect(loggedOutStatus.statusMessage).toContain('Not signed in');

      const errEnv = buildProfileEnv(
        { id: 'slot-error', isolationMode: 'isolated' },
        { profilesRootDir: profilesRoot },
      );
      const errStatus = await checkAgyCliLoginStatus(mockAgy, errEnv, 'slot-error');
      expect(errStatus.authenticated).toBe(false);
      expect(errStatus.error).toContain('Keychain database could not be opened');

      expect(audits.every((e) => e.source === 'AGY_CLI')).toBe(true);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('syncs ONLY non-credential settings.json while stripping sensitive keys and never touching forbidden files', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-cli-settings-'));
    const realHome = path.join(tmpDir, 'real-home');
    const prevHome = path.join(tmpDir, 'slot-a');
    const targetHome = path.join(tmpDir, 'slot-b');

    try {
      const prevCliDir = path.join(prevHome, '.gemini', 'antigravity-cli');
      const targetCliDir = path.join(targetHome, '.gemini', 'antigravity-cli');
      fs.mkdirSync(path.join(prevCliDir, 'daemon'), { recursive: true });
      fs.mkdirSync(targetCliDir, { recursive: true });

      // Forbidden files in previous slot must NEVER be copied or touched
      fs.writeFileSync(path.join(prevCliDir, 'installation_id'), 'prev-install-uuid', 'utf8');
      fs.writeFileSync(path.join(prevCliDir, 'jetski_state.pbtxt'), 'secret-state', 'utf8');
      fs.writeFileSync(path.join(prevCliDir, 'daemon', 'socket.lock'), 'pid=999', 'utf8');

      // Existing unique installation_id in target slot must stay untouched
      fs.writeFileSync(path.join(targetCliDir, 'installation_id'), 'target-install-uuid', 'utf8');

      // Previous slot settings with both benign prefs and sensitive keys (nested too)
      fs.writeFileSync(
        path.join(prevCliDir, 'settings.json'),
        JSON.stringify({
          theme: 'dark',
          defaultModel: 'gemini-4-neon',
          accessToken: 'SHOULD_NEVER_COPY',
          api_key: 'SHOULD_NEVER_COPY',
          oauthCredential: { refresh_token: 'NOPE' },
          nested: {
            vimMode: true,
            clientSecret: 'STRIP_ME',
            cookieHeader: 'STRIP_ME',
            passwordHash: 'STRIP_ME',
            keychainPath: 'STRIP_ME',
          },
        }),
        'utf8',
      );

      const sanitizedDirect = sanitizeAgyCliSettingsObject({
        ok: 1,
        authToken: 'x',
        apiKey: 'y',
        my_secret: 'z',
      });
      expect(sanitizedDirect).toEqual({ ok: 1 });

      const result = syncAgyCliSettings({
        previousHome: prevHome,
        targetHome,
        realHome,
      });
      expect(result.synced).toBe(true);
      expect(result.writtenPaths).toHaveLength(2);

      const realSynced = JSON.parse(
        fs.readFileSync(path.join(realHome, '.gemini', 'antigravity-cli', 'settings.json'), 'utf8'),
      );
      const targetSynced = JSON.parse(
        fs.readFileSync(path.join(targetCliDir, 'settings.json'), 'utf8'),
      );

      expect(realSynced).toEqual({
        theme: 'dark',
        defaultModel: 'gemini-4-neon',
        nested: { vimMode: true },
      });
      expect(targetSynced).toEqual(realSynced);

      // Forbidden files were NEVER copied to realHome or overwritten in targetHome
      expect(fs.existsSync(path.join(realHome, '.gemini', 'antigravity-cli', 'installation_id'))).toBe(false);
      expect(fs.existsSync(path.join(realHome, '.gemini', 'antigravity-cli', 'jetski_state.pbtxt'))).toBe(false);
      expect(fs.existsSync(path.join(realHome, '.gemini', 'antigravity-cli', 'daemon'))).toBe(false);
      expect(fs.readFileSync(path.join(targetCliDir, 'installation_id'), 'utf8')).toBe('target-install-uuid');
      expect(fs.existsSync(path.join(targetCliDir, 'jetski_state.pbtxt'))).toBe(false);
      expect(fs.existsSync(path.join(targetCliDir, 'daemon'))).toBe(false);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('builds copyable launch commands for macOS, Linux, and Windows', () => {
    const isoAcc = { id: 'slot-1', isolationMode: 'isolated' as const };
    const sysAcc = { id: 'slot-sys', isolationMode: 'system' as const };

    const macBuilt = buildProfileEnv(isoAcc, {
      profilesRootDir: '/tmp/my profiles',
      realHome: '/Users/alice',
      platform: 'darwin',
    });
    const macCmd = buildAgyCliLaunchCommand(isoAcc, macBuilt, '/Users/alice/.local/bin/agy', 'darwin');
    expect(macCmd).toContain(`HOME='/tmp/my profiles/slot-1'`);
    expect(macCmd).toContain(`CFFIXED_USER_HOME='/tmp/my profiles/slot-1'`);
    expect(macCmd).toContain(`'/Users/alice/.local/bin/agy'`);

    const linuxIsoBuilt = buildProfileEnv(isoAcc, {
      profilesRootDir: '/tmp/profiles',
      realHome: '/home/alice',
      platform: 'linux',
    });
    const linuxIsoCmd = buildAgyCliLaunchCommand(isoAcc, linuxIsoBuilt, '/usr/bin/agy', 'linux');
    expect(linuxIsoCmd).toContain(`HOME='/tmp/profiles/slot-1'`);
    expect(linuxIsoCmd).toContain(`XDG_CONFIG_HOME='/tmp/profiles/slot-1/.config'`);
    expect(linuxIsoCmd).toContain(`XDG_DATA_HOME='/tmp/profiles/slot-1/.local/share'`);
    expect(linuxIsoCmd).toContain(`XDG_CACHE_HOME='/tmp/profiles/slot-1/.cache'`);

    const linuxSysBuilt = buildProfileEnv(sysAcc, {
      profilesRootDir: '/tmp/profiles',
      realHome: '/opt/fakehome/alice',
      platform: 'linux',
    });
    const linuxSysCmd = buildAgyCliLaunchCommand(sysAcc, linuxSysBuilt, null, 'linux');
    expect(linuxSysCmd).toBe(`HOME='${linuxSysBuilt.profileHome}' agy`);

    const winBuilt = buildProfileEnv(isoAcc, {
      profilesRootDir: 'C:\\Users\\Alice\\profiles',
      realHome: 'C:\\Users\\Alice',
      platform: 'win32',
    });
    const winCmd = buildAgyCliLaunchCommand(isoAcc, winBuilt, 'C:\\Users\\Alice\\.local\\bin\\agy.exe', 'win32');
    expect(winCmd).toContain('$env:HOME=');
    expect(winCmd).toContain('$env:USERPROFILE=');
    expect(winCmd).toContain('$env:APPDATA=');
    expect(winCmd).toContain('$env:LOCALAPPDATA=');
    expect(winCmd).toContain("& 'C:\\Users\\Alice\\.local\\bin\\agy.exe'");
  });
});
