import { ChildProcessWithoutNullStreams, execFile, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type {
  AuditEntry,
  ColabLoginInput,
  ColabProfile,
  ColabProfileQueryResult,
  ColabSessionInfo,
} from '../shared/types';
import { buildBaseEnv, resolveCliBinary } from './acp/binary';

const execFileAsync = promisify(execFile);

export type AuditSink = (entry: AuditEntry) => void;

const ANSI_ESCAPE_RE = /\x1B(?:[@-Z\\-_]|\[[0-?]*[ -/]*[@-~])/g;
const PROFILE_NAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;
const MAX_OUTPUT_CHARS = 12000;

export const COLAB_KEYRING_HELPER_FILENAME = 'colab_profile_keyring.py';
export const COLAB_KEYRING_BACKEND_SPEC = 'colab_profile_keyring.ProfileKeyring';

const COLAB_KEYRING_HELPER_SOURCE = `import argparse
import json
import os
import sys

from keyring import backend, core
from keyring.backends import fail
from keyring.errors import PasswordDeleteError

COLAB_SERVICE = "google-colab-cli"
COLAB_USERNAME = "oauth_token"
PROFILE_SERVICE = "antigravity-colab-cli"


def _resolve_real_keyring():
    saved = os.environ.pop("PYTHON_KEYRING_BACKEND", None)
    try:
        cfg = core.load_config()
        if cfg is not None and not isinstance(cfg, ProfileKeyring):
            return cfg
        candidates = [
            kr
            for kr in backend.get_all_keyring()
            if not isinstance(kr, ProfileKeyring) and getattr(kr, "priority", 0) > 0
        ]
        if candidates:
            return max(candidates, key=backend.by_priority)
        return fail.Keyring()
    finally:
        if saved is not None:
            os.environ["PYTHON_KEYRING_BACKEND"] = saved


class ProfileKeyring(backend.KeyringBackend):
    priority = 0

    def _delegate(self):
        if not hasattr(self, "_cached_delegate"):
            self._cached_delegate = _resolve_real_keyring()
        return self._cached_delegate

    def _map(self, service, username):
        profile = os.environ.get("COLAB_PROFILE_KEYRING_ACCOUNT", "").strip()
        if profile and service == COLAB_SERVICE and username == COLAB_USERNAME:
            return PROFILE_SERVICE, f"profile:{profile}"
        return service, username

    def get_password(self, service, username):
        s, u = self._map(service, username)
        return self._delegate().get_password(s, u)

    def set_password(self, service, username, password):
        s, u = self._map(service, username)
        return self._delegate().set_password(s, u, password)

    def delete_password(self, service, username):
        s, u = self._map(service, username)
        return self._delegate().delete_password(s, u)


def _safe_delete(kr, service, username):
    try:
        kr.delete_password(service, username)
        return True
    except PasswordDeleteError:
        return False
    except Exception:
        if kr.get_password(service, username) is None:
            return False
        raise


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--action",
        required=True,
        choices=["has", "has-system", "has-many", "adopt", "activate", "delete"],
    )
    parser.add_argument("--profile", default="")
    parser.add_argument("--profiles", default="")
    parser.add_argument("--backup-profile", default="")
    parser.add_argument("--also-system", action="store_true")
    args = parser.parse_args()

    kr = _resolve_real_keyring()
    profile = args.profile.strip()

    if args.action == "has-system":
        sys.stdout.write(json.dumps({"has": kr.get_password(COLAB_SERVICE, COLAB_USERNAME) is not None}))
        return 0

    if args.action == "has":
        if not profile:
            sys.stderr.write("Missing --profile\\n")
            return 2
        has_tok = kr.get_password(PROFILE_SERVICE, f"profile:{profile}") is not None
        sys.stdout.write(json.dumps({"has": has_tok}))
        return 0

    if args.action == "has-many":
        names = [p.strip() for p in args.profiles.split(",") if p.strip()]
        sys_has = kr.get_password(COLAB_SERVICE, COLAB_USERNAME) is not None
        profiles_map = {}
        for name in names:
            profiles_map[name] = kr.get_password(PROFILE_SERVICE, f"profile:{name}") is not None
        sys.stdout.write(json.dumps({"system": sys_has, "profiles": profiles_map}))
        return 0

    if args.action == "adopt":
        if not profile:
            sys.stderr.write("Missing --profile\\n")
            return 2
        token = kr.get_password(COLAB_SERVICE, COLAB_USERNAME)
        if not token:
            sys.stderr.write("No active system Colab credential found in OS keyring\\n")
            return 1
        kr.set_password(PROFILE_SERVICE, f"profile:{profile}", token)
        sys.stdout.write(json.dumps({"ok": True}))
        return 0

    if args.action == "activate":
        if not profile:
            sys.stderr.write("Missing --profile\\n")
            return 2
        target_token = kr.get_password(PROFILE_SERVICE, f"profile:{profile}")
        if not target_token:
            sys.stderr.write(f"No stored credential for Colab profile '{profile}'\\n")
            return 1
        backup = args.backup_profile.strip()
        if backup and backup != profile:
            current_token = kr.get_password(COLAB_SERVICE, COLAB_USERNAME)
            if current_token:
                kr.set_password(PROFILE_SERVICE, f"profile:{backup}", current_token)
        kr.set_password(COLAB_SERVICE, COLAB_USERNAME, target_token)
        sys.stdout.write(json.dumps({"ok": True}))
        return 0

    if args.action == "delete":
        if not profile:
            sys.stderr.write("Missing --profile\\n")
            return 2
        _safe_delete(kr, PROFILE_SERVICE, f"profile:{profile}")
        if args.also_system:
            _safe_delete(kr, COLAB_SERVICE, COLAB_USERNAME)
        sys.stdout.write(json.dumps({"ok": True}))
        return 0

    return 2


if __name__ == "__main__":
    sys.exit(main())
`;

export function stripAnsi(text: string): string {
  return text.replace(ANSI_ESCAPE_RE, '');
}

/**
 * Validate a Colab profile name so only safe filesystem and CLI identifiers are accepted.
 */
export function validateColabProfileName(rawName: string): string {
  const trimmed = rawName.trim();
  if (!PROFILE_NAME_RE.test(trimmed)) {
    throw new Error(
      `Invalid Colab profile name "${trimmed}": must start with a letter or digit and contain only letters, digits, ".", "_", or "-"`,
    );
  }
  return trimmed;
}

/**
 * Return the isolated directory holding session metadata for a named Colab profile.
 */
export function getColabProfileDir(profileName: string, homeDir?: string): string {
  const validated = validateColabProfileName(profileName);
  return path.join(homeDir ?? os.homedir(), '.config', 'colab-cli', 'profiles', validated);
}

/**
 * Return the isolated `--config` sessions JSON path for a named Colab profile.
 */
export function getColabProfileConfigPath(profileName: string, homeDir?: string): string {
  return path.join(getColabProfileDir(profileName, homeDir), 'sessions.json');
}

/**
 * Derive a valid default Colab profile name from a Google email address.
 */
export function deriveColabProfileNameFromEmail(email?: string | null): string {
  const local = (email ?? '').split('@')[0]?.trim() ?? '';
  const cleaned = local.replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^[^a-zA-Z0-9]+/, '');
  return cleaned.slice(0, 48) || 'default';
}

/**
 * Resolve the official `colab` CLI binary across overrides, standard bin directories, and PATH.
 */
export function resolveColabBinary(overridePath?: string): string | null {
  return resolveCliBinary({
    binaryNames:
      process.platform === 'win32'
        ? ['colab.exe', 'colab.cmd', 'colab.bat', 'colab']
        : ['colab'],
    overridePath,
  });
}

function isExecutableFile(candidate: string): boolean {
  try {
    const stat = fs.statSync(candidate);
    if (!stat.isFile()) return false;
    if (process.platform !== 'win32') {
      fs.accessSync(candidate, fs.constants.X_OK);
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Resolve the Python interpreter backing `colab` so keyring operations share its installed
 * `keyring` package and macOS Keychain ACLs without prompting or leaking secrets.
 */
export function resolveColabPython(colabPath: string): string | null {
  let resolvedPath = colabPath;
  try {
    resolvedPath = fs.realpathSync(colabPath);
  } catch {
    resolvedPath = colabPath;
  }

  const binDir = path.dirname(resolvedPath);
  if (process.platform === 'win32') {
    for (const candidate of [
      path.join(binDir, 'python.exe'),
      path.join(path.dirname(binDir), 'python.exe'),
    ]) {
      if (isExecutableFile(candidate)) return candidate;
    }
    return resolveCliBinary({ binaryNames: ['python.exe', 'python3.exe'] });
  }

  try {
    const fd = fs.openSync(resolvedPath, 'r');
    try {
      const buf = Buffer.alloc(512);
      const bytesRead = fs.readSync(fd, buf, 0, buf.length, 0);
      const firstLine = buf.subarray(0, bytesRead).toString('utf8').split(/\r?\n/)[0] ?? '';
      if (firstLine.startsWith('#!')) {
        const shebang = firstLine.slice(2).trim();
        const parts = shebang.split(/\s+/).filter(Boolean);
        if (parts[0] === '/usr/bin/env' && parts[1]) {
          const found = resolveCliBinary({ binaryNames: [parts[1]] });
          if (found) return found;
        } else if (parts[0] && isExecutableFile(parts[0])) {
          return parts[0];
        }
      }
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    // binary executable or unreadable script; fall back to sibling lookup
  }

  for (const name of ['python3', 'python']) {
    const sibling = path.join(binDir, name);
    if (isExecutableFile(sibling)) return sibling;
  }
  return null;
}

/**
 * Write the deterministic keyring redirection helper (owner-only permissions on Unix).
 */
export function ensureColabKeyringHelper(helperDir: string): string {
  fs.mkdirSync(helperDir, { recursive: true });
  const helperPath = path.join(helperDir, COLAB_KEYRING_HELPER_FILENAME);
  let needsWrite = true;
  try {
    if (fs.readFileSync(helperPath, 'utf8') === COLAB_KEYRING_HELPER_SOURCE) {
      needsWrite = false;
    }
  } catch {
    needsWrite = true;
  }
  if (needsWrite) {
    fs.writeFileSync(helperPath, COLAB_KEYRING_HELPER_SOURCE, {
      encoding: 'utf8',
      mode: 0o600,
    });
  }
  if (process.platform !== 'win32') {
    try {
      fs.chmodSync(helperPath, 0o600);
    } catch {
      // ignore chmod errors
    }
  }
  return helperPath;
}

/**
 * Build isolated environment variables so `colab` redirects its keyring slot to `profileName`.
 */
export function buildColabProfileEnv(
  helperDir: string,
  profileName: string,
): NodeJS.ProcessEnv {
  ensureColabKeyringHelper(helperDir);
  const existingPythonPath = process.env.PYTHONPATH?.trim();
  const pythonPath = existingPythonPath
    ? `${helperDir}${path.delimiter}${existingPythonPath}`
    : helperDir;
  return buildBaseEnv({
    PYTHONUNBUFFERED: '1',
    PYTHONPATH: pythonPath,
    PYTHON_KEYRING_BACKEND: COLAB_KEYRING_BACKEND_SPEC,
    COLAB_PROFILE_KEYRING_ACCOUNT: validateColabProfileName(profileName),
  });
}

/**
 * Clear cached API-support booleans in `~/.config/colab-cli/settings.json` when switching
 * accounts so Free/Pro endpoint probing is recomputed accurately for the new identity.
 */
export function resetColabApiCapabilityCache(homeDir?: string): void {
  const settingsPath = path.join(homeDir ?? os.homedir(), '.config', 'colab-cli', 'settings.json');
  if (!fs.existsSync(settingsPath)) return;
  try {
    const raw = fs.readFileSync(settingsPath, 'utf8');
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return;
    if (parsed.public_api_supported === null && parsed.tunnel_api_supported === null) return;
    parsed.public_api_supported = null;
    parsed.tunnel_api_supported = null;
    const tmpPath = `${settingsPath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(parsed, null, 2), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmpPath, settingsPath);
  } catch {
    // non-fatal settings cache reset
  }
}

/**
 * Parse `colab version` output (e.g. `Version: 0.8.1`).
 */
export function parseColabVersionOutput(raw: string): string | null {
  const cleaned = stripAnsi(raw).trim();
  if (!cleaned) return null;
  const match = cleaned.match(/Version:\s*([^\s]+)/i);
  if (match) return match[1].trim();
  const firstLine = cleaned.split(/\r?\n/)[0]?.trim();
  return firstLine || null;
}

/**
 * Parse `colab whoami` stdout/stderr into identity, scopes, expiry, and auth state.
 */
export function parseColabWhoamiOutput(
  raw: string,
  exitCode: number,
): {
  authenticated: boolean;
  email?: string;
  authProvider?: string;
  expiresIn?: string;
  scopes: string[];
  needsRelogin: boolean;
  message: string;
} {
  const cleaned = stripAnsi(raw);
  const emailMatch = cleaned.match(/^Email:\s*(.+)$/im);
  const rawEmail = emailMatch?.[1]?.trim();
  const email = rawEmail && !rawEmail.startsWith('<') ? rawEmail : undefined;
  const providerMatch = cleaned.match(/^Auth provider:\s*(.+)$/im);
  const authProvider = providerMatch?.[1]?.trim() || undefined;
  const expiresMatch = cleaned.match(/^Expires in:\s*(.+)$/im);
  const rawExpires = expiresMatch?.[1]?.trim();
  const expiresIn = rawExpires && !rawExpires.startsWith('<') ? rawExpires : undefined;

  const scopes: string[] = [];
  const scopeLines = cleaned.match(/^\s*-\s+(https?:\/\/\S+|openid|email|profile)$/gim);
  if (scopeLines) {
    for (const line of scopeLines) {
      const s = line.replace(/^\s*-\s+/, '').trim();
      if (s) scopes.push(s);
    }
  }

  const needsRelogin =
    /Enter the authorization code|To authorize colab-cli|EOFError|invalid_grant|invalid_token/i.test(
      cleaned,
    );
  const lines = cleaned
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const message = lines[lines.length - 1] ?? '';

  return {
    authenticated: exitCode === 0 && Boolean(email || authProvider),
    email,
    authProvider,
    expiresIn,
    scopes,
    needsRelogin: exitCode !== 0 && needsRelogin,
    message,
  };
}

/**
 * Parse `colab usage` output into numeric compute-unit balance, hourly burn rate, and active count.
 */
export function parseColabUsageOutput(raw: string): {
  balance: number | null;
  usageRateHourly: number | null;
  activeAssignments: number | null;
} {
  const cleaned = stripAnsi(raw);
  const balanceMatch = cleaned.match(/Current balance:\s*([0-9]+(?:\.[0-9]+)?)/i);
  const rateMatch = cleaned.match(/Usage rate:\s*([0-9]+(?:\.[0-9]+)?)/i);
  const countMatch = cleaned.match(/Active assignments:\s*([0-9]+)/i);

  const balance = balanceMatch ? Number.parseFloat(balanceMatch[1]) : null;
  const usageRateHourly = rateMatch ? Number.parseFloat(rateMatch[1]) : null;
  const activeAssignments = countMatch ? Number.parseInt(countMatch[1], 10) : null;

  return {
    balance: balance !== null && Number.isFinite(balance) ? balance : null,
    usageRateHourly:
      usageRateHourly !== null && Number.isFinite(usageRateHourly) ? usageRateHourly : null,
    activeAssignments:
      activeAssignments !== null && Number.isFinite(activeAssignments) ? activeAssignments : null,
  };
}

/**
 * Parse `colab sessions` output lines into structured `ColabSessionInfo` records,
 * optionally filling `[?]` orphan names from read-only local state files.
 */
export function parseColabSessionsOutput(
  raw: string,
  localNameLookup?: Record<string, string>,
): ColabSessionInfo[] {
  const cleaned = stripAnsi(raw);
  const lineRe =
    /^\[([^\]]+)\]\s+(\S+)\s+\|\s+Hardware:\s*([^|]+?)\s+\|\s+Shape:\s*([^|]+?)\s+\|\s+Variant:\s*([^|\r\n]+?)(?:\s+\|\s+Status:\s*([^\r\n]+?))?\s*$/;

  const sessions: ColabSessionInfo[] = [];
  for (const rawLine of cleaned.split(/\r?\n/)) {
    const line = rawLine.trim();
    const m = line.match(lineRe);
    if (!m) continue;
    const rawName = m[1].trim();
    const endpoint = m[2].trim();
    const resolvedName =
      rawName === '?' && localNameLookup?.[endpoint] ? localNameLookup[endpoint] : rawName;
    sessions.push({
      name: resolvedName,
      endpoint,
      hardware: m[3].trim(),
      shape: m[4].trim(),
      variant: m[5].trim(),
      ...(m[6]?.trim() ? { status: m[6].trim() } : {}),
    });
  }
  return sessions;
}

/**
 * Extract the Google OAuth2 authorization URL emitted by `colab` during remote login.
 */
export function extractColabOAuthUrl(raw: string): string | null {
  const cleaned = stripAnsi(raw);
  const match = cleaned.match(/https:\/\/accounts\.google\.com\/[^\s"'<>]+/i);
  return match ? match[0].trim() : null;
}

/**
 * Read endpoint-to-session-name mappings from `~/.config/colab-cli/sessions.json` and
 * `~/.config/colab-cli/configs/*.json` WITHOUT reading or returning any runtime proxy tokens.
 */
export function readLocalColabSessionNames(homeDir?: string): Record<string, string> {
  const baseDir = path.join(homeDir ?? os.homedir(), '.config', 'colab-cli');
  const candidates: string[] = [path.join(baseDir, 'sessions.json')];
  const configsDir = path.join(baseDir, 'configs');
  try {
    if (fs.existsSync(configsDir)) {
      for (const entry of fs.readdirSync(configsDir)) {
        if (entry.endsWith('.json')) {
          candidates.push(path.join(configsDir, entry));
        }
      }
    }
  } catch {
    // ignore unreadable configs dir
  }

  const lookup: Record<string, string> = {};
  for (const filePath of candidates) {
    try {
      if (!fs.existsSync(filePath)) continue;
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as unknown;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) continue;
      for (const [key, val] of Object.entries(parsed as Record<string, unknown>)) {
        if (!val || typeof val !== 'object' || Array.isArray(val)) continue;
        const obj = val as Record<string, unknown>;
        const endpoint = typeof obj.endpoint === 'string' ? obj.endpoint.trim() : '';
        const name = typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim() : key.trim();
        if (endpoint && name && !lookup[endpoint]) {
          lookup[endpoint] = name;
        }
      }
    } catch {
      // ignore invalid JSON file
    }
  }
  return lookup;
}

/**
 * Find a managed Colab profile matching a Google email address, preferring profiles with
 * stored OS Keyring credentials when duplicates exist.
 */
export function findMatchingColabProfileByEmail(
  profiles: ColabProfile[],
  credentialFlags: Record<string, boolean>,
  email?: string | null,
): ColabProfile | undefined {
  const normalized = email?.trim().toLowerCase();
  if (!normalized) return undefined;
  const matches = profiles.filter((p) => p.email?.trim().toLowerCase() === normalized);
  if (matches.length === 0) return undefined;
  return matches.find((p) => credentialFlags[p.name] === true) ?? matches[0];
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
    source: 'COLAB_CLI',
    operation,
    status,
    detail,
    durationMs,
  };
}

async function runColabExec(
  command: string,
  args: string[],
  options: {
    env: NodeJS.ProcessEnv;
    timeoutMs: number;
    operation: string;
    detail?: string;
    onAudit?: AuditSink;
  },
): Promise<{ stdout: string; stderr: string; exitCode: number }> {
  const auditId = crypto.randomUUID();
  const startedAt = Date.now();
  const shell = process.platform === 'win32' && /\.(cmd|bat)$/i.test(command);
  options.onAudit?.(makeAudit(options.operation, 'running', options.detail, undefined, auditId));

  try {
    const { stdout, stderr } = await execFileAsync(command, args, {
      env: options.env,
      timeout: options.timeoutMs,
      maxBuffer: 4 * 1024 * 1024,
      windowsHide: true,
      shell,
    });
    options.onAudit?.(
      makeAudit(options.operation, 'ok', options.detail, Date.now() - startedAt, auditId),
    );
    return { stdout: stdout ?? '', stderr: stderr ?? '', exitCode: 0 };
  } catch (err) {
    const e = err as {
      code?: unknown;
      stdout?: unknown;
      stderr?: unknown;
      message?: string;
    };
    const stdout = typeof e.stdout === 'string' ? e.stdout : '';
    const stderr = typeof e.stderr === 'string' ? e.stderr : '';
    const exitCode = typeof e.code === 'number' ? e.code : 1;
    const errDetail = stripAnsi(stderr || stdout || e.message || 'colab command failed')
      .trim()
      .slice(0, 400);
    options.onAudit?.(
      makeAudit(options.operation, 'error', errDetail, Date.now() - startedAt, auditId),
    );
    return { stdout, stderr, exitCode };
  }
}

/**
 * Run a non-interactive read-only `colab` command with stdin closed (`/dev/null`) so
 * unauthenticated profiles fail immediately instead of blocking on OAuth input prompts.
 */
function runColabReadOnly(
  colabPath: string,
  args: string[],
  options: {
    env: NodeJS.ProcessEnv;
    timeoutMs: number;
    operation: string;
    detail?: string;
    onAudit?: AuditSink;
  },
): Promise<{ stdout: string; stderr: string; exitCode: number }> {
  const auditId = crypto.randomUUID();
  const startedAt = Date.now();
  const shell = process.platform === 'win32' && /\.(cmd|bat)$/i.test(colabPath);
  options.onAudit?.(makeAudit(options.operation, 'running', options.detail, undefined, auditId));

  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let settled = false;

    const finish = (exitCode: number, errMsg?: string) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      if (exitCode === 0) {
        options.onAudit?.(
          makeAudit(options.operation, 'ok', options.detail, Date.now() - startedAt, auditId),
        );
      } else {
        const detail = stripAnsi(errMsg || stderr || stdout || `exit=${exitCode}`)
          .trim()
          .slice(0, 400);
        options.onAudit?.(
          makeAudit(options.operation, 'error', detail, Date.now() - startedAt, auditId),
        );
      }
      resolve({ stdout, stderr, exitCode });
    };

    const child = spawn(colabPath, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: options.env,
      windowsHide: true,
      shell,
    });

    const timer = setTimeout(() => {
      try {
        child.kill('SIGTERM');
      } catch {
        // ignore kill error
      }
      finish(124, `Timed out after ${Math.round(options.timeoutMs / 1000)}s`);
    }, options.timeoutMs);

    child.stdout.on('data', (chunk: Buffer) => {
      stdout = (stdout + chunk.toString('utf8')).slice(-MAX_OUTPUT_CHARS);
    });
    child.stderr.on('data', (chunk: Buffer) => {
      stderr = (stderr + chunk.toString('utf8')).slice(-MAX_OUTPUT_CHARS);
    });
    child.on('error', (err) => finish(1, err.message));
    child.on('close', (code) => finish(code ?? 1));
  });
}

/**
 * Query `colab version` directly.
 */
export async function getColabVersion(colabPath: string): Promise<string | null> {
  const res = await runColabExec(colabPath, ['version'], {
    env: buildBaseEnv({ PYTHONUNBUFFERED: '1' }),
    timeoutMs: 8000,
    operation: 'colab version',
  });
  if (res.exitCode !== 0 && !res.stdout.trim()) return null;
  return parseColabVersionOutput(`${res.stdout}\n${res.stderr}`);
}

/**
 * Check OS Keyring credential presence for the global system slot and all named profiles
 * in a single Python invocation (never outputs or reads tokens into Node memory).
 */
export async function checkColabCredentialsPresence(
  pythonPath: string,
  helperDir: string,
  profileNames: string[],
  onAudit?: AuditSink,
): Promise<{ systemHasCredential: boolean; profiles: Record<string, boolean> }> {
  const helperPath = ensureColabKeyringHelper(helperDir);
  const safeNames = profileNames.filter((n) => PROFILE_NAME_RE.test(n));
  const res = await runColabExec(
    pythonPath,
    [helperPath, '--action', 'has-many', '--profiles', safeNames.join(',')],
    {
      env: buildBaseEnv({ PYTHONUNBUFFERED: '1' }),
      timeoutMs: 15000,
      operation: 'colab keyring check',
      detail: `${safeNames.length} profile(s)`,
      onAudit,
    },
  );
  if (res.exitCode !== 0) {
    return { systemHasCredential: false, profiles: {} };
  }
  try {
    const parsed = JSON.parse(res.stdout.trim()) as {
      system?: unknown;
      profiles?: Record<string, unknown>;
    };
    const profiles: Record<string, boolean> = {};
    if (parsed.profiles && typeof parsed.profiles === 'object') {
      for (const [k, v] of Object.entries(parsed.profiles)) {
        profiles[k] = Boolean(v);
      }
    }
    return {
      systemHasCredential: Boolean(parsed.system),
      profiles,
    };
  } catch {
    return { systemHasCredential: false, profiles: {} };
  }
}

/**
 * Copy the active global `google-colab-cli` Keyring credential into a managed profile slot
 * inside the OS Keyring (never writes plaintext to disk or stdout).
 */
export async function adoptSystemColabCredential(
  pythonPath: string,
  helperDir: string,
  profileName: string,
  onAudit?: AuditSink,
): Promise<void> {
  const validated = validateColabProfileName(profileName);
  const helperPath = ensureColabKeyringHelper(helperDir);
  const res = await runColabExec(
    pythonPath,
    [helperPath, '--action', 'adopt', '--profile', validated],
    {
      env: buildBaseEnv({ PYTHONUNBUFFERED: '1' }),
      timeoutMs: 15000,
      operation: 'colab keyring adopt',
      detail: validated,
      onAudit,
    },
  );
  if (res.exitCode !== 0) {
    throw new Error(
      stripAnsi(res.stderr || res.stdout).trim() ||
        `Failed to adopt system Colab credential into "${validated}"`,
    );
  }
}

/**
 * Switch the global active `google-colab-cli` Keyring credential to `profileName`,
 * backing up `backupProfileName` first if provided.
 */
export async function activateColabProfileCredential(
  pythonPath: string,
  helperDir: string,
  profileName: string,
  backupProfileName?: string | null,
  homeDir?: string,
  onAudit?: AuditSink,
): Promise<void> {
  const validated = validateColabProfileName(profileName);
  const helperPath = ensureColabKeyringHelper(helperDir);
  const args = [helperPath, '--action', 'activate', '--profile', validated];
  if (backupProfileName && PROFILE_NAME_RE.test(backupProfileName) && backupProfileName !== validated) {
    args.push('--backup-profile', backupProfileName);
  }
  const res = await runColabExec(pythonPath, args, {
    env: buildBaseEnv({ PYTHONUNBUFFERED: '1' }),
    timeoutMs: 15000,
    operation: 'colab keyring activate',
    detail: validated,
    onAudit,
  });
  if (res.exitCode !== 0) {
    throw new Error(
      stripAnsi(res.stderr || res.stdout).trim() ||
        `Failed to activate Colab profile "${validated}"`,
    );
  }
  resetColabApiCapabilityCache(homeDir);
}

/**
 * Delete a managed profile credential from the OS Keyring.
 */
export async function deleteColabProfileCredential(
  pythonPath: string,
  helperDir: string,
  profileName: string,
  options?: { alsoSystem?: boolean },
  onAudit?: AuditSink,
): Promise<void> {
  const validated = validateColabProfileName(profileName);
  const helperPath = ensureColabKeyringHelper(helperDir);
  const args = [helperPath, '--action', 'delete', '--profile', validated];
  if (options?.alsoSystem) {
    args.push('--also-system');
  }
  const res = await runColabExec(pythonPath, args, {
    env: buildBaseEnv({ PYTHONUNBUFFERED: '1' }),
    timeoutMs: 15000,
    operation: 'colab keyring delete',
    detail: validated,
    onAudit,
  });
  if (res.exitCode !== 0) {
    throw new Error(
      stripAnsi(res.stderr || res.stdout).trim() ||
        `Failed to delete Colab credential for "${validated}"`,
    );
  }
}

/**
 * Probe the currently active global Colab CLI identity without altering profile state.
 */
export async function probeSystemColabWhoami(
  colabPath: string,
  onAudit?: AuditSink,
): Promise<{ authenticated: boolean; email?: string; message: string }> {
  const res = await runColabReadOnly(colabPath, ['--auth=oauth2', 'whoami'], {
    env: buildBaseEnv({ PYTHONUNBUFFERED: '1' }),
    timeoutMs: 25000,
    operation: 'colab whoami (system)',
    onAudit,
  });
  const parsed = parseColabWhoamiOutput(`${res.stdout}\n${res.stderr}`, res.exitCode);
  return {
    authenticated: parsed.authenticated,
    email: parsed.email,
    message: parsed.message,
  };
}

/**
 * Read-only query of a single managed Colab profile: checks OS Keyring presence, verifies
 * identity (`colab whoami`), and fetches compute-unit balance (`colab usage`) + running
 * sessions (`colab sessions`) in isolated `--config` mode without touching the active slot.
 */
export async function queryColabProfile(options: {
  colabPath: string;
  pythonPath: string;
  helperDir: string;
  profileName: string;
  homeDir?: string;
  onAudit?: AuditSink;
}): Promise<ColabProfileQueryResult> {
  const validated = validateColabProfileName(options.profileName);
  const checkedAt = new Date().toISOString();
  const helperPath = ensureColabKeyringHelper(options.helperDir);

  const hasRes = await runColabExec(
    options.pythonPath,
    [helperPath, '--action', 'has', '--profile', validated],
    {
      env: buildBaseEnv({ PYTHONUNBUFFERED: '1' }),
      timeoutMs: 10000,
      operation: 'colab keyring has',
      detail: validated,
    },
  );
  let hasCredential = false;
  if (hasRes.exitCode === 0) {
    try {
      hasCredential = Boolean((JSON.parse(hasRes.stdout.trim()) as { has?: unknown }).has);
    } catch {
      hasCredential = false;
    }
  }
  if (!hasCredential) {
    return {
      authenticated: false,
      hasCredential: false,
      sessions: [],
      checkedAt,
      error: 'No stored credential for this profile. Please sign in first.',
    };
  }

  const profileDir = getColabProfileDir(validated, options.homeDir);
  fs.mkdirSync(profileDir, { recursive: true });
  const configPath = getColabProfileConfigPath(validated, options.homeDir);
  const env = buildColabProfileEnv(options.helperDir, validated);

  const whoamiRes = await runColabReadOnly(
    options.colabPath,
    ['--auth=oauth2', '--config', configPath, 'whoami'],
    {
      env,
      timeoutMs: 30000,
      operation: 'colab whoami',
      detail: validated,
      onAudit: options.onAudit,
    },
  );
  const whoami = parseColabWhoamiOutput(
    `${whoamiRes.stdout}\n${whoamiRes.stderr}`,
    whoamiRes.exitCode,
  );
  if (!whoami.authenticated) {
    return {
      authenticated: false,
      hasCredential: true,
      email: whoami.email,
      authProvider: whoami.authProvider,
      expiresIn: whoami.expiresIn,
      scopes: whoami.scopes,
      sessions: [],
      checkedAt: new Date().toISOString(),
      error: whoami.message || 'Authentication failed or expired; please re-login.',
    };
  }

  const [usageRes, sessionsRes] = await Promise.all([
    runColabReadOnly(options.colabPath, ['--auth=oauth2', '--config', configPath, 'usage'], {
      env,
      timeoutMs: 30000,
      operation: 'colab usage',
      detail: validated,
      onAudit: options.onAudit,
    }),
    runColabReadOnly(options.colabPath, ['--auth=oauth2', '--config', configPath, 'sessions'], {
      env,
      timeoutMs: 30000,
      operation: 'colab sessions',
      detail: validated,
      onAudit: options.onAudit,
    }),
  ]);

  const usage = parseColabUsageOutput(`${usageRes.stdout}\n${usageRes.stderr}`);
  const localNames = readLocalColabSessionNames(options.homeDir);
  const sessions = parseColabSessionsOutput(
    `${sessionsRes.stdout}\n${sessionsRes.stderr}`,
    localNames,
  );

  const partialErrors: string[] = [];
  if (usageRes.exitCode !== 0 && usage.balance === null) {
    partialErrors.push(stripAnsi(usageRes.stderr || usageRes.stdout).trim() || 'usage query failed');
  }
  if (sessionsRes.exitCode !== 0) {
    partialErrors.push(
      stripAnsi(sessionsRes.stderr || sessionsRes.stdout).trim() || 'sessions query failed',
    );
  }

  return {
    authenticated: true,
    hasCredential: true,
    email: whoami.email,
    authProvider: whoami.authProvider,
    expiresIn: whoami.expiresIn,
    scopes: whoami.scopes,
    balance: usage.balance,
    usageRateHourly: usage.usageRateHourly,
    activeAssignments: usage.activeAssignments ?? sessions.length,
    sessions,
    checkedAt: new Date().toISOString(),
    ...(partialErrors.length > 0 ? { error: partialErrors.join(' | ').slice(0, 300) } : {}),
  };
}

/**
 * Stop a specific running Colab session on behalf of `profileName` (explicit user action only).
 */
export async function stopColabProfileSession(options: {
  colabPath: string;
  helperDir: string;
  profileName: string;
  endpointOrName: string;
  homeDir?: string;
  onAudit?: AuditSink;
}): Promise<string> {
  const validatedProfile = validateColabProfileName(options.profileName);
  const target = options.endpointOrName.trim();
  if (!target || target.startsWith('-') || /\s/.test(target)) {
    throw new Error(`Invalid Colab session identifier "${target}"`);
  }
  const profileDir = getColabProfileDir(validatedProfile, options.homeDir);
  fs.mkdirSync(profileDir, { recursive: true });
  const configPath = getColabProfileConfigPath(validatedProfile, options.homeDir);
  const env = buildColabProfileEnv(options.helperDir, validatedProfile);

  const res = await runColabReadOnly(
    options.colabPath,
    ['--auth=oauth2', '--config', configPath, 'stop', '-s', target],
    {
      env,
      timeoutMs: 60000,
      operation: 'colab stop',
      detail: `${validatedProfile} -> ${target}`,
      onAudit: options.onAudit,
    },
  );
  const combined = stripAnsi(`${res.stdout}\n${res.stderr}`).trim();
  if (res.exitCode !== 0) {
    throw new Error(combined || `colab stop -s ${target} failed`);
  }
  return combined;
}

/**
 * Interactive remote copy-paste OAuth2 sign-in session for an isolated Colab profile.
 * Invokes `colab --auth=oauth2 --config <profileConfig> whoami` with `ProfileKeyring`,
 * extracts the Google authorization URL, accepts the pasted auth code on stdin, and supports cancellation.
 */
export class ColabLoginSession {
  private readonly colabPath: string;
  private readonly helperDir: string;
  private readonly input: ColabLoginInput;
  private readonly homeDir?: string;
  private readonly onAudit?: AuditSink;
  private child: ChildProcessWithoutNullStreams | null = null;
  private cancelled = false;
  private output = '';
  private detectedUrl: string | null = null;

  constructor(options: {
    colabPath: string;
    helperDir: string;
    input: ColabLoginInput;
    homeDir?: string;
    onAudit?: AuditSink;
  }) {
    this.colabPath = options.colabPath;
    this.helperDir = options.helperDir;
    this.input = options.input;
    this.homeDir = options.homeDir;
    this.onAudit = options.onAudit;
  }

  start(handlers: {
    onOutput: (fullOutput: string) => void;
    onUrl: (url: string) => void;
  }): Promise<{ email?: string }> {
    const profileName = validateColabProfileName(this.input.profile);
    const profileDir = getColabProfileDir(profileName, this.homeDir);
    fs.mkdirSync(profileDir, { recursive: true });
    const configPath = getColabProfileConfigPath(profileName, this.homeDir);
    const env = buildColabProfileEnv(this.helperDir, profileName);

    const auditId = crypto.randomUUID();
    const startedAt = Date.now();
    this.onAudit?.(makeAudit('colab oauth2 login', 'running', profileName, undefined, auditId));

    return new Promise((resolve, reject) => {
      const child = spawn(
        this.colabPath,
        ['--auth=oauth2', '--config', configPath, 'whoami'],
        {
          stdio: ['pipe', 'pipe', 'pipe'],
          env,
          windowsHide: true,
          shell: process.platform === 'win32' && /\.(cmd|bat)$/i.test(this.colabPath),
        },
      );
      this.child = child;

      const handleChunk = (chunk: Buffer) => {
        const clean = stripAnsi(chunk.toString('utf8'));
        if (!clean) return;
        this.output = (this.output + clean).slice(-MAX_OUTPUT_CHARS);
        handlers.onOutput(this.output);
        if (!this.detectedUrl) {
          const url = extractColabOAuthUrl(this.output);
          if (url) {
            this.detectedUrl = url;
            handlers.onUrl(url);
          }
        }
      };

      child.stdout.on('data', handleChunk);
      child.stderr.on('data', handleChunk);

      child.on('error', (err) => {
        this.child = null;
        this.onAudit?.(
          makeAudit('colab oauth2 login', 'error', err.message, Date.now() - startedAt, auditId),
        );
        reject(err);
      });

      child.on('exit', (code, signal) => {
        this.child = null;
        if (this.cancelled) {
          this.onAudit?.(
            makeAudit(
              'colab oauth2 login',
              'error',
              'Cancelled by user',
              Date.now() - startedAt,
              auditId,
            ),
          );
          reject(new Error('Cancelled by user'));
          return;
        }
        const parsed = parseColabWhoamiOutput(this.output, code ?? 1);
        if (code === 0 && parsed.authenticated) {
          this.onAudit?.(
            makeAudit(
              'colab oauth2 login',
              'ok',
              `${profileName}${parsed.email ? ` (${parsed.email})` : ''}`,
              Date.now() - startedAt,
              auditId,
            ),
          );
          resolve({ email: parsed.email });
          return;
        }
        const tail = this.output
          .split(/\r?\n/)
          .map((s) => s.trim())
          .filter(Boolean)
          .slice(-3)
          .join(' | ');
        const msg =
          tail || `colab login exited (code=${code ?? 'null'}, signal=${signal ?? 'none'})`;
        this.onAudit?.(
          makeAudit('colab oauth2 login', 'error', msg, Date.now() - startedAt, auditId),
        );
        reject(new Error(msg));
      });
    });
  }

  submitCode(code: string): void {
    const child = this.child;
    if (!child || child.killed || !child.stdin.writable) {
      throw new Error('Colab login session is not accepting an authorization code');
    }
    const cleaned = code.trim();
    if (!cleaned) {
      throw new Error('Authorization code cannot be empty');
    }
    child.stdin.write(`${cleaned}\n`);
  }

  cancel(): void {
    this.cancelled = true;
    const child = this.child;
    if (!child || child.killed) return;
    try {
      child.kill('SIGTERM');
    } catch {
      // ignore kill error
    }
    setTimeout(() => {
      if (!child.killed) {
        try {
          child.kill('SIGKILL');
        } catch {
          // ignore kill error
        }
      }
    }, 1500).unref();
  }
}
