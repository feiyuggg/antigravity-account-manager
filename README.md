<div align="center">
  <img src="./docs/icon.png" width="96" height="96" alt="Antigravity Account Manager" />
  <h1>Antigravity Account Manager</h1>
  <p>
    <strong>Cross-platform, zero-relogin account switcher for Google Antigravity</strong><br />
    macOS Apple Silicon · Windows x64 · Linux x64 / arm64
  </p>
  <p>
    <a href="https://github.com/feiyuggg/antigravity-account-manager/releases/latest">
      <img src="https://img.shields.io/badge/release-v1.5.0-2563eb?style=flat-square" alt="Latest Release v1.5.0" />
    </a>
    <img src="https://img.shields.io/badge/platform-macOS%20%7C%20Windows%20%7C%20Linux-0f172a?style=flat-square" alt="macOS | Windows | Linux" />
    <img src="https://img.shields.io/badge/auth-official%20agy%20acp-10b981?style=flat-square" alt="Official agy acp" />
    <a href="./LICENSE">
      <img src="https://img.shields.io/badge/license-MIT-8b5cf6?style=flat-square" alt="MIT License" />
    </a>
  </p>
  <p>
    <strong>English</strong> &nbsp;|&nbsp; <a href="./README.zh-CN.md">简体中文</a>
  </p>
  <p>
    <a href="#download">Download</a> ·
    <a href="#screenshots">Screenshots</a> ·
    <a href="#key-features">Key Features</a> ·
    <a href="#how-it-works">Architecture</a> ·
    <a href="#quick-start">Quick Start</a> ·
    <a href="#development--build">Development</a>
  </p>
</div>

> [!TIP]
> **Download the latest release (`v1.5.0`)**: visit [GitHub Releases (Latest)](https://github.com/feiyuggg/antigravity-account-manager/releases/latest), browse [All Releases](https://github.com/feiyuggg/antigravity-account-manager/releases), or jump directly to the [platform download table](#download).

Antigravity Account Manager lets you switch between multiple Google Antigravity Desktop and `agy` CLI accounts in one click **without signing in again every time**. It isolates each account's OS-specific runtime environment (macOS `HOME` / `CFFIXED_USER_HOME` + dedicated Keychain, Windows `USERPROFILE` / `APPDATA` / `LOCALAPPDATA`, Linux `HOME` / `XDG_*`), invokes exclusively the official unmodified `agy` CLI (`agy acp`, `agy login --status`, `agy usage --json`, `agy`), and seamlessly preserves your conversation history, projects, MCP configs, skills, and plugins across slots.

---

## Screenshots

<p align="center">
  <img src="./docs/screenshots/dashboard.png" alt="Account Overview and Environment Isolation" width="100%" />
  <br />
  <sub><strong>Account Overview & Environment Isolation</strong> — Monitor active runtime status, adopt existing logins, and switch slots with one click.</sub>
</p>

| One-Click `agy` CLI Switcher & Official Quota | gflow Switcher & Credits Check | Colab CLI Multi-Account & Session Query |
| :---: | :---: | :---: |
| ![One-Click agy CLI Switcher & Official Quota](./docs/screenshots/agy-cli.png) | ![gflow Profile Switcher & Credits](./docs/screenshots/gflow.png) | ![Colab CLI Multi-Account Manager](./docs/screenshots/colab.png) |

| Browser ACP Auth & Email Detection | Launch Flags, Hooks & Shared Data | ACP & Isolation Audit Log |
| :---: | :---: | :---: |
| ![One-Click Browser ACP Auth](./docs/screenshots/quick-add-auth.png) | ![Launch Flags and Hooks](./docs/screenshots/settings.png) | ![ACP Audit Log](./docs/screenshots/audit-log.png) |

---

## Key Features

<table>
  <tr>
    <td width="50%" valign="top">
      <h3>Zero-Relogin Environment Isolation</h3>
      Each slot receives its own isolated directory tree: <code>HOME</code> / <code>CFFIXED_USER_HOME</code> + dedicated <code>login.keychain-db</code> on macOS, <code>USERPROFILE</code> / <code>APPDATA</code> / <code>LOCALAPPDATA</code> on Windows, and <code>HOME</code> / <code>XDG_*</code> on Linux. Credentials stay completely isolated so restarting into any account requires no re-login.
    </td>
    <td width="50%" valign="top">
      <h3>Official <code>agy acp</code> Auth & Auto Email</h3>
      Click <strong>One-Click Add Account (Browser Auth)</strong> to launch the official <code>agy acp</code> OAuth flow (also supports terminal <code>agy acp --login</code> and enterprise Cloud OAuth). Account emails are automatically detected to name each slot cleanly.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h3>One-Click <code>agy</code> CLI Switcher (100% Google AGY Compliant)</h3>
      Switch your terminal <code>agy</code> CLI account instantaneously using OS-level profile environment isolation (macOS <code>HOME</code> / <code>CFFIXED_USER_HOME</code> + dedicated Keychain, Linux <code>HOME</code> / <code>XDG_*</code>, Windows <code>USERPROFILE</code> / <code>APPDATA</code> / <code>LOCALAPPDATA</code>) invoking ONLY the official, unmodified <code>agy</code> CLI — zero OAuth token extraction or copying, zero binary patching, and zero model proxying. One-click idempotent Shell Hook (<code>~/.zshrc</code> / <code>~/.bashrc</code> / PowerShell <code>$PROFILE</code>) applies switches immediately in already-open terminals via an isolated subshell that preserves caller <code>$HOME</code>, routes <code>agy update</code> to your real home, and supports <code>AAM_BYPASS_CLI_SWITCH=1</code> as an escape hatch.
    </td>
    <td width="50%" valign="top">
      <h3>Official <code>agy usage</code> Quota, Tray &amp; Auto-Sync</h3>
      Dedicated <strong>agy CLI</strong> tab, Dashboard quick-switch button, Tray submenu, and copyable ad-hoc CLI launch commands. Inspect official login status (<code>agy login --status</code>) and remaining quota bars (<code>agy usage --json</code>, with graceful Workspace / PAYG fallback), keep non-credential CLI settings in sync, and optionally auto-sync the active <code>agy</code> CLI slot whenever you switch your Antigravity Desktop account.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h3>Seamless Software Config, Data &amp; Plugin Continuity</h3>
      Automatically syncs the previous account's non-credential software configuration (<code>config.json</code> <code>userSettings</code> / plugin &amp; sidecar toggles, <code>app_storage.json</code> UI preferences, <code>window_state.json</code>, <code>antigravity_state.pbtxt</code>, <code>GEMINI.md</code>, IDE <code>User/</code> settings) plus shared <code>conversations</code>, <code>brain</code>, <code>annotations</code>, <code>scratch</code>, <code>chapter_titles</code>, <code>conversation_summaries.db</code>, <code>agyhub_summaries_proto.pb</code>, <code>projects</code>, <code>mcp_config.json</code>, global <code>skills</code> / <code>plugins</code> / <code>rules</code>, and <code>obsidian-prism</code> telemetry across switches, while keeping credentials and login identity strictly isolated.
    </td>
    <td width="50%" valign="top">
      <h3>Reopen Guard & Runtime Detection</h3>
      Detects the running Antigravity instance's real <code>--user-data-dir</code> in real time. When <strong>Keep Selected Account</strong> is enabled, accidental manual reopens from Dock / Spotlight that fall back to the default profile are intercepted and restored automatically.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h3>One-Click GitHub Auto-Updater</h3>
      Built-in GitHub Releases updater accessible from the top bar, Settings, and tray menu. Automatically verifies <code>SHA-256</code> checksums and code signatures before replacing the app bundle and restarting.
    </td>
    <td width="50%" valign="top">
      <h3>CDP Flags & Post-Restart Plugin Hooks</h3>
      Passes custom flags such as <code>--remote-debugging-port=58321</code>, syncs <code>DevToolsActivePort</code>, waits for the workbench CDP target, prepends modern Node 22+ to <code>PATH</code>, and runs ordered post-restart hooks for extensions like <a href="https://github.com/abhiman1206/obsidian-prism">obsidian-prism</a> and <code>antigravity-context-viewer</code>.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h3>Integrated <code>gflow</code> Switcher &amp; Credits Check</h3>
      Dedicated <strong>gflow</strong> tab &amp; tray submenu backed exclusively by official <code>gflow auth</code> and <code>gflow credits</code> CLI commands: switch default profiles (CLI + MCP immediately updated), verify or headlessly renew sessions, view remaining credits per account and total checked balance, and optionally auto-sync matching Google emails when switching Antigravity accounts.
    </td>
    <td width="50%" valign="top">
      <h3>Colab CLI Multi-Account Manager &amp; Queries</h3>
      Dedicated <strong>Colab</strong> tab &amp; tray submenu built around isolated <code>--config</code> directories and zero-plaintext OS Keyring redirection for <code>google-colab-cli</code>: adopt your existing system login, add accounts via official OAuth, switch default profiles, run read-only <code>whoami</code> / <code>usage</code> / <code>sessions</code> checks individually or in batch, stop active runtimes with confirmation, and optionally auto-sync matching emails when switching Antigravity accounts.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h3>Clean Spacious UI &amp; Proxy/Cert Resilience</h3>
      Centered macOS frosted-glass titlebar, 2-column responsive card grid with aligned badges, and automatic cleanup of stale/dead parent proxy certificate environment variables (preserving real user proxies and valid CAs).
    </td>
    <td width="50%" valign="top">
      <h3>Minimal Tray &amp; Full Audit Log</h3>
      Uses an icon-only tray indicator by default to avoid notch menu-bar crowding, with an optional fixed-width slot badge (<code>#1</code> / <code>#2</code>). Every <code>agy acp</code> RPC call, isolation prep step, CLI query, and hook execution is recorded with timings in the built-in Audit Log.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top" colspan="2">
      <h3>Cross-Platform &amp; Bilingual UI (EN / 简体中文)</h3>
      Prebuilt packages for <strong>macOS Apple Silicon (<code>arm64</code>)</strong>, <strong>Windows (<code>x64</code> portable)</strong>, and <strong>Linux (<code>x64</code> / <code>arm64</code>)</strong>. Automatically matches your OS locale on first launch (English or Simplified Chinese) and can be switched anytime in Settings or the tray menu.
    </td>
  </tr>
</table>

---

## Download

Browse the [Latest Release (`v1.5.0`)](https://github.com/feiyuggg/antigravity-account-manager/releases/latest), view the [`v1.5.0` Release Notes](https://github.com/feiyuggg/antigravity-account-manager/releases/tag/v1.5.0), check [All Releases](https://github.com/feiyuggg/antigravity-account-manager/releases), or download directly below:

| Platform / Architecture | Package | Notes |
| :--- | :--- | :--- |
| **macOS** (`arm64` Apple Silicon) | [Antigravity-Account-Manager-1.5.0-macOS-arm64.dmg](https://github.com/feiyuggg/antigravity-account-manager/releases/download/v1.5.0/Antigravity-Account-Manager-1.5.0-macOS-arm64.dmg) | Recommended — open and drag to `Applications` |
| **macOS** (`arm64` Apple Silicon) | [Antigravity-Account-Manager-1.5.0-macOS-arm64.zip](https://github.com/feiyuggg/antigravity-account-manager/releases/download/v1.5.0/Antigravity-Account-Manager-1.5.0-macOS-arm64.zip) | Portable archive, extract and run |
| **Windows** (`x64` Portable) | [Antigravity-Account-Manager-1.5.0-Windows-x64.zip](https://github.com/feiyuggg/antigravity-account-manager/releases/download/v1.5.0/Antigravity-Account-Manager-1.5.0-Windows-x64.zip) | Extract and run `Antigravity Account Manager.exe` |
| **Linux** (`x64` / x86_64) | [Antigravity-Account-Manager-1.5.0-Linux-x64.tar.gz](https://github.com/feiyuggg/antigravity-account-manager/releases/download/v1.5.0/Antigravity-Account-Manager-1.5.0-Linux-x64.tar.gz) | Extract, run `./antigravity-account-manager` (optional `./install-desktop.sh`) |
| **Linux** (`arm64`) | [Antigravity-Account-Manager-1.5.0-Linux-arm64.tar.gz](https://github.com/feiyuggg/antigravity-account-manager/releases/download/v1.5.0/Antigravity-Account-Manager-1.5.0-Linux-arm64.tar.gz) | Extract, run `./antigravity-account-manager` (optional `./install-desktop.sh`) |
| **Checksums** | [SHA256SUMS.txt](https://github.com/feiyuggg/antigravity-account-manager/releases/download/v1.5.0/SHA256SUMS.txt) | `SHA-256` verification manifest |

<details>
<summary>First-launch OS security prompts (macOS / Windows / Linux)</summary>

- **macOS**: Releases currently use a local ad-hoc signature without Apple notarization. If Gatekeeper reports `"app is damaged"` or `"unverified developer"` after moving to `/Applications`, run once in Terminal:
  ```bash
  xattr -cr "/Applications/Antigravity Account Manager.app"
  ```
- **Windows**: If SmartScreen warns about an unrecognized app, click **More info** -> **Run anyway**.
- **Linux**: If your kernel restricts unprivileged user namespaces for Chromium sandboxing, either fix sandbox permissions or pass `--no-sandbox`:
  ```bash
  sudo chown root:root chrome-sandbox && sudo chmod 4755 chrome-sandbox
  ```

</details>

---

## How It Works

```mermaid
flowchart LR
  UI["Antigravity Account Manager<br/>Electron + React UI"] -->|"1. agy acp (OAuth / Session Check)"| ACP["Official agy CLI<br/>ACP Protocol Only"]
  UI -->|"2. Prepare Slot Sandbox"| ISO["~/.antigravity-accounts/profiles/<slot-id>/"]
  ISO -->|"Isolated Auth Store"| AUTH["macOS: HOME + login.keychain-db<br/>Windows: USERPROFILE / AppData<br/>Linux: HOME / XDG_*"]
  ISO -->|"Non-Credential Shared Sync"| SHARED["Primary ~/.gemini/<br/>conversations / brain / projects / skills / plugins"]
  UI -->|"3. Launch with Isolated Env & Flags"| APP["Google Antigravity"]
  APP -->|"4. Sync DevToolsActivePort & Wait CDP Ready"| HOOKS["Post-Restart Hooks<br/>(Obsidian Prism / Context Viewer)"]
```

---

## Quick Start

1. **Prerequisites**: Install Google Antigravity and the official `agy` CLI (typically at `~/.local/bin/agy` or via your package manager; configurable inside **Isolation & Settings**).
2. **Adopt Current Login (Optional)**: If an Antigravity account is already signed in on your machine, click **Adopt Current System Login as Slot #1** to preserve it safely.
3. **Add New Accounts**: Click **One-Click Add Account (Browser Auth)** in the top bar. The app initializes a fresh isolated environment, launches `agy acp` browser OAuth, and auto-detects the signed-in email.
4. **Switch Anytime**: Click **Switch & Restart Antigravity** on any slot card (or select a slot from the tray menu). Antigravity gracefully restarts into that slot's isolated environment without requiring re-login.

### CDP Plugin Integration

In **Isolation & Settings**:

- **Antigravity Extra Launch Args**: `--remote-debugging-port=58321`
- **Post-Restart Auto Commands**: add one or more hooks to attach extensions after switch/restart:
  - **Obsidian Prism**: `cd /path/to/obsidian-prism && npm run inject`
  - **Context Viewer**: `node /path/to/antigravity-context-viewer/cli.js live --no-launch`

> [!WARNING]
> Never append `--relaunch` inside a post-restart hook command. Doing so causes the plugin itself to relaunch Antigravity under the default system `HOME`, reverting your active account back to the default profile.

---

## Compliance & Security

> [!IMPORTANT]
> Strictly designed around official boundaries — no credential scraping, no private APIs.

| Boundary | Guarantee |
| :--- | :--- |
| **Official `agy` CLI Only** | All login, logout, session status, and quota checks invoke ONLY the official, unmodified `agy` CLI (`agy acp`, `agy login --status`, `agy usage --json`, `agy`). Never modifies, patches, or shadows Google's `agy` binary. |
| **Zero Credential Extraction** | Relies strictly on OS-level profile environment isolation. Never reads, extracts, decrypts, or copies OAuth tokens, refresh tokens, cookies, or Keychain / Credential Manager secrets. |
| **Zero Private APIs or Proxying** | Never calls undocumented private Google endpoints or proxies Antigravity auth/models to third-party harnesses; backed by automated compliance and isolation tests. |

---

## Development & Build

<details>
<summary>Local development commands and cross-platform packaging outputs</summary>

```bash
# 1. Install dependencies
npm install

# 2. Typecheck & unit tests
npm run typecheck
npm test

# 3. Start local development mode
npm run dev

# 4. Regenerate documentation screenshots (headless Electron)
npm run build && env -u ELECTRON_RUN_AS_NODE ./node_modules/.bin/electron scripts/capture-screenshots.mjs

# 5. Package macOS Apple Silicon Release (.app / .dmg / .zip / SHA256SUMS.txt)
npm run release:macos

# 6. Cross-package Windows x64 & Linux x64 / arm64 (or package all platforms)
npm run release:cross
npm run release:all
```

Generated artifacts are placed in `release/`:
- `Antigravity Account Manager.app`
- `Antigravity-Account-Manager-<version>-macOS-arm64.dmg`
- `Antigravity-Account-Manager-<version>-macOS-arm64.zip`
- `Antigravity-Account-Manager-<version>-Windows-x64.zip`
- `Antigravity-Account-Manager-<version>-Linux-x64.tar.gz`
- `Antigravity-Account-Manager-<version>-Linux-arm64.tar.gz`
- `SHA256SUMS.txt`

</details>

---

## License

Released under the [MIT License](./LICENSE).
