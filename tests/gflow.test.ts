import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { sanitizeStaleCertAndProxyEnv } from '../electron/acp/binary';
import {
  checkGflowProfileStatus,
  findMatchingGflowProfileByEmail,
  getGflowProfileCredits,
  getGflowVersion,
  GflowLoginSession,
  listGflowCredits,
  listGflowProfiles,
  logoutGflowProfile,
  parseGflowAuthListJson,
  parseGflowAuthStatusOutput,
  parseGflowCreditsListJson,
  parseGflowCreditsUserJson,
  renewGflowProfiles,
  useGflowProfile,
  validateGflowProfileName,
} from '../electron/gflow';
import type { AuditEntry, GflowProfile } from '../shared/types';

function createMockGflowCli(tmpDir: string): { cliPath: string; stateFile: string } {
  const stateFile = path.join(tmpDir, 'mock-gflow-state.json');
  const scriptPath = path.join(tmpDir, 'mock-gflow.cjs');

  fs.writeFileSync(
    stateFile,
    JSON.stringify({
      defaultProfile: 'alpha',
      profiles: [
        {
          name: 'alpha',
          google_account: 'alpha@example.com',
          cookies_present: true,
          last_used_at: '2026-12-08T10:00:00Z',
          profile_dir: path.join(tmpDir, 'profile_alpha'),
        },
        {
          name: 'beta',
          google_account: 'beta@example.com',
          cookies_present: true,
          last_used_at: '2026-12-09T01:00:00Z',
          profile_dir: path.join(tmpDir, 'profile_beta'),
        },
        {
          name: 'expired',
          google_account: 'expired@example.com',
          cookies_present: false,
          last_used_at: '2026-12-01T00:00:00Z',
          profile_dir: path.join(tmpDir, 'profile_expired'),
        },
      ],
    }),
    'utf8',
  );

  const scriptBody = [
    `#!${process.execPath}`,
    `const fs = require('node:fs');`,
    `const statePath = ${JSON.stringify(stateFile)};`,
    `const readState = () => JSON.parse(fs.readFileSync(statePath, 'utf8'));`,
    `const writeState = (s) => fs.writeFileSync(statePath, JSON.stringify(s, null, 2), 'utf8');`,
    `const args = process.argv.slice(2);`,
    `if (args[0] === '--version') { console.log('gflow, version 0.115.0'); process.exit(0); }`,
    `if (args[0] === 'auth' && args[1] === 'list') {`,
    `  const st = readState();`,
    `  const out = st.profiles.map((p) => ({ ...p, is_default: p.name === st.defaultProfile }));`,
    `  console.log(JSON.stringify(out));`,
    `  process.exit(0);`,
    `}`,
    `if (args[0] === 'auth' && args[1] === 'use') {`,
    `  const target = args[2];`,
    `  const st = readState();`,
    `  if (!st.profiles.some((p) => p.name === target)) { console.error('Unknown profile'); process.exit(1); }`,
    `  st.defaultProfile = target;`,
    `  writeState(st);`,
    `  console.log('Default profile set to ' + target);`,
    `  process.exit(0);`,
    `}`,
    `if (args[0] === 'auth' && args[1] === 'status') {`,
    `  const idx = args.indexOf('--profile');`,
    `  const target = idx !== -1 ? args[idx + 1] : '';`,
    `  const st = readState();`,
    `  const prof = st.profiles.find((p) => p.name === target);`,
    `  if (!prof || !prof.cookies_present) { console.log('Session missing or expired'); process.exit(1); }`,
    `  console.log('Flow session verified as ' + prof.google_account);`,
    `  process.exit(0);`,
    `}`,
    `if (args[0] === 'auth' && args[1] === 'renew') {`,
    `  console.log(JSON.stringify({ ok: true, renewed: args.includes('--all') ? 'all' : args[args.indexOf('--profile') + 1] }));`,
    `  process.exit(0);`,
    `}`,
    `if (args[0] === 'auth' && args[1] === 'logout') {`,
    `  const idx = args.indexOf('--profile');`,
    `  const target = idx !== -1 ? args[idx + 1] : '';`,
    `  const st = readState();`,
    `  const prof = st.profiles.find((p) => p.name === target);`,
    `  if (prof) { prof.cookies_present = false; writeState(st); }`,
    `  console.log('Signed out ' + target);`,
    `  process.exit(0);`,
    `}`,
    `if (args[0] === 'auth' && args[1] === 'login') {`,
    `  const idx = args.indexOf('--profile');`,
    `  const target = idx !== -1 ? args[idx + 1] : 'custom';`,
    `  if (target === 'hang-profile') {`,
    `    console.log('Opening browser for ' + target);`,
    `    setInterval(() => {}, 1000);`,
    `  } else {`,
    `    const st = readState();`,
    `    const accIdx = args.indexOf('--account');`,
    `    const email = accIdx !== -1 ? args[accIdx + 1] : target + '@example.com';`,
    `    const existing = st.profiles.find((p) => p.name === target);`,
    `    if (existing) { existing.cookies_present = true; existing.google_account = email; }`,
    `    else { st.profiles.push({ name: target, google_account: email, cookies_present: true, last_used_at: '2026-12-09T02:00:00Z' }); }`,
    `    writeState(st);`,
    `    console.log('Signed in profile ' + target + ' as ' + email);`,
    `    process.exit(0);`,
    `  }`,
    `}`,
    `if (args[0] === 'credits' && args[1] === 'user') {`,
    `  const idx = args.indexOf('--profile');`,
    `  const target = idx !== -1 ? args[idx + 1] : '';`,
    `  const st = readState();`,
    `  const prof = st.profiles.find((p) => p.name === target);`,
    `  if (!prof || !prof.cookies_present) {`,
    `    console.log(JSON.stringify({ status: 'error', profile: target, is_default: st.defaultProfile === target, email: prof?.google_account ?? null, authenticated: false, credits: null, error: 'Profile locked' }));`,
    `    process.exit(0);`,
    `  }`,
    `  console.log(JSON.stringify({ status: 'ok', profile: target, is_default: st.defaultProfile === target, email: prof.google_account, authenticated: true, credits: target === 'beta' ? 420 : 85, subscription_credits: 100, user_paygate_tier: 'pro' }));`,
    `  process.exit(0);`,
    `}`,
    `if (args[0] === 'credits' && args[1] === 'list') {`,
    `  const st = readState();`,
    `  const profiles = st.profiles.map((p) => ({`,
    `    status: p.cookies_present ? 'ok' : 'error',`,
    `    profile: p.name,`,
    `    is_default: st.defaultProfile === p.name,`,
    `    email: p.cookies_present ? p.google_account : null,`,
    `    authenticated: Boolean(p.cookies_present),`,
    `    credits: p.cookies_present ? (p.name === 'beta' ? 420 : 85) : null,`,
    `    subscription_credits: p.cookies_present ? 100 : null,`,
    `    error: p.cookies_present ? undefined : 'Profile locked',`,
    `  }));`,
    `  const total = profiles.reduce((acc, item) => acc + (typeof item.credits === 'number' ? item.credits : 0), 0);`,
    `  console.log('2026-12-09T03:00:00Z [warning  ] client.preread_flow_cookies_failed error=SecurityError');`,
    `  console.log(JSON.stringify({ status: 'partial', profiles, total_credits: total, count: profiles.length }));`,
    `  process.exit(0);`,
    `}`,
    `console.error('Unhandled mock args: ' + args.join(' '));`,
    `process.exit(2);`,
  ].join('\n');

  fs.writeFileSync(scriptPath, scriptBody, 'utf8');
  if (process.platform !== 'win32') {
    fs.chmodSync(scriptPath, 0o755);
    return { cliPath: scriptPath, stateFile };
  }
  const cmdPath = path.join(tmpDir, 'mock-gflow.cmd');
  fs.writeFileSync(cmdPath, `@echo off\r\n"${process.execPath}" "${scriptPath}" %*\r\n`, 'utf8');
  return { cliPath: cmdPath, stateFile };
}

describe('gflow CLI integration & profile helpers', () => {
  it('validates profile names strictly', () => {
    expect(validateGflowProfileName(' work_main-1.0 ')).toBe('work_main-1.0');
    expect(() => validateGflowProfileName('')).toThrow();
    expect(() => validateGflowProfileName('-leading-dash')).toThrow();
    expect(() => validateGflowProfileName('has space')).toThrow();
    expect(() => validateGflowProfileName('bad;rm -rf')).toThrow();
  });

  it('parses gflow auth list JSON and sorts default profile first', () => {
    const raw = [
      '\x1b[36mChecking profiles...\x1b[0m',
      JSON.stringify([
        {
          name: 'zebra',
          google_account: 'z@example.com',
          is_default: false,
          cookies_present: true,
          last_used_at: '2026-12-08T10:00:00Z',
          profile_dir: '/profiles/profile_zebra',
        },
        {
          name: 'alpha',
          google_account: 'a@example.com',
          is_default: true,
          cookies_present: true,
          last_used_at: '2026-12-09T02:00:00Z',
          profile_dir: '/profiles/profile_alpha',
        },
        {
          name: 'beta',
          google_account: 'b@example.com',
          is_default: false,
          cookies_present: false,
        },
      ]),
    ].join('\n');

    const parsed = parseGflowAuthListJson(raw);
    expect(parsed.map((p) => p.name)).toEqual(['alpha', 'beta', 'zebra']);
    expect(parsed[0].isDefault).toBe(true);
    expect(parsed[1].cookiesPresent).toBe(false);
    expect(parseGflowAuthListJson('not json at all')).toEqual([]);
  });

  it('parses auth status output and matches profiles by Google email', () => {
    const okStatus = parseGflowAuthStatusOutput(
      '\x1b[32mFlow session verified as DevUser@Example.com\x1b[0m\n',
      0,
    );
    expect(okStatus.verified).toBe(true);
    expect(okStatus.account).toBe('DevUser@Example.com');

    const failStatus = parseGflowAuthStatusOutput('Needs browser re-login', 1);
    expect(failStatus.verified).toBe(false);
    expect(failStatus.account).toBeUndefined();

    const profiles: GflowProfile[] = [
      { name: 'stale', googleAccount: 'DevUser@Example.com', isDefault: false, cookiesPresent: false },
      { name: 'active', googleAccount: 'devuser@example.com', isDefault: false, cookiesPresent: true },
    ];
    expect(findMatchingGflowProfileByEmail(profiles, ' DEVUSER@example.com ')?.name).toBe('active');
    expect(findMatchingGflowProfileByEmail(profiles, 'other@example.com')).toBeUndefined();
  });

  it('parses gflow credits user and list JSON even with leading warnings and structlog noise', () => {
    const singleRaw = [
      '2026-12-09T03:00:00Z [info     ] session.reused profile=work',
      JSON.stringify({
        status: 'ok',
        profile: 'work',
        is_default: true,
        email: 'work@example.com',
        authenticated: true,
        credits: 420,
        subscription_credits: 100,
        user_paygate_tier: 'pro',
      }),
    ].join('\n');

    const single = parseGflowCreditsUserJson(singleRaw);
    expect(single).toEqual({
      profile: 'work',
      status: 'ok',
      authenticated: true,
      email: 'work@example.com',
      credits: 420,
      subscriptionCredits: 100,
      tier: 'pro',
      error: undefined,
    });

    const listRaw = [
      '2026-12-09T03:05:03.285071Z [warning  ] client.preread_flow_cookies_failed error=SecurityError',
      JSON.stringify({ event: 'structlog_noise', level: 'warning' }),
      JSON.stringify(
        {
          status: 'partial',
          profiles: [
            {
              status: 'error',
              profile: 'locked-slot',
              is_default: false,
              email: null,
              authenticated: false,
              credits: null,
              error: 'Profile locked',
            },
            {
              status: 'ok',
              profile: 'work',
              is_default: true,
              email: 'work@example.com',
              authenticated: true,
              credits: 420,
              subscription_credits: 100,
            },
            {
              status: 'ok',
              profile: 'personal',
              is_default: false,
              email: 'personal@example.com',
              authenticated: true,
              credits: 85,
              subscription_credits: null,
            },
          ],
          total_credits: 505,
          count: 3,
        },
        null,
        2,
      ),
    ].join('\n');

    const listParsed = parseGflowCreditsListJson(listRaw);
    expect(listParsed.totalCredits).toBe(505);
    expect(listParsed.entries).toHaveLength(3);
    expect(listParsed.entries[0]).toMatchObject({
      profile: 'locked-slot',
      status: 'error',
      credits: null,
      error: 'Profile locked',
    });
    expect(listParsed.entries[1]).toMatchObject({
      profile: 'work',
      status: 'ok',
      credits: 420,
      subscriptionCredits: 100,
    });
  });

  it('lists, switches, verifies, renews, logs in, cancels, and logs out via CLI subprocesses', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-gflow-test-'));
    try {
      const { cliPath } = createMockGflowCli(tmpDir);
      const audits: AuditEntry[] = [];
      const onAudit = (entry: AuditEntry) => {
        const idx = audits.findIndex((a) => a.id === entry.id);
        if (idx >= 0) audits[idx] = entry;
        else audits.push(entry);
      };

      expect(await getGflowVersion(cliPath)).toBe('0.115.0');

      const initial = await listGflowProfiles(cliPath, onAudit);
      expect(initial.map((p) => `${p.name}:${p.isDefault}`)).toEqual([
        'alpha:true',
        'beta:false',
        'expired:false',
      ]);

      await useGflowProfile(cliPath, 'beta', onAudit);
      const afterUse = await listGflowProfiles(cliPath, onAudit);
      expect(afterUse.find((p) => p.isDefault)?.name).toBe('beta');

      const betaStatus = await checkGflowProfileStatus(cliPath, 'beta', onAudit);
      expect(betaStatus.verified).toBe(true);
      expect(betaStatus.account).toBe('beta@example.com');

      const expiredStatus = await checkGflowProfileStatus(cliPath, 'expired', onAudit);
      expect(expiredStatus.verified).toBe(false);

      const betaCredits = await getGflowProfileCredits(cliPath, 'beta', onAudit);
      expect(betaCredits.status).toBe('ok');
      expect(betaCredits.credits).toBe(420);
      expect(betaCredits.tier).toBe('pro');

      const allCredits = await listGflowCredits(cliPath, onAudit);
      expect(allCredits.totalCredits).toBe(505);
      expect(allCredits.entries.find((e) => e.profile === 'expired')?.error).toBe('Profile locked');

      const renewRes = await renewGflowProfiles(cliPath, { all: true, onAudit });
      expect(renewRes.ok).toBe(true);
      expect(JSON.parse(renewRes.output)).toEqual({ ok: true, renewed: 'all' });

      const loginSession = new GflowLoginSession({
        gflowPath: cliPath,
        input: { profile: 'gamma', browser: 'chrome', account: 'gamma@example.com' },
        onAudit,
      });
      let loginOutput = '';
      await loginSession.start({
        onOutput: (chunk) => {
          loginOutput = chunk;
        },
      });
      expect(loginOutput).toContain('Signed in profile gamma as gamma@example.com');

      const afterLogin = await listGflowProfiles(cliPath, onAudit);
      expect(afterLogin.some((p) => p.name === 'gamma' && p.cookiesPresent)).toBe(true);

      await logoutGflowProfile(cliPath, 'gamma', onAudit);
      const afterLogout = await listGflowProfiles(cliPath, onAudit);
      expect(afterLogout.find((p) => p.name === 'gamma')?.cookiesPresent).toBe(false);

      // Verify cancellation of long-running gflow auth login subprocess
      const cancelSession = new GflowLoginSession({
        gflowPath: cliPath,
        input: { profile: 'hang-profile', browser: 'auto' },
        onAudit,
      });
      const cancelPromise = cancelSession.start({
        onOutput: (out) => {
          if (out.includes('Opening browser for hang-profile')) {
            cancelSession.cancel();
          }
        },
      });
      await expect(cancelPromise).rejects.toThrow(/Cancelled by user/i);

      expect(audits.some((a) => a.source === 'GFLOW_CLI' && a.operation === 'gflow auth use' && a.status === 'ok')).toBe(true);
      expect(audits.some((a) => a.source === 'GFLOW_CLI' && a.operation === 'gflow credits list --json' && a.status === 'ok')).toBe(true);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }, 15000);

  it('sanitizes stale CA cert files and paired dead ephemeral proxy vars while keeping real proxies', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gflow-env-sanitize-'));
    try {
      const realPem = path.join(tmpDir, 'real-corp-ca.pem');
      fs.writeFileSync(realPem, '-----BEGIN CERTIFICATE-----\nFAKE\n-----END CERTIFICATE-----\n');
      const deadProxyCert = path.join(tmpDir, 'proxy_cert_12345.pem');
      const missingOtherCert = path.join(tmpDir, 'missing-ca.pem');

      // 1. Dead ephemeral proxy_cert_*.pem removes missing certs and paired loopback proxies, while keeping valid PEM
      const sanitizedDead = sanitizeStaleCertAndProxyEnv({
        SSL_CERT_FILE: deadProxyCert,
        REQUESTS_CA_BUNDLE: deadProxyCert,
        CURL_CA_BUNDLE: missingOtherCert,
        NODE_EXTRA_CA_CERTS: realPem,
        HTTP_PROXY: 'http://127.0.0.1:61059',
        HTTPS_PROXY: 'http://127.0.0.1:61059',
        http_proxy: 'http://localhost:61059',
        https_proxy: 'http://127.0.0.1:61059/',
      });
      expect(sanitizedDead.SSL_CERT_FILE).toBeUndefined();
      expect(sanitizedDead.REQUESTS_CA_BUNDLE).toBeUndefined();
      expect(sanitizedDead.CURL_CA_BUNDLE).toBeUndefined();
      expect(sanitizedDead.NODE_EXTRA_CA_CERTS).toBe(realPem);
      expect(sanitizedDead.HTTP_PROXY).toBeUndefined();
      expect(sanitizedDead.HTTPS_PROXY).toBeUndefined();
      expect(sanitizedDead.http_proxy).toBeUndefined();
      expect(sanitizedDead.https_proxy).toBeUndefined();

      // 2. Normal user loopback proxy (e.g. Clash/Surge) without missing proxy_cert_*.pem is preserved
      const sanitizedRealProxy = sanitizeStaleCertAndProxyEnv({
        CURL_CA_BUNDLE: missingOtherCert,
        HTTP_PROXY: 'http://127.0.0.1:7890',
        HTTPS_PROXY: 'http://127.0.0.1:7890',
      });
      expect(sanitizedRealProxy.CURL_CA_BUNDLE).toBeUndefined();
      expect(sanitizedRealProxy.HTTP_PROXY).toBe('http://127.0.0.1:7890');
      expect(sanitizedRealProxy.HTTPS_PROXY).toBe('http://127.0.0.1:7890');

      // 3. Explicit caller overrides are never stripped
      const preservedExplicit = sanitizeStaleCertAndProxyEnv(
        {
          SSL_CERT_FILE: deadProxyCert,
          HTTPS_PROXY: 'http://127.0.0.1:61059',
        },
        new Set(['SSL_CERT_FILE', 'HTTPS_PROXY']),
      );
      expect(preservedExplicit.SSL_CERT_FILE).toBe(deadProxyCert);
      expect(preservedExplicit.HTTPS_PROXY).toBe('http://127.0.0.1:61059');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
