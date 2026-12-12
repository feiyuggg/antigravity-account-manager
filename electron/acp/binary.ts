import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const STANDARD_PATHS = ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin'];

const PREFERRED_RUNTIME_BIN_CANDIDATES = [
  '/opt/homebrew/opt/node@24/bin',
  '/opt/homebrew/opt/node@22/bin',
  '/opt/homebrew/opt/node/bin',
  '/usr/local/opt/node@24/bin',
  '/usr/local/opt/node@22/bin',
  '/usr/local/opt/node/bin',
];

/**
 * Return existing modern Homebrew Node bin directories in priority order on Unix
 * so detached hook scripts pick Node 22+ instead of legacy `/usr/local/bin/node`.
 */
export function getPreferredRuntimeBinDirs(): string[] {
  if (process.platform === 'win32') {
    return [];
  }
  return PREFERRED_RUNTIME_BIN_CANDIDATES.filter((dir) => {
    try {
      return fs.statSync(dir).isDirectory();
    } catch {
      return false;
    }
  });
}

const CA_FILE_ENV_KEYS = [
  'SSL_CERT_FILE',
  'REQUESTS_CA_BUNDLE',
  'CURL_CA_BUNDLE',
  'NODE_EXTRA_CA_CERTS',
  'AWS_CA_BUNDLE',
  'GIT_SSL_CAINFO',
  'GRPC_DEFAULT_SSL_ROOTS_FILE_PATH',
  'PIP_CERT',
  'npm_config_cafile',
] as const;

const PROXY_ENV_KEYS = [
  'HTTP_PROXY',
  'HTTPS_PROXY',
  'http_proxy',
  'https_proxy',
  'ALL_PROXY',
  'all_proxy',
] as const;

const EPHEMERAL_PROXY_CERT_RE = /[/\\]proxy_cert_\d+\.pem$/i;
const LOOPBACK_PROXY_RE = /^https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?\/?$/i;

/**
 * Strip stale CA bundle / extra cert env vars pointing to non-existent files
 * (such as ephemeral sandbox `proxy_cert_*.pem` files from parent shells) and,
 * when a dead ephemeral proxy cert was present, strip its paired loopback proxy vars
 * while preserving valid user-configured certificates and proxies.
 */
export function sanitizeStaleCertAndProxyEnv(
  env: NodeJS.ProcessEnv,
  explicitKeys?: Set<string>,
): NodeJS.ProcessEnv {
  let hadDeadEphemeralProxyCert = false;

  for (const key of CA_FILE_ENV_KEYS) {
    if (explicitKeys?.has(key)) continue;
    const val = env[key]?.trim();
    if (!val) continue;
    let exists = false;
    try {
      exists = fs.statSync(val).isFile();
    } catch {
      exists = false;
    }
    if (!exists) {
      if (EPHEMERAL_PROXY_CERT_RE.test(val)) {
        hadDeadEphemeralProxyCert = true;
      }
      delete env[key];
    }
  }

  if (!explicitKeys?.has('SSL_CERT_DIR')) {
    const certDir = env.SSL_CERT_DIR?.trim();
    if (certDir) {
      let dirExists = false;
      try {
        dirExists = fs.statSync(certDir).isDirectory();
      } catch {
        dirExists = false;
      }
      if (!dirExists) {
        delete env.SSL_CERT_DIR;
      }
    }
  }

  if (hadDeadEphemeralProxyCert) {
    for (const key of PROXY_ENV_KEYS) {
      if (explicitKeys?.has(key)) continue;
      const val = env[key]?.trim();
      if (val && LOOPBACK_PROXY_RE.test(val)) {
        delete env[key];
      }
    }
  }

  return env;
}

/**
 * Build a sanitized base environment for spawning official `agy` and helper commands.
 */
export function buildBaseEnv(extraEnv?: Record<string, string>): NodeJS.ProcessEnv {
  const home = os.homedir();
  const localBin = path.join(home, '.local', 'bin');
  const currentPath = process.env.PATH ?? '';
  const pathParts =
    process.platform === 'win32'
      ? [localBin, ...currentPath.split(path.delimiter)].filter(Boolean)
      : [
          localBin,
          ...getPreferredRuntimeBinDirs(),
          ...STANDARD_PATHS,
          ...currentPath.split(path.delimiter),
        ].filter(Boolean);
  const dedupedPath = Array.from(new Set(pathParts)).join(path.delimiter);

  const env: NodeJS.ProcessEnv = {
    ...process.env,
    HOME: process.env.HOME || home,
    ...(process.platform === 'win32'
      ? {
          USERPROFILE: process.env.USERPROFILE || home,
          ...(process.env.APPDATA ? { APPDATA: process.env.APPDATA } : {}),
          ...(process.env.LOCALAPPDATA ? { LOCALAPPDATA: process.env.LOCALAPPDATA } : {}),
        }
      : {}),
    LANG: process.env.LANG || 'en_US.UTF-8',
    TERM: process.env.TERM || 'xterm-256color',
    PATH: dedupedPath,
    ...extraEnv,
  };
  delete env.ELECTRON_RUN_AS_NODE;
  return sanitizeStaleCertAndProxyEnv(
    env,
    extraEnv ? new Set(Object.keys(extraEnv)) : undefined,
  );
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
 * Resolve an executable CLI binary across explicit override paths, standard system directories,
 * and PATH without spawning a shell.
 */
export function resolveCliBinary(options: {
  binaryNames: string[];
  extraUnixCandidates?: string[];
  extraWinDirs?: (localAppData: string) => string[];
  overridePath?: string;
}): string | null {
  const trimmed = options.overridePath?.trim();
  if (trimmed) {
    const expanded =
      trimmed.startsWith('~/') || (process.platform === 'win32' && trimmed.startsWith('~\\'))
        ? path.join(os.homedir(), trimmed.slice(2))
        : trimmed;
    return isExecutableFile(expanded) ? expanded : null;
  }

  const home = os.homedir();
  const candidates: string[] = [];

  if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
    const candidateDirs = [
      path.join(home, '.local', 'bin'),
      ...(options.extraWinDirs?.(localAppData) ?? []),
    ];
    for (const dir of candidateDirs) {
      for (const binName of options.binaryNames) {
        candidates.push(path.join(dir, binName));
      }
    }
  } else {
    for (const binName of options.binaryNames) {
      candidates.push(path.join(home, '.local', 'bin', binName));
    }
    if (options.extraUnixCandidates) {
      candidates.push(...options.extraUnixCandidates);
    }
    for (const binName of options.binaryNames) {
      if (process.platform === 'darwin') {
        candidates.push(`/opt/homebrew/bin/${binName}`, `/usr/local/bin/${binName}`);
      } else {
        candidates.push(`/usr/local/bin/${binName}`, `/usr/bin/${binName}`);
      }
    }
  }

  const envPath = process.env.PATH ?? '';
  for (const dir of envPath.split(path.delimiter)) {
    if (!dir) continue;
    for (const binName of options.binaryNames) {
      candidates.push(path.join(dir, binName));
    }
  }

  const seen = new Set<string>();
  for (const candidate of candidates) {
    const key = process.platform === 'win32' ? candidate.toLowerCase() : candidate;
    if (seen.has(key)) continue;
    seen.add(key);
    if (isExecutableFile(candidate)) {
      return candidate;
    }
  }

  return null;
}

/**
 * Resolve the absolute path to the official `agy` CLI binary without shelling out.
 */
export function resolveAgyBinary(overridePath?: string): string | null {
  return resolveCliBinary({
    binaryNames: process.platform === 'win32' ? ['agy.exe', 'agy.cmd', 'agy.bat', 'agy'] : ['agy'],
    extraUnixCandidates: [path.join(os.homedir(), '.gemini', 'bin', 'agy')],
    extraWinDirs: (localAppData) => [
      path.join(localAppData, 'Programs', 'Antigravity', 'resources', 'app', 'bin'),
      path.join(localAppData, 'Antigravity'),
    ],
    overridePath,
  });
}

/**
 * Query `<cli> --version` directly.
 */
export async function getCliVersion(cliPath: string): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync(cliPath, ['--version'], {
      env: buildBaseEnv(),
      timeout: 8000,
      windowsHide: true,
      shell: process.platform === 'win32' && /\.(cmd|bat)$/i.test(cliPath),
    });
    const line = stdout.trim().split(/\r?\n/)[0]?.trim();
    return line || null;
  } catch {
    return null;
  }
}

/**
 * Query `agy --version` directly.
 */
export async function getAgyVersion(agyPath: string): Promise<string | null> {
  return await getCliVersion(agyPath);
}
