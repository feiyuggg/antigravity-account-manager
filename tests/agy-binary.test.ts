import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveAgyBinary } from '../electron/acp/binary';

describe.skipIf(process.platform === 'win32')('agy discovery without a login shell', () => {
  let home: string;

  function install(relativePath: string) {
    const file = path.join(home, relativePath);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    return file;
  }

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-home-'));
    vi.spyOn(os, 'homedir').mockReturnValue(home);
    vi.stubEnv('PATH', '/usr/bin:/bin:/usr/sbin:/sbin');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    fs.rmSync(home, { recursive: true, force: true });
  });

  it('finds the Gemini installation when only a backup remains in ~/.local/bin', () => {
    install('.local/bin/agy.123.old');
    const agy = install('.gemini/bin/agy');
    expect(resolveAgyBinary('')).toBe(agy);
  });

  it('keeps the existing local install and explicit overrides ahead of auto-detection', () => {
    install('.gemini/bin/agy');
    const local = install('.local/bin/agy');
    const custom = install('custom bin/agy');
    expect(resolveAgyBinary()).toBe(local);
    expect(resolveAgyBinary(' ~/custom bin/agy ')).toBe(custom);
    expect(resolveAgyBinary('~/missing/agy')).toBeNull();
  });
});
