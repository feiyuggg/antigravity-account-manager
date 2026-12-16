import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type {
  AccountProfile,
  AgyCliAccountStatus,
  AgyCliShellHookStatus,
  AgyCliUsageBucket,
  AgyCliUsageGroup,
  AuditEntry,
  IsolationMode,
} from '../shared/types';
import type { BuiltProfileEnv } from './envIsolation';

const execFileAsync = promisify(execFile);

export type AuditSink = (entry: AuditEntry) => void;

export const AGY_CLI_HOOK_START = '# >>> antigravity-account-manager agy-cli >>>';
export const AGY_CLI_HOOK_END = '# <<< antigravity-account-manager agy-cli <<<';

const CLI_POINTER_SUBDIR = 'cli';
const ACTIVE_PROFILE_JSON = 'active-cli-profile.json';
const ACTIVE_ENV_SH = 'active-cli-env.sh';
const ACTIVE_ENV_PS1 = 'active-cli-env.ps1';
const ACTIVE_ENV_CMD = 'active-cli-env.cmd';
const SHELL_HOOK_SH = 'shell-hook.sh';
const SHELL_HOOK_PS1 = 'shell-hook.ps1';

const ANSI_ESCAPE_RE = /\x1B(?:[@-Z\\-_]|\[[0-?]*[ -/]*[@-~])/g;
const CLI_SENSITIVE_KEY_RE =
  /token|secret|credential|auth|cookie|keychain|password|api.?key/i;

export interface ActiveAgyCliPointerMetadata {
  version: 1;
  accountId: string;
  nickname: string;
  email?: string;
  isolationMode: IsolationMode;
  profileHome: string;
  realHome: string;
  agyBinaryPath: string | null;
  env: Record<string, string>;
  updatedAt: string;
}

export interface AgyCliShellHookOptions {
  profilesRootDir: string;
  realHome?: string;
  platform?: NodeJS.Platform;
  shellEnv?: string;
  onAudit?: AuditSink;
}

export function stripAnsi(text: string): string {
  return text.replace(ANSI_ESCAPE_RE, '');
}

function makeAudit(
  operation: string,
  status: AuditEntry['status'],
  detail?: string,
  durationMs?: number,
  id?: string,
): AuditEntry {
  return {
    id: id ?? crypto.randomUUID(),
    timestamp: new Date().toISOString(),
    source: 'AGY_CLI',
    operation,
    status,
    detail,
    durationMs,
  };
}

function canonicalizePath(targetPath: string): string {
  try {
    return fs.realpathSync(targetPath);
  } catch {
    const parent = path.dirname(targetPath);
    if (parent && parent !== targetPath) {
      try {
        return path.join(fs.realpathSync(parent), path.basename(targetPath));
      } catch {
        return targetPath;
      }
    }
    return targetPath;
  }
}

function writeFileAtomic(filePath: string, content: string, mode?: number): void {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(tmpPath, content, {
    encoding: 'utf8',
    ...(mode !== undefined ? { mode } : {}),
  });
  if (mode !== undefined && process.platform !== 'win32') {
    fs.chmodSync(tmpPath, mode);
  }
  fs.renameSync(tmpPath, filePath);
}

/**
 * Resolve an RC file path for safe atomic update without replacing user dotfile symlinks.
 */
function resolveWritableRcTarget(rcPath: string): { targetPath: string; existingMode?: number } {
  try {
    const lstat = fs.lstatSync(rcPath);
    if (lstat.isSymbolicLink()) {
      const resolved = fs.realpathSync(rcPath);
      const stat = fs.statSync(resolved);
      return { targetPath: resolved, existingMode: stat.mode & 0o777 };
    }
    return { targetPath: rcPath, existingMode: lstat.mode & 0o777 };
  } catch {
    return { targetPath: rcPath, existingMode: 0o644 };
  }
}

export function posixSingleQuote(value: string): string {
  const safe = value.replace(/\0/g, '');
  return `'${safe.replace(/'/g, "'\\''")}'`;
}

export function powershellSingleQuote(value: string): string {
  const safe = value.replace(/\0/g, '');
  return `'${safe.replace(/'/g, "''")}'`;
}

export function cmdDoubleQuoteValue(value: string): string {
  return value.replace(/[\r\n\0"]/g, '').replace(/%/g, '%%');
}

export function getAgyCliPointerDir(profilesRootDir: string): string {
  return path.join(canonicalizePath(profilesRootDir), CLI_POINTER_SUBDIR);
}

export function getAgyCliPaths(
  profilesRootDir: string,
  platform: NodeJS.Platform = process.platform,
): {
  pointerDir: string;
  profileJsonPath: string;
  envShPath: string;
  envPs1Path: string;
  envCmdPath: string;
  hookShPath: string;
  hookPs1Path: string;
  envFilePath: string;
  hookScriptPath: string;
} {
  const pointerDir = getAgyCliPointerDir(profilesRootDir);
  const profileJsonPath = path.join(pointerDir, ACTIVE_PROFILE_JSON);
  const envShPath = path.join(pointerDir, ACTIVE_ENV_SH);
  const envPs1Path = path.join(pointerDir, ACTIVE_ENV_PS1);
  const envCmdPath = path.join(pointerDir, ACTIVE_ENV_CMD);
  const hookShPath = path.join(pointerDir, SHELL_HOOK_SH);
  const hookPs1Path = path.join(pointerDir, SHELL_HOOK_PS1);
  return {
    pointerDir,
    profileJsonPath,
    envShPath,
    envPs1Path,
    envCmdPath,
    hookShPath,
    hookPs1Path,
    envFilePath: platform === 'win32' ? envPs1Path : envShPath,
    hookScriptPath: platform === 'win32' ? hookPs1Path : hookShPath,
  };
}

export function createEmptyAgyCliShellHookStatus(
  profilesRootDir?: string,
  platform: NodeJS.Platform = process.platform,
): AgyCliShellHookStatus {
  const paths = profilesRootDir ? getAgyCliPaths(profilesRootDir, platform) : null;
  return {
    installed: false,
    shell: platform === 'win32' ? 'powershell' : platform === 'darwin' ? 'zsh' : 'bash',
    rcFilePath: null,
    rcFilesUpdated: [],
    hookScriptPath: paths?.hookScriptPath ?? '',
    envFilePath: paths?.envFilePath ?? '',
  };
}

/**
 * Atomically write active CLI slot pointer files (`active-cli-profile.json`,
 * `active-cli-env.sh`, `active-cli-env.ps1`, and `active-cli-env.cmd`).
 * Contains ONLY OS-level directory/env pointers — NEVER credentials or tokens.
 */
export function writeActiveAgyCliPointer(options: {
  profilesRootDir: string;
  account: Pick<AccountProfile, 'id' | 'nickname' | 'emailHint' | 'isolationMode'>;
  builtEnv: BuiltProfileEnv;
  agyBinaryPath: string | null;
  realHome?: string;
  email?: string;
  platform?: NodeJS.Platform;
  onAudit?: AuditSink;
}): ActiveAgyCliPointerMetadata {
  const platform = options.platform ?? process.platform;
  const realHome = canonicalizePath(options.realHome ?? os.homedir());
  const paths = getAgyCliPaths(options.profilesRootDir, platform);
  const resolvedEmail = options.email?.trim() || options.account.emailHint?.trim() || undefined;
  const updatedAt = new Date().toISOString();

  const metadata: ActiveAgyCliPointerMetadata = {
    version: 1,
    accountId: options.account.id,
    nickname: options.account.nickname,
    ...(resolvedEmail ? { email: resolvedEmail } : {}),
    isolationMode: options.account.isolationMode,
    profileHome: options.builtEnv.profileHome,
    realHome,
    agyBinaryPath: options.agyBinaryPath,
    env: { ...options.builtEnv.envPreview },
    updatedAt,
  };

  const shLines = [
    '# Auto-generated by Antigravity Account Manager — DO NOT EDIT',
    `export AAM_CLI_ACCOUNT_ID=${posixSingleQuote(metadata.accountId)}`,
    `export AAM_CLI_ACCOUNT_LABEL=${posixSingleQuote(metadata.nickname)}`,
    `export AAM_CLI_ISOLATION_MODE=${posixSingleQuote(metadata.isolationMode)}`,
    `export AAM_CLI_PROFILE_HOME=${posixSingleQuote(metadata.profileHome)}`,
    `export AAM_CLI_REAL_HOME=${posixSingleQuote(metadata.realHome)}`,
    `export AAM_CLI_AGY_BIN=${posixSingleQuote(metadata.agyBinaryPath ?? '')}`,
  ];

  if (platform === 'linux' && metadata.isolationMode === 'isolated') {
    const xdgConfig =
      options.builtEnv.envPreview.XDG_CONFIG_HOME ?? path.join(metadata.profileHome, '.config');
    const xdgData =
      options.builtEnv.envPreview.XDG_DATA_HOME ??
      path.join(metadata.profileHome, '.local', 'share');
    const xdgCache =
      options.builtEnv.envPreview.XDG_CACHE_HOME ?? path.join(metadata.profileHome, '.cache');
    shLines.push(
      `export AAM_CLI_XDG_CONFIG_HOME=${posixSingleQuote(xdgConfig)}`,
      `export AAM_CLI_XDG_DATA_HOME=${posixSingleQuote(xdgData)}`,
      `export AAM_CLI_XDG_CACHE_HOME=${posixSingleQuote(xdgCache)}`,
    );
  } else {
    shLines.push(
      `export AAM_CLI_XDG_CONFIG_HOME=''`,
      `export AAM_CLI_XDG_DATA_HOME=''`,
      `export AAM_CLI_XDG_CACHE_HOME=''`,
    );
  }

  const winJoin = platform === 'win32' ? path.win32.join : path.join;
  const appData =
    options.builtEnv.envPreview.APPDATA ?? winJoin(metadata.profileHome, 'AppData', 'Roaming');
  const localAppData =
    options.builtEnv.envPreview.LOCALAPPDATA ?? winJoin(metadata.profileHome, 'AppData', 'Local');
  const realAppData = winJoin(metadata.realHome, 'AppData', 'Roaming');
  const realLocalAppData = winJoin(metadata.realHome, 'AppData', 'Local');

  const ps1Lines = [
    '# Auto-generated by Antigravity Account Manager — DO NOT EDIT',
    `$AAM_CLI_ACCOUNT_ID = ${powershellSingleQuote(metadata.accountId)}`,
    `$AAM_CLI_ACCOUNT_LABEL = ${powershellSingleQuote(metadata.nickname)}`,
    `$AAM_CLI_ISOLATION_MODE = ${powershellSingleQuote(metadata.isolationMode)}`,
    `$AAM_CLI_PROFILE_HOME = ${powershellSingleQuote(metadata.profileHome)}`,
    `$AAM_CLI_REAL_HOME = ${powershellSingleQuote(metadata.realHome)}`,
    `$AAM_CLI_AGY_BIN = ${powershellSingleQuote(metadata.agyBinaryPath ?? '')}`,
    `$AAM_CLI_APPDATA = ${powershellSingleQuote(appData)}`,
    `$AAM_CLI_LOCALAPPDATA = ${powershellSingleQuote(localAppData)}`,
    `$AAM_CLI_REAL_APPDATA = ${powershellSingleQuote(realAppData)}`,
    `$AAM_CLI_REAL_LOCALAPPDATA = ${powershellSingleQuote(realLocalAppData)}`,
  ];

  const cmdLines = [
    '@echo off',
    'REM Auto-generated by Antigravity Account Manager — DO NOT EDIT',
    `set "AAM_CLI_ACCOUNT_ID=${cmdDoubleQuoteValue(metadata.accountId)}"`,
    `set "AAM_CLI_ACCOUNT_LABEL=${cmdDoubleQuoteValue(metadata.nickname)}"`,
    `set "AAM_CLI_ISOLATION_MODE=${cmdDoubleQuoteValue(metadata.isolationMode)}"`,
    `set "AAM_CLI_PROFILE_HOME=${cmdDoubleQuoteValue(metadata.profileHome)}"`,
    `set "AAM_CLI_REAL_HOME=${cmdDoubleQuoteValue(metadata.realHome)}"`,
    `set "AAM_CLI_AGY_BIN=${cmdDoubleQuoteValue(metadata.agyBinaryPath ?? '')}"`,
    `set "AAM_CLI_APPDATA=${cmdDoubleQuoteValue(appData)}"`,
    `set "AAM_CLI_LOCALAPPDATA=${cmdDoubleQuoteValue(localAppData)}"`,
  ];

  const startedAt = Date.now();
  writeFileAtomic(paths.profileJsonPath, JSON.stringify(metadata, null, 2) + '\n', 0o600);
  writeFileAtomic(paths.envShPath, shLines.join('\n') + '\n', 0o600);
  writeFileAtomic(paths.envPs1Path, ps1Lines.join('\r\n') + '\r\n', 0o600);
  writeFileAtomic(paths.envCmdPath, cmdLines.join('\r\n') + '\r\n', 0o600);

  options.onAudit?.(
    makeAudit(
      'agy cli switch pointer',
      'ok',
      `${metadata.nickname} (${metadata.isolationMode}) -> ${metadata.profileHome}`,
      Date.now() - startedAt,
    ),
  );

  return metadata;
}

export function readActiveAgyCliPointer(
  profilesRootDir: string,
): ActiveAgyCliPointerMetadata | null {
  const { profileJsonPath } = getAgyCliPaths(profilesRootDir);
  try {
    if (!fs.existsSync(profileJsonPath)) return null;
    const raw = fs.readFileSync(profileJsonPath, 'utf8');
    const parsed = JSON.parse(raw) as Partial<ActiveAgyCliPointerMetadata>;
    if (
      parsed.version !== 1 ||
      typeof parsed.accountId !== 'string' ||
      typeof parsed.profileHome !== 'string'
    ) {
      return null;
    }
    return parsed as ActiveAgyCliPointerMetadata;
  } catch {
    return null;
  }
}

export function clearActiveAgyCliPointer(profilesRootDir: string, onAudit?: AuditSink): void {
  const paths = getAgyCliPaths(profilesRootDir);
  const files = [paths.profileJsonPath, paths.envShPath, paths.envPs1Path, paths.envCmdPath];
  let removedAny = false;
  for (const file of files) {
    if (fs.existsSync(file)) {
      fs.rmSync(file, { force: true });
      removedAny = true;
    }
  }
  if (removedAny) {
    onAudit?.(makeAudit('agy cli clear pointer', 'ok', paths.pointerDir));
  }
}

function detectUserShell(
  platform: NodeJS.Platform,
  shellEnv?: string,
): AgyCliShellHookStatus['shell'] {
  if (platform === 'win32') return 'powershell';
  const rawShell = (shellEnv ?? process.env.SHELL ?? '').trim();
  const base = rawShell ? path.basename(rawShell).toLowerCase() : '';
  if (base === 'zsh') return 'zsh';
  if (base === 'bash') return 'bash';
  if (!base) {
    return platform === 'darwin' ? 'zsh' : 'bash';
  }
  return 'unknown';
}

function getShellRcTargets(options: {
  realHome: string;
  platform: NodeJS.Platform;
  shell: AgyCliShellHookStatus['shell'];
}): {
  primaryRc: string;
  installTargets: string[];
  allCandidateRcs: string[];
} {
  if (options.platform === 'win32') {
    const pwsh7 = path.join(
      options.realHome,
      'Documents',
      'PowerShell',
      'Microsoft.PowerShell_profile.ps1',
    );
    const winPs5 = path.join(
      options.realHome,
      'Documents',
      'WindowsPowerShell',
      'Microsoft.PowerShell_profile.ps1',
    );
    const pwsh7DirExists = fs.existsSync(path.dirname(pwsh7)) || fs.existsSync(pwsh7);
    const winPs5DirExists = fs.existsSync(path.dirname(winPs5)) || fs.existsSync(winPs5);
    const installTargets: string[] = [];
    if (pwsh7DirExists) installTargets.push(pwsh7);
    if (winPs5DirExists) installTargets.push(winPs5);
    if (installTargets.length === 0) installTargets.push(pwsh7);
    const primaryRc = pwsh7DirExists ? pwsh7 : winPs5DirExists ? winPs5 : pwsh7;
    return {
      primaryRc,
      installTargets,
      allCandidateRcs: [pwsh7, winPs5],
    };
  }

  const zshrc = path.join(options.realHome, '.zshrc');
  const bashrc = path.join(options.realHome, '.bashrc');
  const primaryRc =
    options.shell === 'bash'
      ? bashrc
      : options.shell === 'zsh' || options.platform === 'darwin'
        ? zshrc
        : bashrc;

  const installTargets: string[] = [];
  if (options.shell === 'zsh' || options.platform === 'darwin' || fs.existsSync(zshrc)) {
    installTargets.push(zshrc);
  }
  if (options.shell === 'bash' || fs.existsSync(bashrc)) {
    installTargets.push(bashrc);
  }
  if (installTargets.length === 0) {
    installTargets.push(primaryRc);
  }

  const allCandidateRcs = primaryRc === bashrc ? [bashrc, zshrc] : [zshrc, bashrc];
  return {
    primaryRc,
    installTargets: Array.from(new Set(installTargets)),
    allCandidateRcs,
  };
}

export function buildPosixShellHookScript(envShPath: string): string {
  const quotedEnvPath = posixSingleQuote(envShPath);
  return [
    '# Auto-generated by Antigravity Account Manager — DO NOT EDIT',
    '# Routes `agy` CLI invocations through the active isolated account slot without mutating your shell $HOME.',
    'agy() {',
    '  if [ "${AAM_BYPASS_CLI_SWITCH:-0}" = "1" ]; then',
    '    command agy "$@"',
    '    return $?',
    '  fi',
    '',
    `  if [ ! -r ${quotedEnvPath} ]; then`,
    '    command agy "$@"',
    '    return $?',
    '  fi',
    '',
    '  (',
    `    . ${quotedEnvPath}`,
    '',
    '    target_bin="${AAM_CLI_AGY_BIN:-}"',
    '    if [ -z "$target_bin" ] || [ ! -x "$target_bin" ]; then',
    '      if [ -n "${AAM_CLI_REAL_HOME:-}" ] && [ -x "${AAM_CLI_REAL_HOME}/.local/bin/agy" ]; then',
    '        target_bin="${AAM_CLI_REAL_HOME}/.local/bin/agy"',
    '      else',
    '        target_bin=""',
    '      fi',
    '    fi',
    '',
    '    os_name="$(uname -s 2>/dev/null || true)"',
    '    if [ "${1:-}" = "update" ] || [ "${AAM_CLI_ISOLATION_MODE:-}" = "system" ]; then',
    '      if [ "${AGY_PROFILE_MODE:-}" = "isolated" ]; then',
    '        unset XDG_CONFIG_HOME XDG_DATA_HOME XDG_CACHE_HOME',
    '      fi',
    '      if [ -n "${AAM_CLI_REAL_HOME:-}" ]; then',
    '        export HOME="$AAM_CLI_REAL_HOME"',
    '        if [ "$os_name" = "Darwin" ]; then',
    '          export CFFIXED_USER_HOME="$AAM_CLI_REAL_HOME"',
    '        fi',
    '      fi',
    '      if [ -n "${AAM_CLI_ACCOUNT_ID:-}" ]; then',
    '        export AGY_PROFILE_ID="$AAM_CLI_ACCOUNT_ID"',
    '      fi',
    '      export AGY_PROFILE_MODE="system"',
    '    elif [ "${AAM_CLI_ISOLATION_MODE:-}" = "isolated" ] && [ -n "${AAM_CLI_PROFILE_HOME:-}" ]; then',
    '      export HOME="$AAM_CLI_PROFILE_HOME"',
    '      if [ "$os_name" = "Darwin" ]; then',
    '        export CFFIXED_USER_HOME="$AAM_CLI_PROFILE_HOME"',
    '        if [ "${AGY_PROFILE_MODE:-}" = "isolated" ]; then',
    '          unset XDG_CONFIG_HOME XDG_DATA_HOME XDG_CACHE_HOME',
    '        fi',
    '      else',
    '        if [ -n "${AAM_CLI_XDG_CONFIG_HOME:-}" ]; then',
    '          export XDG_CONFIG_HOME="$AAM_CLI_XDG_CONFIG_HOME"',
    '        fi',
    '        if [ -n "${AAM_CLI_XDG_DATA_HOME:-}" ]; then',
    '          export XDG_DATA_HOME="$AAM_CLI_XDG_DATA_HOME"',
    '        fi',
    '        if [ -n "${AAM_CLI_XDG_CACHE_HOME:-}" ]; then',
    '          export XDG_CACHE_HOME="$AAM_CLI_XDG_CACHE_HOME"',
    '        fi',
    '      fi',
    '      if [ -n "${AAM_CLI_ACCOUNT_ID:-}" ]; then',
    '        export AGY_PROFILE_ID="$AAM_CLI_ACCOUNT_ID"',
    '      fi',
    '      export AGY_PROFILE_MODE="isolated"',
    '    fi',
    '',
    '    if [ -n "$target_bin" ]; then',
    '      exec "$target_bin" "$@"',
    '    fi',
    '    command agy "$@"',
    '  )',
    '}',
    '',
  ].join('\n');
}

export function buildPowerShellHookScript(envPs1Path: string): string {
  const quotedEnvPath = powershellSingleQuote(envPs1Path);
  return [
    '# Auto-generated by Antigravity Account Manager — DO NOT EDIT',
    '# Routes `agy` CLI invocations through the active isolated account slot and restores caller env.',
    'function agy {',
    "  if ($env:AAM_BYPASS_CLI_SWITCH -eq '1') {",
    '    $cmd = Get-Command agy -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1',
    '    if ($cmd) { & $cmd.Source @args; return }',
    "    Write-Error 'agy: official binary not found'",
    '    $global:LASTEXITCODE = 127',
    '    return',
    '  }',
    '',
    `  $aamEnvFile = ${quotedEnvPath}`,
    '  if (-not (Test-Path -LiteralPath $aamEnvFile)) {',
    '    $cmd = Get-Command agy -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1',
    '    if ($cmd) { & $cmd.Source @args; return }',
    "    Write-Error 'agy: official binary not found'",
    '    $global:LASTEXITCODE = 127',
    '    return',
    '  }',
    '',
    '  $AAM_CLI_ACCOUNT_ID = $null',
    '  $AAM_CLI_ACCOUNT_LABEL = $null',
    '  $AAM_CLI_ISOLATION_MODE = $null',
    '  $AAM_CLI_PROFILE_HOME = $null',
    '  $AAM_CLI_REAL_HOME = $null',
    '  $AAM_CLI_AGY_BIN = $null',
    '  $AAM_CLI_APPDATA = $null',
    '  $AAM_CLI_LOCALAPPDATA = $null',
    '  $AAM_CLI_REAL_APPDATA = $null',
    '  $AAM_CLI_REAL_LOCALAPPDATA = $null',
    '',
    '  . $aamEnvFile',
    '',
    '  $targetBin = $AAM_CLI_AGY_BIN',
    '  if (-not $targetBin -or -not (Test-Path -LiteralPath $targetBin)) {',
    '    $cmd = Get-Command agy -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1',
    '    if ($cmd) { $targetBin = $cmd.Source }',
    '  }',
    '  if (-not $targetBin) {',
    "    Write-Error 'agy: official binary not found'",
    '    $global:LASTEXITCODE = 127',
    '    return',
    '  }',
    '',
    '  $saved = @{',
    '    HOME = $env:HOME',
    '    USERPROFILE = $env:USERPROFILE',
    '    APPDATA = $env:APPDATA',
    '    LOCALAPPDATA = $env:LOCALAPPDATA',
    '    AGY_PROFILE_ID = $env:AGY_PROFILE_ID',
    '    AGY_PROFILE_MODE = $env:AGY_PROFILE_MODE',
    '  }',
    '',
    '  try {',
    "    $isUpdate = ($args.Count -gt 0 -and $args[0] -eq 'update')",
    "    if ($isUpdate -or $AAM_CLI_ISOLATION_MODE -eq 'system') {",
    '      if ($AAM_CLI_REAL_HOME) {',
    '        $env:HOME = $AAM_CLI_REAL_HOME',
    '        $env:USERPROFILE = $AAM_CLI_REAL_HOME',
    '      }',
    '      if ($AAM_CLI_REAL_APPDATA) { $env:APPDATA = $AAM_CLI_REAL_APPDATA }',
    '      if ($AAM_CLI_REAL_LOCALAPPDATA) { $env:LOCALAPPDATA = $AAM_CLI_REAL_LOCALAPPDATA }',
    '      if ($AAM_CLI_ACCOUNT_ID) { $env:AGY_PROFILE_ID = $AAM_CLI_ACCOUNT_ID }',
    "      $env:AGY_PROFILE_MODE = 'system'",
    "    } elseif ($AAM_CLI_ISOLATION_MODE -eq 'isolated' -and $AAM_CLI_PROFILE_HOME) {",
    '      $env:HOME = $AAM_CLI_PROFILE_HOME',
    '      $env:USERPROFILE = $AAM_CLI_PROFILE_HOME',
    '      if ($AAM_CLI_APPDATA) { $env:APPDATA = $AAM_CLI_APPDATA }',
    '      if ($AAM_CLI_LOCALAPPDATA) { $env:LOCALAPPDATA = $AAM_CLI_LOCALAPPDATA }',
    '      if ($AAM_CLI_ACCOUNT_ID) { $env:AGY_PROFILE_ID = $AAM_CLI_ACCOUNT_ID }',
    "      $env:AGY_PROFILE_MODE = 'isolated'",
    '    }',
    '',
    '    & $targetBin @args',
    '  } finally {',
    '    foreach ($key in $saved.Keys) {',
    '      $prevVal = $saved[$key]',
    '      if ($null -eq $prevVal) {',
    '        Remove-Item -Path ("Env:" + $key) -ErrorAction SilentlyContinue',
    '      } else {',
    '        Set-Item -Path ("Env:" + $key) -Value $prevVal',
    '      }',
    '    }',
    '  }',
    '}',
    '',
  ].join('\r\n');
}

function buildFencedRcBlock(hookScriptPath: string, platform: NodeJS.Platform): string {
  if (platform === 'win32') {
    const quoted = powershellSingleQuote(hookScriptPath);
    return [
      AGY_CLI_HOOK_START,
      `if (Test-Path -LiteralPath ${quoted}) {`,
      `  . ${quoted}`,
      '}',
      AGY_CLI_HOOK_END,
    ].join('\r\n');
  }
  const quoted = posixSingleQuote(hookScriptPath);
  return [
    AGY_CLI_HOOK_START,
    `if [ -r ${quoted} ]; then`,
    `  . ${quoted}`,
    'fi',
    AGY_CLI_HOOK_END,
  ].join('\n');
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const FENCED_BLOCK_RE = new RegExp(
  `${escapeRegExp(AGY_CLI_HOOK_START)}[\\s\\S]*?${escapeRegExp(AGY_CLI_HOOK_END)}`,
  'g',
);

function hasFencedHookBlock(content: string): boolean {
  return content.includes(AGY_CLI_HOOK_START) && content.includes(AGY_CLI_HOOK_END);
}

export function upsertFencedBlockInContent(
  existingContent: string,
  block: string,
  newline: '\n' | '\r\n',
): string {
  if (hasFencedHookBlock(existingContent)) {
    let replaced = false;
    const next = existingContent.replace(FENCED_BLOCK_RE, () => {
      if (replaced) return '';
      replaced = true;
      return block;
    });
    return next.endsWith(newline) || next.endsWith('\n') ? next : next + newline;
  }

  if (existingContent.length === 0) {
    return block + newline;
  }

  const trimmedRight = existingContent.replace(/(?:\r?\n)+$/, '');
  if (!trimmedRight) {
    return block + newline;
  }
  return `${trimmedRight}${newline}${newline}${block}${newline}`;
}

export function removeFencedBlockFromContent(existingContent: string): {
  changed: boolean;
  content: string;
} {
  if (!hasFencedHookBlock(existingContent)) {
    return { changed: false, content: existingContent };
  }
  const blockWithSurroundingNewlines = new RegExp(
    `(?:\\r?\\n)*${escapeRegExp(AGY_CLI_HOOK_START)}[\\s\\S]*?${escapeRegExp(AGY_CLI_HOOK_END)}(?:\\r?\\n)*`,
    'g',
  );
  const newline = existingContent.includes('\r\n') ? '\r\n' : '\n';
  let next = existingContent.replace(blockWithSurroundingNewlines, (match, offset: number) => {
    const before = existingContent.slice(0, offset);
    const after = existingContent.slice(offset + match.length);
    if (!before.trim()) return '';
    if (!after.trim()) return newline;
    return `${newline}${newline}`;
  });
  if (next.trim().length === 0) {
    next = '';
  }
  return { changed: next !== existingContent, content: next };
}

export function getAgyCliShellHookStatus(options: AgyCliShellHookOptions): AgyCliShellHookStatus {
  const platform = options.platform ?? process.platform;
  const realHome = canonicalizePath(options.realHome ?? os.homedir());
  const shell = detectUserShell(platform, options.shellEnv);
  const paths = getAgyCliPaths(options.profilesRootDir, platform);
  const { primaryRc, allCandidateRcs } = getShellRcTargets({ realHome, platform, shell });

  const rcFilesUpdated: string[] = [];
  for (const rcPath of allCandidateRcs) {
    try {
      if (!fs.existsSync(rcPath)) continue;
      const content = fs.readFileSync(rcPath, 'utf8');
      if (hasFencedHookBlock(content)) {
        rcFilesUpdated.push(rcPath);
      }
    } catch {
      // ignore unreadable rc file
    }
  }

  const hookExists = fs.existsSync(paths.hookScriptPath);
  return {
    installed: hookExists && rcFilesUpdated.length > 0,
    shell,
    rcFilePath: rcFilesUpdated[0] ?? primaryRc,
    rcFilesUpdated,
    hookScriptPath: paths.hookScriptPath,
    envFilePath: paths.envFilePath,
  };
}

/**
 * Install or refresh the idempotent shell hook so running `agy` in any terminal
 * dynamically routes through the active isolated account slot without modifying
 * the official `agy` binary or mutating interactive shell `$HOME`.
 */
export function installAgyCliShellHook(options: AgyCliShellHookOptions): AgyCliShellHookStatus {
  const startedAt = Date.now();
  const platform = options.platform ?? process.platform;
  const realHome = canonicalizePath(options.realHome ?? os.homedir());
  const shell = detectUserShell(platform, options.shellEnv);
  const paths = getAgyCliPaths(options.profilesRootDir, platform);
  const { primaryRc, installTargets } = getShellRcTargets({ realHome, platform, shell });

  const hookContent =
    platform === 'win32'
      ? buildPowerShellHookScript(paths.envPs1Path)
      : buildPosixShellHookScript(paths.envShPath);
  writeFileAtomic(paths.hookScriptPath, hookContent, platform === 'win32' ? 0o600 : 0o644);

  const fencedBlock = buildFencedRcBlock(paths.hookScriptPath, platform);
  const newline: '\n' | '\r\n' = platform === 'win32' ? '\r\n' : '\n';
  const rcFilesUpdated: string[] = [];

  for (const rcPath of installTargets) {
    const { targetPath, existingMode } = resolveWritableRcTarget(rcPath);
    const existing = fs.existsSync(targetPath) ? fs.readFileSync(targetPath, 'utf8') : '';
    const next = upsertFencedBlockInContent(existing, fencedBlock, newline);
    if (next !== existing || !fs.existsSync(targetPath)) {
      writeFileAtomic(targetPath, next, existingMode ?? 0o644);
    }
    rcFilesUpdated.push(rcPath);
  }

  const status: AgyCliShellHookStatus = {
    installed: true,
    shell,
    rcFilePath: rcFilesUpdated[0] ?? primaryRc,
    rcFilesUpdated,
    hookScriptPath: paths.hookScriptPath,
    envFilePath: paths.envFilePath,
    needsReloadHint: true,
  };

  options.onAudit?.(
    makeAudit(
      'agy cli install shell hook',
      'ok',
      `${shell}: ${rcFilesUpdated.join(', ')}`,
      Date.now() - startedAt,
    ),
  );

  return status;
}

/**
 * Cleanly remove only the fenced Antigravity Account Manager block from user RC files
 * and delete the generated hook script without touching surrounding user configuration.
 */
export function uninstallAgyCliShellHook(options: AgyCliShellHookOptions): AgyCliShellHookStatus {
  const startedAt = Date.now();
  const platform = options.platform ?? process.platform;
  const realHome = canonicalizePath(options.realHome ?? os.homedir());
  const shell = detectUserShell(platform, options.shellEnv);
  const paths = getAgyCliPaths(options.profilesRootDir, platform);
  const { primaryRc, allCandidateRcs } = getShellRcTargets({ realHome, platform, shell });

  const cleanedFiles: string[] = [];
  for (const rcPath of allCandidateRcs) {
    if (!fs.existsSync(rcPath)) continue;
    const { targetPath, existingMode } = resolveWritableRcTarget(rcPath);
    const existing = fs.readFileSync(targetPath, 'utf8');
    const removed = removeFencedBlockFromContent(existing);
    if (removed.changed) {
      writeFileAtomic(targetPath, removed.content, existingMode ?? 0o644);
      cleanedFiles.push(rcPath);
    }
  }

  if (fs.existsSync(paths.hookScriptPath)) {
    fs.rmSync(paths.hookScriptPath, { force: true });
  }

  options.onAudit?.(
    makeAudit(
      'agy cli uninstall shell hook',
      'ok',
      cleanedFiles.length > 0 ? cleanedFiles.join(', ') : 'already uninstalled',
      Date.now() - startedAt,
    ),
  );

  return {
    installed: false,
    shell,
    rcFilePath: primaryRc,
    rcFilesUpdated: [],
    hookScriptPath: paths.hookScriptPath,
    envFilePath: paths.envFilePath,
    needsReloadHint: false,
  };
}

/**
 * Parse output of official `agy login --status`.
 */
export function parseAgyLoginStatusOutput(
  rawOutput: string,
  exitCode: number,
): {
  authenticated: boolean;
  email?: string;
  authMethod?: string;
  statusMessage: string;
} {
  const cleaned = stripAnsi(rawOutput).trim();
  const lines = cleaned
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const statusMessage = lines[0] ?? '';

  if (/\bnot\s+(?:signed|logged)\s+in\b/i.test(cleaned)) {
    return {
      authenticated: false,
      statusMessage: statusMessage || 'Not signed in.',
    };
  }

  const emailMatch = cleaned.match(/Signed in as\s+([^\s()]+@[^\s()]+)(?:\s*\(([^)]+)\))?\.?/i);
  if (emailMatch && exitCode === 0) {
    return {
      authenticated: true,
      email: emailMatch[1].trim(),
      authMethod: emailMatch[2]?.trim() || undefined,
      statusMessage,
    };
  }

  const genericMatch = cleaned.match(/Signed in as\s+([^\s()]+)(?:\s*\(([^)]+)\))?\.?/i);
  if (genericMatch && exitCode === 0) {
    return {
      authenticated: true,
      authMethod: genericMatch[2]?.trim() || undefined,
      statusMessage,
    };
  }

  return {
    authenticated: exitCode === 0 && Boolean(statusMessage) && /signed in/i.test(cleaned),
    statusMessage,
  };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function extractJsonObject(raw: string): Record<string, unknown> | null {
  const cleaned = stripAnsi(raw).trim();
  if (!cleaned) return null;

  try {
    const direct: unknown = JSON.parse(cleaned);
    if (isPlainObject(direct)) return direct;
  } catch {
    // scan for embedded JSON object
  }

  const lastBrace = cleaned.lastIndexOf('}');
  if (lastBrace === -1) return null;

  const candidateStarts = new Set<number>();
  const lineStartRe = /^\s*\{/gm;
  let match: RegExpExecArray | null;
  while ((match = lineStartRe.exec(cleaned)) !== null) {
    const bracePos = cleaned.indexOf('{', match.index);
    if (bracePos !== -1 && bracePos < lastBrace) {
      candidateStarts.add(bracePos);
    }
  }
  const firstBrace = cleaned.indexOf('{');
  if (firstBrace !== -1 && firstBrace < lastBrace) {
    candidateStarts.add(firstBrace);
  }

  let fallback: Record<string, unknown> | null = null;
  for (const startPos of Array.from(candidateStarts).sort((a, b) => a - b)) {
    try {
      const parsed: unknown = JSON.parse(cleaned.slice(startPos, lastBrace + 1));
      if (!isPlainObject(parsed)) continue;
      fallback = parsed;
      if ('command' in parsed || 'response' in parsed || 'groups' in parsed || 'status' in parsed) {
        return parsed;
      }
    } catch {
      // keep trying
    }
  }

  return fallback;
}

/**
 * Parse output of official `agy usage --json`.
 * Gracefully preserves `response` summary text for Workspace / Team / PAYG accounts
 * even when consumer 5h/weekly `groups` buckets are absent.
 */
export function parseAgyUsageJson(rawStdout: string): {
  groups: AgyCliUsageGroup[];
  summaryText?: string;
  error?: string;
  structuredJson: boolean;
} {
  const obj = extractJsonObject(rawStdout);
  if (!obj) {
    const plain = stripAnsi(rawStdout).trim();
    return {
      groups: [],
      structuredJson: false,
      ...(plain ? { summaryText: plain } : {}),
    };
  }

  const statusVal = typeof obj.status === 'string' ? obj.status.trim().toUpperCase() : '';
  const responseText =
    typeof obj.response === 'string' && obj.response.trim() ? obj.response.trim() : undefined;

  let error: string | undefined;
  if (statusVal && statusVal !== 'SUCCESS' && statusVal !== 'OK') {
    const errCandidate =
      (typeof obj.error === 'string' && obj.error.trim()) ||
      (typeof obj.message === 'string' && obj.message.trim()) ||
      responseText ||
      `agy usage returned status ${statusVal}`;
    error = errCandidate;
  }

  const commandObj = isPlainObject(obj.command) ? obj.command : null;
  const commandData =
    (commandObj && isPlainObject(commandObj.data) ? commandObj.data : null) ??
    (isPlainObject(obj.data) ? obj.data : null);
  const rawGroups = Array.isArray(commandData?.groups)
    ? commandData.groups
    : Array.isArray(obj.groups)
      ? obj.groups
      : [];

  const groups: AgyCliUsageGroup[] = [];
  for (const rawGroup of rawGroups) {
    if (!isPlainObject(rawGroup)) continue;
    const name = typeof rawGroup.name === 'string' ? rawGroup.name.trim() : '';
    if (!name) continue;
    const description =
      typeof rawGroup.description === 'string' && rawGroup.description.trim()
        ? rawGroup.description.trim()
        : undefined;
    const rawBuckets = Array.isArray(rawGroup.buckets) ? rawGroup.buckets : [];
    const buckets: AgyCliUsageBucket[] = [];

    for (let i = 0; i < rawBuckets.length; i += 1) {
      const rawBucket = rawBuckets[i];
      if (!isPlainObject(rawBucket)) continue;
      const fracRaw =
        typeof rawBucket.remaining_fraction === 'number'
          ? rawBucket.remaining_fraction
          : typeof rawBucket.remainingFraction === 'number'
            ? rawBucket.remainingFraction
            : NaN;
      if (!Number.isFinite(fracRaw)) continue;

      const id =
        typeof rawBucket.id === 'string' && rawBucket.id.trim()
          ? rawBucket.id.trim()
          : `${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${i}`;
      const bucketName =
        typeof rawBucket.name === 'string' && rawBucket.name.trim()
          ? rawBucket.name.trim()
          : id;
      const windowVal =
        typeof rawBucket.window === 'string' && rawBucket.window.trim()
          ? rawBucket.window.trim()
          : undefined;
      const resetTimeRaw =
        typeof rawBucket.reset_time === 'string'
          ? rawBucket.reset_time.trim()
          : typeof rawBucket.resetTime === 'string'
            ? rawBucket.resetTime.trim()
            : '';
      const bucketDesc =
        typeof rawBucket.description === 'string' && rawBucket.description.trim()
          ? rawBucket.description.trim()
          : undefined;

      buckets.push({
        id,
        name: bucketName,
        ...(windowVal ? { window: windowVal } : {}),
        remainingFraction: Math.max(0, Math.min(1, fracRaw)),
        ...(resetTimeRaw ? { resetTime: resetTimeRaw } : {}),
        ...(bucketDesc ? { description: bucketDesc } : {}),
      });
    }

    groups.push({
      name,
      ...(description ? { description } : {}),
      buckets,
    });
  }

  const dataDesc =
    typeof commandData?.description === 'string' && commandData.description.trim()
      ? commandData.description.trim()
      : undefined;
  const hasBuckets = groups.some((g) => g.buckets.length > 0);
  const groupDescFallback = groups
    .map((g) => (g.description ? `${g.name}: ${g.description}` : g.name))
    .filter(Boolean)
    .join('\n');
  const summaryText =
    responseText ?? (!hasBuckets ? dataDesc || groupDescFallback || undefined : undefined);

  return {
    groups,
    structuredJson: true,
    ...(summaryText ? { summaryText } : {}),
    ...(error ? { error } : {}),
  };
}

/**
 * Invoke official `agy login --status` inside the target slot's isolated environment.
 */
export async function checkAgyCliLoginStatus(
  agyPath: string,
  builtEnv: BuiltProfileEnv,
  accountId: string,
  onAudit?: AuditSink,
): Promise<AgyCliAccountStatus> {
  const auditId = crypto.randomUUID();
  const startedAt = Date.now();
  const shell = process.platform === 'win32' && /\.(cmd|bat)$/i.test(agyPath);
  onAudit?.(makeAudit('agy login --status', 'running', accountId, undefined, auditId));

  try {
    const { stdout, stderr } = await execFileAsync(agyPath, ['login', '--status'], {
      env: builtEnv.env,
      timeout: 15000,
      maxBuffer: 2 * 1024 * 1024,
      windowsHide: true,
      shell,
    });
    const combined = [stdout, stderr].filter(Boolean).join('\n');
    const parsed = parseAgyLoginStatusOutput(combined, 0);
    onAudit?.(
      makeAudit(
        'agy login --status',
        'ok',
        parsed.email
          ? `${accountId}: ${parsed.email}`
          : `${accountId}: ${parsed.authenticated ? 'authenticated' : 'unauthenticated'}`,
        Date.now() - startedAt,
        auditId,
      ),
    );
    return {
      accountId,
      authenticated: parsed.authenticated,
      ...(parsed.email ? { email: parsed.email } : {}),
      ...(parsed.authMethod ? { authMethod: parsed.authMethod } : {}),
      ...(parsed.statusMessage ? { statusMessage: parsed.statusMessage } : {}),
      checkedAt: new Date().toISOString(),
    };
  } catch (err) {
    const e = err as {
      code?: unknown;
      killed?: boolean;
      stdout?: unknown;
      stderr?: unknown;
      message?: string;
    };
    const stdout = typeof e.stdout === 'string' ? e.stdout : '';
    const stderr = typeof e.stderr === 'string' ? e.stderr : '';
    const exitCode = typeof e.code === 'number' ? e.code : 1;
    const combined = [stdout, stderr].filter(Boolean).join('\n');
    const parsed = parseAgyLoginStatusOutput(combined, exitCode);
    const isExpectedLoggedOut =
      !e.killed &&
      typeof e.code === 'number' &&
      /\bnot\s+(?:signed|logged)\s+in\b|no\s+active\s+(?:session|login|account)|unauthenticated/i.test(
        combined,
      );

    if (isExpectedLoggedOut) {
      onAudit?.(
        makeAudit(
          'agy login --status',
          'ok',
          `${accountId}: unauthenticated`,
          Date.now() - startedAt,
          auditId,
        ),
      );
      return {
        accountId,
        authenticated: false,
        statusMessage: parsed.statusMessage || 'Not signed in.',
        checkedAt: new Date().toISOString(),
      };
    }

    const errMsg = stripAnsi(stderr || stdout || e.message || 'agy login --status failed').trim();
    onAudit?.(
      makeAudit(
        'agy login --status',
        'error',
        `${accountId}: ${errMsg}`,
        Date.now() - startedAt,
        auditId,
      ),
    );
    return {
      accountId,
      authenticated: false,
      ...(parsed.statusMessage ? { statusMessage: parsed.statusMessage } : {}),
      error: errMsg,
      checkedAt: new Date().toISOString(),
    };
  }
}

/**
 * Invoke official `agy usage --json` inside the target slot's isolated environment.
 */
export async function checkAgyCliUsage(
  agyPath: string,
  builtEnv: BuiltProfileEnv,
  accountId: string,
  onAudit?: AuditSink,
): Promise<
  Pick<AgyCliAccountStatus, 'usageGroups' | 'usageSummaryText' | 'usageCheckedAt' | 'usageError'>
> {
  const auditId = crypto.randomUUID();
  const startedAt = Date.now();
  const shell = process.platform === 'win32' && /\.(cmd|bat)$/i.test(agyPath);
  onAudit?.(makeAudit('agy usage --json', 'running', accountId, undefined, auditId));

  try {
    const { stdout, stderr } = await execFileAsync(agyPath, ['usage', '--json'], {
      env: builtEnv.env,
      timeout: 25000,
      maxBuffer: 4 * 1024 * 1024,
      windowsHide: true,
      shell,
    });
    const parsed = parseAgyUsageJson(stdout || stderr);
    const checkedAt = new Date().toISOString();
    if (parsed.error) {
      onAudit?.(
        makeAudit(
          'agy usage --json',
          'error',
          `${accountId}: ${parsed.error}`,
          Date.now() - startedAt,
          auditId,
        ),
      );
    } else {
      onAudit?.(
        makeAudit(
          'agy usage --json',
          'ok',
          `${accountId}: ${parsed.groups.length} group(s)`,
          Date.now() - startedAt,
          auditId,
        ),
      );
    }
    return {
      ...(parsed.groups.length > 0 ? { usageGroups: parsed.groups } : {}),
      ...(parsed.summaryText ? { usageSummaryText: parsed.summaryText } : {}),
      usageCheckedAt: checkedAt,
      ...(parsed.error ? { usageError: parsed.error } : {}),
    };
  } catch (err) {
    const e = err as {
      stdout?: unknown;
      stderr?: unknown;
      message?: string;
    };
    const stdout = typeof e.stdout === 'string' ? e.stdout : '';
    const stderr = typeof e.stderr === 'string' ? e.stderr : '';
    const parsed = stdout.trim()
      ? parseAgyUsageJson(stdout)
      : { groups: [] as AgyCliUsageGroup[], structuredJson: false };
    const checkedAt = new Date().toISOString();

    if (
      parsed.structuredJson &&
      !parsed.error &&
      (parsed.groups.length > 0 || Boolean(parsed.summaryText))
    ) {
      onAudit?.(
        makeAudit(
          'agy usage --json',
          'ok',
          `${accountId}: ${parsed.groups.length} group(s)`,
          Date.now() - startedAt,
          auditId,
        ),
      );
      return {
        ...(parsed.groups.length > 0 ? { usageGroups: parsed.groups } : {}),
        ...(parsed.summaryText ? { usageSummaryText: parsed.summaryText } : {}),
        usageCheckedAt: checkedAt,
      };
    }

    const errMsg = stripAnsi(
      parsed.error || stderr || stdout || e.message || 'agy usage --json failed',
    ).trim();
    onAudit?.(
      makeAudit(
        'agy usage --json',
        'error',
        `${accountId}: ${errMsg}`,
        Date.now() - startedAt,
        auditId,
      ),
    );
    return {
      usageCheckedAt: checkedAt,
      usageError: errMsg,
    };
  }
}

/**
 * Recursively strip any credential/auth/secret-like keys as defense-in-depth before syncing CLI settings.
 */
export function sanitizeAgyCliSettingsObject(
  obj: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(obj)) {
    if (CLI_SENSITIVE_KEY_RE.test(key)) continue;
    out[key] = sanitizeSettingsValue(value);
  }
  return out;
}

function sanitizeSettingsValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeSettingsValue(item));
  }
  if (isPlainObject(value)) {
    return sanitizeAgyCliSettingsObject(value);
  }
  return value;
}

function extractSensitiveSettingsEntries(
  obj: Record<string, unknown> | null,
): Record<string, unknown> {
  if (!obj) return {};
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(obj)) {
    if (CLI_SENSITIVE_KEY_RE.test(key)) {
      out[key] = value;
    }
  }
  return out;
}

function readRegularJsonSettings(filePath: string): Record<string, unknown> | null {
  try {
    const stat = fs.lstatSync(filePath);
    if (!stat.isFile() || stat.isSymbolicLink()) return null;
    const raw = fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '').trim();
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    return isPlainObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function writeSettingsJsonIfChanged(
  filePath: string,
  sanitizedSource: Record<string, unknown>,
): boolean {
  try {
    if (fs.existsSync(filePath) && fs.lstatSync(filePath).isSymbolicLink()) {
      return false;
    }
  } catch {
    return false;
  }

  const existingDest = readRegularJsonSettings(filePath);
  const preservedSensitive = extractSensitiveSettingsEntries(existingDest);
  const merged: Record<string, unknown> = {
    ...sanitizedSource,
    ...preservedSensitive,
  };
  const nextRaw = JSON.stringify(merged, null, 2) + '\n';

  try {
    if (fs.existsSync(filePath) && fs.readFileSync(filePath, 'utf8') === nextRaw) {
      return false;
    }
  } catch {
    // write below
  }

  writeFileAtomic(filePath, nextRaw, 0o600);
  return true;
}

/**
 * Safely sync ONLY non-credential `~/.gemini/antigravity-cli/settings.json` between
 * previous active CLI slot -> realHome -> target slot.
 * NEVER reads, copies, or touches `installation_id`, `jetski_state.pbtxt`, `daemon/`, or Keychain.
 */
export function syncAgyCliSettings(options: {
  previousHome?: string | null;
  targetHome: string;
  realHome?: string;
  onAudit?: AuditSink;
}): { synced: boolean; writtenPaths: string[] } {
  const realHome = canonicalizePath(options.realHome ?? os.homedir());
  const targetHome = canonicalizePath(options.targetHome);
  const previousHome = options.previousHome ? canonicalizePath(options.previousHome) : null;

  const settingsRelPath = path.join('.gemini', 'antigravity-cli', 'settings.json');
  const realSettingsPath = path.join(realHome, settingsRelPath);
  const targetSettingsPath = path.join(targetHome, settingsRelPath);
  const writtenPaths: string[] = [];

  if (previousHome && previousHome !== realHome) {
    const prevSettingsPath = path.join(previousHome, settingsRelPath);
    const prevObj = readRegularJsonSettings(prevSettingsPath);
    if (prevObj) {
      const sanitizedPrev = sanitizeAgyCliSettingsObject(prevObj);
      if (writeSettingsJsonIfChanged(realSettingsPath, sanitizedPrev)) {
        writtenPaths.push(realSettingsPath);
      }
    }
  }

  if (targetHome !== realHome) {
    const realObj = readRegularJsonSettings(realSettingsPath);
    if (realObj) {
      const sanitizedReal = sanitizeAgyCliSettingsObject(realObj);
      if (writeSettingsJsonIfChanged(targetSettingsPath, sanitizedReal)) {
        writtenPaths.push(targetSettingsPath);
      }
    }
  }

  if (writtenPaths.length > 0) {
    options.onAudit?.(
      makeAudit('agy cli sync settings.json', 'ok', writtenPaths.join(' -> ')),
    );
  }

  return {
    synced: writtenPaths.length > 0,
    writtenPaths,
  };
}

/**
 * Return a copyable one-line shell command to invoke the unmodified official `agy` binary
 * directly inside a given account slot without requiring the shell hook.
 */
export function buildAgyCliLaunchCommand(
  account: Pick<AccountProfile, 'id' | 'isolationMode'>,
  builtEnv: BuiltProfileEnv,
  agyPath: string | null,
  platform: NodeJS.Platform = process.platform,
): string {
  const bin = agyPath?.trim() || 'agy';

  if (platform === 'win32') {
    const home = builtEnv.envPreview.HOME ?? builtEnv.profileHome;
    const userProfile = builtEnv.envPreview.USERPROFILE ?? builtEnv.profileHome;
    const appData =
      builtEnv.envPreview.APPDATA ?? path.win32.join(builtEnv.profileHome, 'AppData', 'Roaming');
    const localAppData =
      builtEnv.envPreview.LOCALAPPDATA ?? path.win32.join(builtEnv.profileHome, 'AppData', 'Local');
    return [
      `$env:HOME=${powershellSingleQuote(home)}`,
      `$env:USERPROFILE=${powershellSingleQuote(userProfile)}`,
      `$env:APPDATA=${powershellSingleQuote(appData)}`,
      `$env:LOCALAPPDATA=${powershellSingleQuote(localAppData)}`,
      `& ${powershellSingleQuote(bin)}`,
    ].join('; ');
  }

  const envParts: string[] = [`HOME=${posixSingleQuote(builtEnv.profileHome)}`];
  if (platform === 'darwin') {
    envParts.push(
      `CFFIXED_USER_HOME=${posixSingleQuote(builtEnv.envPreview.CFFIXED_USER_HOME ?? builtEnv.profileHome)}`,
    );
  } else if (account.isolationMode === 'isolated') {
    const xdgConfig =
      builtEnv.envPreview.XDG_CONFIG_HOME ?? path.join(builtEnv.profileHome, '.config');
    const xdgData =
      builtEnv.envPreview.XDG_DATA_HOME ?? path.join(builtEnv.profileHome, '.local', 'share');
    const xdgCache =
      builtEnv.envPreview.XDG_CACHE_HOME ?? path.join(builtEnv.profileHome, '.cache');
    envParts.push(
      `XDG_CONFIG_HOME=${posixSingleQuote(xdgConfig)}`,
      `XDG_DATA_HOME=${posixSingleQuote(xdgData)}`,
      `XDG_CACHE_HOME=${posixSingleQuote(xdgCache)}`,
    );
  }

  return `${envParts.join(' ')} ${bin === 'agy' ? 'agy' : posixSingleQuote(bin)}`;
}
