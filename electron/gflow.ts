import { ChildProcessWithoutNullStreams, execFile, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import { promisify } from 'node:util';
import type {
  AuditEntry,
  GflowCreditsEntry,
  GflowLoginInput,
  GflowProfile,
  GflowProfileVerification,
} from '../shared/types';
import { buildBaseEnv, getCliVersion, resolveCliBinary } from './acp/binary';

const execFileAsync = promisify(execFile);

export type AuditSink = (entry: AuditEntry) => void;

const ANSI_ESCAPE_RE = /\x1B(?:[@-Z\\-_]|\[[0-?]*[ -/]*[@-~])/g;
const PROFILE_NAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;
const MAX_OUTPUT_CHARS = 12000;

export function stripAnsi(text: string): string {
  return text.replace(ANSI_ESCAPE_RE, '');
}

/**
 * Validate a `gflow` profile name so only safe CLI profile identifiers are accepted.
 */
export function validateGflowProfileName(rawName: string): string {
  const trimmed = rawName.trim();
  if (!PROFILE_NAME_RE.test(trimmed)) {
    throw new Error(
      `Invalid gflow profile name "${trimmed}": must start with a letter or digit and contain only letters, digits, ".", "_", or "-"`,
    );
  }
  return trimmed;
}

/**
 * Resolve the `gflow` CLI binary across overrides, standard user/Homebrew bin directories, and PATH.
 */
export function resolveGflowBinary(overridePath?: string): string | null {
  return resolveCliBinary({
    binaryNames:
      process.platform === 'win32'
        ? ['gflow.exe', 'gflow.cmd', 'gflow.bat', 'gflow']
        : ['gflow'],
    overridePath,
  });
}

/**
 * Query `gflow --version` directly without invoking a shell.
 */
export async function getGflowVersion(gflowPath: string): Promise<string | null> {
  const raw = await getCliVersion(gflowPath);
  if (!raw) return null;
  return raw.replace(/^gflow,\s*version\s+/i, '').trim() || raw;
}

/**
 * Parse `gflow auth list --json` stdout into normalized `GflowProfile` records,
 * placing the default profile first and sorting remaining profiles alphabetically.
 */
export function parseGflowAuthListJson(rawStdout: string): GflowProfile[] {
  const cleaned = stripAnsi(rawStdout).trim();
  if (!cleaned) return [];

  const start = cleaned.indexOf('[');
  const end = cleaned.lastIndexOf(']');
  if (start === -1 || end <= start) return [];

  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned.slice(start, end + 1));
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];

  const profiles: GflowProfile[] = [];
  for (const item of parsed) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const obj = item as Record<string, unknown>;
    const name = typeof obj.name === 'string' ? obj.name.trim() : '';
    if (!name) continue;
    const googleAccount =
      typeof obj.google_account === 'string' && obj.google_account.trim()
        ? obj.google_account.trim()
        : undefined;
    const lastUsedAt =
      typeof obj.last_used_at === 'string' && obj.last_used_at.trim()
        ? obj.last_used_at.trim()
        : undefined;
    const profileDir =
      typeof obj.profile_dir === 'string' && obj.profile_dir.trim()
        ? obj.profile_dir.trim()
        : undefined;

    profiles.push({
      name,
      googleAccount,
      isDefault: Boolean(obj.is_default),
      cookiesPresent: Boolean(obj.cookies_present),
      lastUsedAt,
      profileDir,
    });
  }

  return profiles.sort((a, b) => {
    if (a.isDefault !== b.isDefault) return a.isDefault ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
}

/**
 * Parse output from `gflow auth status --profile <name>` into verification status,
 * optional verified email, and a concise single-line summary.
 */
export function parseGflowAuthStatusOutput(
  rawOutput: string,
  exitCode: number,
): { verified: boolean; account?: string; message: string } {
  const cleaned = stripAnsi(rawOutput);
  const emailMatch = cleaned.match(/Flow session verified as\s+([^\s,;]+@[^\s,;]+)/i);
  const account = emailMatch ? emailMatch[1].trim() : undefined;
  const lines = cleaned
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const message = lines[lines.length - 1] ?? '';
  return {
    verified: exitCode === 0,
    account,
    message,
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
    // fall through to multi-line scan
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

  let fallbackObj: Record<string, unknown> | null = null;
  let preferredObj: Record<string, unknown> | null = null;

  for (const startPos of Array.from(candidateStarts).sort((a, b) => a - b)) {
    try {
      const parsed: unknown = JSON.parse(cleaned.slice(startPos, lastBrace + 1));
      if (!isPlainObject(parsed)) continue;
      fallbackObj = parsed;
      if ('profiles' in parsed || 'credits' in parsed || 'profile' in parsed) {
        preferredObj = parsed;
      }
    } catch {
      // ignore non-matching slice
    }
  }

  return preferredObj ?? fallbackObj;
}

function normalizeCreditsEntry(
  obj: Record<string, unknown>,
  fallbackProfile?: string,
): GflowCreditsEntry | null {
  const rawProfile = typeof obj.profile === 'string' ? obj.profile.trim() : '';
  const profile = rawProfile || fallbackProfile?.trim() || '';
  if (!profile) return null;

  const status: 'ok' | 'error' = obj.status === 'ok' ? 'ok' : 'error';
  const authenticated = Boolean(obj.authenticated);
  const email =
    typeof obj.email === 'string' && obj.email.trim() ? obj.email.trim() : undefined;
  const credits =
    typeof obj.credits === 'number' && Number.isFinite(obj.credits) ? obj.credits : null;
  const subscriptionCredits =
    typeof obj.subscription_credits === 'number' && Number.isFinite(obj.subscription_credits)
      ? obj.subscription_credits
      : null;

  const tierCandidates = [obj.user_paygate_tier, obj.service_tier, obj.sku];
  const tier =
    tierCandidates.find((v): v is string => typeof v === 'string' && v.trim().length > 0)?.trim() ??
    null;

  const error =
    typeof obj.error === 'string' && obj.error.trim() ? obj.error.trim() : undefined;

  return {
    profile,
    status,
    authenticated,
    email,
    credits,
    subscriptionCredits,
    tier,
    error,
  };
}

/**
 * Parse `gflow credits user --json` stdout into a normalized `GflowCreditsEntry`.
 */
export function parseGflowCreditsUserJson(
  rawStdout: string,
  fallbackProfile?: string,
): GflowCreditsEntry | null {
  const obj = extractJsonObject(rawStdout);
  if (!obj) return null;
  return normalizeCreditsEntry(obj, fallbackProfile);
}

/**
 * Parse `gflow credits list --json` stdout into per-profile entries and optional total credits.
 */
export function parseGflowCreditsListJson(rawStdout: string): {
  entries: GflowCreditsEntry[];
  totalCredits: number | null;
} {
  const obj = extractJsonObject(rawStdout);
  if (!obj || !Array.isArray(obj.profiles)) {
    return { entries: [], totalCredits: null };
  }

  const entries: GflowCreditsEntry[] = [];
  for (const item of obj.profiles) {
    if (!isPlainObject(item)) continue;
    const entry = normalizeCreditsEntry(item);
    if (entry) entries.push(entry);
  }

  let totalCredits: number | null =
    typeof obj.total_credits === 'number' && Number.isFinite(obj.total_credits)
      ? obj.total_credits
      : null;

  if (totalCredits === null) {
    const numeric = entries.map((e) => e.credits).filter((c): c is number => c !== null);
    if (numeric.length > 0) {
      totalCredits = numeric.reduce((sum, val) => sum + val, 0);
    }
  }

  return { entries, totalCredits };
}

/**
 * Find a `gflow` profile matching the target Google email address, preferring profiles
 * with an existing cookie session when duplicates exist.
 */
export function findMatchingGflowProfileByEmail(
  profiles: GflowProfile[],
  email?: string | null,
): GflowProfile | undefined {
  const normalized = email?.trim().toLowerCase();
  if (!normalized) return undefined;
  const matches = profiles.filter(
    (p) => p.googleAccount?.trim().toLowerCase() === normalized,
  );
  if (matches.length === 0) return undefined;
  return matches.find((p) => p.cookiesPresent) ?? matches[0];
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
    source: 'GFLOW_CLI',
    operation,
    status,
    detail,
    durationMs,
  };
}

function gflowExecOptions(timeout: number) {
  return {
    env: buildBaseEnv(),
    timeout,
    maxBuffer: 4 * 1024 * 1024,
    windowsHide: true,
  };
}

async function runGflowCommand(
  gflowPath: string,
  args: string[],
  timeoutMs: number,
  operation: string,
  detail: string | undefined,
  onAudit?: AuditSink,
): Promise<{ stdout: string; stderr: string; exitCode: number }> {
  const auditId = crypto.randomUUID();
  const startedAt = Date.now();
  const shell = process.platform === 'win32' && /\.(cmd|bat)$/i.test(gflowPath);
  onAudit?.(makeAudit(operation, 'running', detail, undefined, auditId));

  try {
    const { stdout, stderr } = await execFileAsync(gflowPath, args, {
      ...gflowExecOptions(timeoutMs),
      shell,
    });
    onAudit?.(makeAudit(operation, 'ok', detail, Date.now() - startedAt, auditId));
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
    const errDetail = stripAnsi(stderr || stdout || e.message || 'gflow command failed').trim();
    onAudit?.(makeAudit(operation, 'error', errDetail, Date.now() - startedAt, auditId));
    return { stdout, stderr, exitCode };
  }
}

/**
 * List all configured `gflow` profiles via `gflow auth list --json`.
 */
export async function listGflowProfiles(
  gflowPath: string,
  onAudit?: AuditSink,
): Promise<GflowProfile[]> {
  const res = await runGflowCommand(
    gflowPath,
    ['auth', 'list', '--json'],
    15000,
    'gflow auth list --json',
    undefined,
    onAudit,
  );
  if (res.exitCode !== 0 && !res.stdout.trim()) {
    throw new Error(stripAnsi(res.stderr).trim() || 'gflow auth list failed');
  }
  return parseGflowAuthListJson(res.stdout);
}

/**
 * Set the active default `gflow` profile via `gflow auth use <name>`.
 */
export async function useGflowProfile(
  gflowPath: string,
  profileName: string,
  onAudit?: AuditSink,
): Promise<void> {
  const validated = validateGflowProfileName(profileName);
  const res = await runGflowCommand(
    gflowPath,
    ['auth', 'use', validated],
    15000,
    'gflow auth use',
    validated,
    onAudit,
  );
  if (res.exitCode !== 0) {
    throw new Error(
      stripAnsi(res.stderr || res.stdout).trim() || `gflow auth use ${validated} failed`,
    );
  }
}

/**
 * Probe whether a `gflow` profile session is currently accepted by Flow via `gflow auth status`.
 */
export async function checkGflowProfileStatus(
  gflowPath: string,
  profileName: string,
  onAudit?: AuditSink,
): Promise<GflowProfileVerification> {
  const validated = validateGflowProfileName(profileName);
  const res = await runGflowCommand(
    gflowPath,
    ['auth', 'status', '--profile', validated],
    130000,
    'gflow auth status',
    validated,
    onAudit,
  );
  const parsed = parseGflowAuthStatusOutput(`${res.stdout}\n${res.stderr}`, res.exitCode);
  return {
    verified: parsed.verified,
    account: parsed.account,
    message: parsed.message,
    checkedAt: new Date().toISOString(),
  };
}

/**
 * Headlessly renew one or all `gflow` profiles via `gflow auth renew`.
 */
export async function renewGflowProfiles(
  gflowPath: string,
  options: { profile?: string; all?: boolean; onAudit?: AuditSink },
): Promise<{ ok: boolean; output: string }> {
  const args = ['auth', 'renew'];
  let detail = '--all';
  if (options.all || !options.profile) {
    args.push('--all');
  } else {
    const validated = validateGflowProfileName(options.profile);
    args.push('--profile', validated);
    detail = validated;
  }
  args.push('--json');

  const res = await runGflowCommand(
    gflowPath,
    args,
    180000,
    'gflow auth renew',
    detail,
    options.onAudit,
  );
  const output = stripAnsi(`${res.stdout}\n${res.stderr}`).trim();
  return { ok: res.exitCode === 0, output };
}

/**
 * Fetch remaining Google Flow credit balance for a single profile via `gflow credits user --json`.
 */
export async function getGflowProfileCredits(
  gflowPath: string,
  profileName: string,
  onAudit?: AuditSink,
): Promise<GflowCreditsEntry> {
  const validated = validateGflowProfileName(profileName);
  const res = await runGflowCommand(
    gflowPath,
    ['credits', 'user', '--profile', validated, '--json'],
    60000,
    'gflow credits user',
    validated,
    onAudit,
  );
  const entry = parseGflowCreditsUserJson(res.stdout, validated);
  if (!entry) {
    throw new Error(
      stripAnsi(res.stderr || res.stdout).trim() || `gflow credits user ${validated} failed`,
    );
  }
  return entry;
}

/**
 * Fetch remaining Google Flow credit balances across all saved profiles via `gflow credits list --json`.
 */
export async function listGflowCredits(
  gflowPath: string,
  onAudit?: AuditSink,
): Promise<{ entries: GflowCreditsEntry[]; totalCredits: number | null }> {
  const res = await runGflowCommand(
    gflowPath,
    ['credits', 'list', '--json'],
    180000,
    'gflow credits list --json',
    undefined,
    onAudit,
  );
  const parsed = parseGflowCreditsListJson(res.stdout);
  if (parsed.entries.length === 0 && res.exitCode !== 0) {
    throw new Error(stripAnsi(res.stderr || res.stdout).trim() || 'gflow credits list failed');
  }
  return parsed;
}

/**
 * Sign out and remove a saved `gflow` profile session via `gflow auth logout --yes`.
 */
export async function logoutGflowProfile(
  gflowPath: string,
  profileName: string,
  onAudit?: AuditSink,
): Promise<void> {
  const validated = validateGflowProfileName(profileName);
  const res = await runGflowCommand(
    gflowPath,
    ['auth', 'logout', '--profile', validated, '--yes'],
    15000,
    'gflow auth logout',
    validated,
    onAudit,
  );
  if (res.exitCode !== 0) {
    throw new Error(
      stripAnsi(res.stderr || res.stdout).trim() || `gflow auth logout ${validated} failed`,
    );
  }
}

/**
 * Interactive `gflow auth login` session streaming stdout/stderr output cleanly with cancellation.
 */
export class GflowLoginSession {
  private readonly gflowPath: string;
  private readonly input: GflowLoginInput;
  private readonly onAudit?: AuditSink;
  private child: ChildProcessWithoutNullStreams | null = null;
  private cancelled = false;
  private output = '';

  constructor(options: { gflowPath: string; input: GflowLoginInput; onAudit?: AuditSink }) {
    this.gflowPath = options.gflowPath;
    this.input = options.input;
    this.onAudit = options.onAudit;
  }

  start(handlers: { onOutput: (fullOutput: string) => void }): Promise<void> {
    const profileName = validateGflowProfileName(this.input.profile);
    const args = ['auth', 'login', '--profile', profileName];
    if (this.input.browser && ['auto', 'chrome', 'internal'].includes(this.input.browser)) {
      args.push('--browser', this.input.browser);
    }
    const emailAssertion = this.input.account?.trim();
    if (emailAssertion) {
      args.push('--account', emailAssertion);
    }

    const auditId = crypto.randomUUID();
    const startedAt = Date.now();
    this.onAudit?.(makeAudit('gflow auth login', 'running', profileName, undefined, auditId));

    return new Promise((resolve, reject) => {
      const child = spawn(this.gflowPath, args, {
        stdio: ['pipe', 'pipe', 'pipe'],
        env: buildBaseEnv(),
        windowsHide: true,
        shell: process.platform === 'win32' && /\.(cmd|bat)$/i.test(this.gflowPath),
      });
      this.child = child;
      try {
        child.stdin.end();
      } catch {
        // ignore stdin close failures
      }

      const handleChunk = (chunk: Buffer) => {
        const clean = stripAnsi(chunk.toString('utf8'));
        if (!clean) return;
        this.output = (this.output + clean).slice(-MAX_OUTPUT_CHARS);
        handlers.onOutput(this.output);
      };

      child.stdout.on('data', handleChunk);
      child.stderr.on('data', handleChunk);

      child.on('error', (err) => {
        this.child = null;
        this.onAudit?.(
          makeAudit('gflow auth login', 'error', err.message, Date.now() - startedAt, auditId),
        );
        reject(err);
      });

      child.on('exit', (code, signal) => {
        this.child = null;
        if (this.cancelled) {
          this.onAudit?.(
            makeAudit(
              'gflow auth login',
              'error',
              'Cancelled by user',
              Date.now() - startedAt,
              auditId,
            ),
          );
          reject(new Error('Cancelled by user'));
          return;
        }
        if (code === 0) {
          this.onAudit?.(
            makeAudit('gflow auth login', 'ok', profileName, Date.now() - startedAt, auditId),
          );
          resolve();
          return;
        }
        const tail = this.output
          .split(/\r?\n/)
          .map((s) => s.trim())
          .filter(Boolean)
          .slice(-3)
          .join(' | ');
        const msg =
          tail || `gflow auth login exited (code=${code ?? 'null'}, signal=${signal ?? 'none'})`;
        this.onAudit?.(
          makeAudit('gflow auth login', 'error', msg, Date.now() - startedAt, auditId),
        );
        reject(new Error(msg));
      });
    });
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
