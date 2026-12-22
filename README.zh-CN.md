<div align="center">
  <img src="./docs/icon.png" width="96" height="96" alt="Antigravity Account Manager" />
  <h1>Antigravity Account Manager</h1>
  <p>
    <strong>Google Antigravity 跨平台多账号免重登切换工具</strong><br />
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
    <a href="./README.md">English</a> &nbsp;|&nbsp; <strong>简体中文</strong>
  </p>
  <p>
    <a href="#下载与安装">下载安装</a> ·
    <a href="#界面预览">界面预览</a> ·
    <a href="#核心特性">核心特性</a> ·
    <a href="#工作原理架构">架构原理</a> ·
    <a href="#快速上手">快速上手</a> ·
    <a href="#本地开发与构建">本地构建</a>
  </p>
</div>

> [!TIP]
> **立即下载最新版本（`v1.5.0`）**：前往 [GitHub Releases 最新版本页面](https://github.com/feiyuggg/antigravity-account-manager/releases/latest)、查看 [全部历史版本](https://github.com/feiyuggg/antigravity-account-manager/releases)，或直接跳转至下方 [全平台下载表格](#下载与安装)。

专为 Google Antigravity 桌面端与 `agy` CLI 打造的**跨平台多账号免重登切换工具**。通过按平台隔离每个账号的运行环境目录（macOS 含 `HOME` / `CFFIXED_USER_HOME` 与独立 Keychain，Windows 含独立 `USERPROFILE` / `APPDATA` / `LOCALAPPDATA`，Linux 含独立 `HOME` / `XDG_*`），并严格调用未经修改的官方 `agy` CLI（`agy acp`、`agy login --status`、`agy usage --json`、`agy`），让你随时一键切换桌面端或终端 CLI 账号，**无需反复登录**，同时无缝保留历史对话、项目、MCP 配置、技能与扩展插件。

---

## 界面预览

<p align="center">
  <img src="./docs/screenshots/dashboard.png" alt="账号总览与环境变量隔离" width="100%" />
  <br />
  <sub><strong>账号总览与环境变量隔离</strong> — 实时监测运行环境状态、一键纳管主号，并支持单卡一键切号重启。</sub>
</p>

| 一键切换 `agy` CLI 与官方额度查询 | gflow 多账号切换与点数查询 | Colab CLI 多账号管理与状态查询 |
| :---: | :---: | :---: |
| ![一键切换 agy CLI 与官方额度查询](./docs/screenshots/agy-cli.png) | ![gflow 多账号切换与点数查询](./docs/screenshots/gflow.png) | ![Colab CLI 多账号管理与状态查询](./docs/screenshots/colab.png) |

| 一键浏览器 ACP 认证与自动识别邮箱 | 启动参数、多插件联动与数据共享设置 | 透明可核查的 ACP 审计日志 |
| :---: | :---: | :---: |
| ![一键浏览器 ACP 认证](./docs/screenshots/quick-add-auth.png) | ![隔离与设置](./docs/screenshots/settings.png) | ![ACP 审计日志](./docs/screenshots/audit-log.png) |

---

## 核心特性

<table>
  <tr>
    <td width="50%" valign="top">
      <h3>一账号一隔离环境（切换免重登）</h3>
      为每个账号槽位分配完全独立的环境目录：macOS 分配独立 <code>HOME</code> / <code>CFFIXED_USER_HOME</code> 与 <code>login.keychain-db</code>，Windows 分配独立 <code>USERPROFILE</code> / <code>APPDATA</code> / <code>LOCALAPPDATA</code>，Linux 分配独立 <code>HOME</code> / <code>XDG_*</code>。登录凭据互不覆盖，切号重启即可免重登直达目标账号。
    </td>
    <td width="50%" valign="top">
      <h3>纯正 <code>agy acp</code> 认证与自动识别邮箱</h3>
      点击<strong>「一键添加账号（浏览器认证）」</strong>直接通过官方 <code>agy acp</code> 拉起 OAuth 流程（同时支持 <code>agy acp --login</code> 终端授权码与企业 Cloud OAuth），认证完成后自动探测账号邮箱并生成不重名的友好槽位名。
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h3>一键切换 <code>agy</code> CLI（100% Google AGY 合规）</h3>
      基于操作系统级账号环境隔离（macOS <code>HOME</code> / <code>CFFIXED_USER_HOME</code> + 独立 Keychain，Linux <code>HOME</code> / <code>XDG_*</code>，Windows <code>USERPROFILE</code> / <code>APPDATA</code> / <code>LOCALAPPDATA</code>），仅调用未经修改的官方 <code>agy</code> CLI — 绝不提取或复制 OAuth Token/钥匙串凭据，绝不篡改二进制，绝不代理模型请求。支持一键安装幂等 Shell Hook（<code>~/.zshrc</code> / <code>~/.bashrc</code> / PowerShell <code>$PROFILE</code>），已打开终端无需重载即时切号（子 Shell 隔离绝不污染宿主 <code>$HOME</code>，<code>agy update</code> 自动回落真实主目录，支持 <code>AAM_BYPASS_CLI_SWITCH=1</code> 单次绕过）。
    </td>
    <td width="50%" valign="top">
      <h3>官方 <code>agy usage</code> 额度查询、托盘与桌面端联动</h3>
      提供独立 <strong>agy CLI</strong> 标签页、主面板快捷切 CLI 按钮、状态栏托盘子菜单与免 Hook 临时启动命令复制；通过官方 <code>agy login --status</code> 与 <code>agy usage --json</code> 可视化查看登录态与剩余额度进度条（兼容 Workspace / PAYG 账号文案），同步非凭据 CLI 设置，并支持切换桌面端账号时自动联动切换 CLI 槽位。
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h3>跨账号保留软件配置、对话、项目与插件遥测</h3>
      切号时自动同步上一账号的非凭据软件配置（<code>config.json</code> 中的 <code>userSettings</code> / 插件与 Sidecar 开关、<code>app_storage.json</code> 界面偏好、<code>window_state.json</code>、<code>antigravity_state.pbtxt</code>、<code>GEMINI.md</code>、IDE <code>User/</code> 配置等），同时安全共享 <code>conversations</code>、<code>brain</code>、<code>annotations</code>、<code>scratch</code>、<code>chapter_titles</code>、<code>conversation_summaries.db</code>、<code>agyhub_summaries_proto.pb</code>、<code>projects</code>、<code>mcp_config.json</code>、全局 <code>skills</code> / <code>plugins</code> / <code>rules</code> 与 <code>obsidian-prism</code> 遥测缓存，切号后软件习惯设置、界面偏好、历史会话与用量统计无缝延续，且登录凭据与账号标识始终严格隔离。
    </td>
    <td width="50%" valign="top">
      <h3>手动重开防切回与真实环境检测</h3>
      实时检测运行中 Antigravity 的真实 <code>--user-data-dir</code>；开启<strong>「保持已选账号」</strong>后，从程序坞 / Spotlight 手动重开导致的默认账号回退会自动拦截并恢复，环境不一致时也会即时提示。
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h3>GitHub 一键检查更新与自动覆盖升级</h3>
      内置 GitHub Releases 更新器（顶部栏、设置页、状态栏菜单均可触发），自动下载并校验 <code>SHA-256</code> 与签名，完成应用替换与重启。
    </td>
    <td width="50%" valign="top">
      <h3>CDP 启动参数透传与插件自动重挂载</h3>
      支持透传 <code>--remote-debugging-port=58321</code> 等启动参数；切号重启时自动同步 <code>DevToolsActivePort</code>、等待工作台 CDP 页面就绪、前置 Node 22+ 路径并按顺序运行 Hook，稳定联动 <a href="https://github.com/abhiman1206/obsidian-prism">obsidian-prism</a> 与 <code>antigravity-context-viewer</code>。
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h3>内置 <code>gflow</code> 多账号切换与剩余点数查询</h3>
      新增独立 <strong>gflow</strong> 标签页与托盘快捷切换子菜单，严格调用官方 <code>gflow auth</code> 与 <code>gflow credits</code> CLI：一键切换默认档案（同步终端 CLI 与 MCP）、校验或静默续期会话、单卡与批量查询剩余点数并汇总展示，还可在切换 Antigravity 账号时自动联动切换同邮箱 gflow 档案。
    </td>
    <td width="50%" valign="top">
      <h3>Colab CLI 多账号管理与用量/会话查询</h3>
      新增独立 <strong>Colab</strong> 标签页与托盘子菜单，基于 <code>--config</code> 隔离与零明文系统钥匙串重定向管理 <code>google-colab-cli</code>：一键纳管当前系统登录、通过官方 OAuth 新增槽位、一键切换默认档案、单卡或批量执行只读 <code>whoami</code> / <code>usage</code> / <code>sessions</code> 查询、确认后停止运行中会话，并支持切换 Antigravity 账号时按同邮箱自动联动。
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h3>macOS 舒展毛玻璃排版与代理证书清理</h3>
      居中对称顶栏导航、宽敞两列卡片网格与横向状态徽章，配合自动清理失效临时证书及残留回环代理环境变量，保障浏览器登录与远程探活稳定可靠。
    </td>
    <td width="50%" valign="top">
      <h3>极简状态栏托盘与全程审计日志</h3>
      默认采用纯图标托盘避免刘海屏菜单栏遮挡，支持切换固定宽度槽位编号（<code>#1</code> / <code>#2</code>）。每一次 <code>agy acp</code> RPC 调用、隔离环境准备、CLI 查询与插件 Hook 执行均附带耗时记录。
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top" colspan="2">
      <h3>全平台支持与中英文自动切换</h3>
      提供 <strong>macOS Apple Silicon (<code>arm64</code>)</strong>、<strong>Windows (<code>x64</code> 绿色便携版)</strong> 与 <strong>Linux (<code>x64</code> / <code>arm64</code>)</strong> 安装包；软件默认根据操作系统语言自动选择简体中文或 English，也可在设置与托盘菜单中一键切换。
    </td>
  </tr>
</table>

---

## 下载与安装

前往 [GitHub Releases 最新版本 (`v1.5.0`)](https://github.com/feiyuggg/antigravity-account-manager/releases/latest)、查看 [`v1.5.0` 发布说明](https://github.com/feiyuggg/antigravity-account-manager/releases/tag/v1.5.0)、浏览 [全部历史版本](https://github.com/feiyuggg/antigravity-account-manager/releases)，或直接点击下方对应平台下载链接：

| 平台与架构 | 下载链接 | 说明 |
| :--- | :--- | :--- |
| **macOS** (`arm64` Apple Silicon) | [Antigravity-Account-Manager-1.5.0-macOS-arm64.dmg](https://github.com/feiyuggg/antigravity-account-manager/releases/download/v1.5.0/Antigravity-Account-Manager-1.5.0-macOS-arm64.dmg) | 推荐，打开后拖入 `Applications` |
| **macOS** (`arm64` Apple Silicon) | [Antigravity-Account-Manager-1.5.0-macOS-arm64.zip](https://github.com/feiyuggg/antigravity-account-manager/releases/download/v1.5.0/Antigravity-Account-Manager-1.5.0-macOS-arm64.zip) | 免挂载解压即用 |
| **Windows** (`x64` 绿色便携包) | [Antigravity-Account-Manager-1.5.0-Windows-x64.zip](https://github.com/feiyuggg/antigravity-account-manager/releases/download/v1.5.0/Antigravity-Account-Manager-1.5.0-Windows-x64.zip) | 解压后双击 `Antigravity Account Manager.exe` 运行 |
| **Linux** (`x64` / x86_64) | [Antigravity-Account-Manager-1.5.0-Linux-x64.tar.gz](https://github.com/feiyuggg/antigravity-account-manager/releases/download/v1.5.0/Antigravity-Account-Manager-1.5.0-Linux-x64.tar.gz) | 解压后运行 `./antigravity-account-manager`，可选 `./install-desktop.sh` 注册桌面图标 |
| **Linux** (`arm64`) | [Antigravity-Account-Manager-1.5.0-Linux-arm64.tar.gz](https://github.com/feiyuggg/antigravity-account-manager/releases/download/v1.5.0/Antigravity-Account-Manager-1.5.0-Linux-arm64.tar.gz) | 解压后运行 `./antigravity-account-manager`，可选 `./install-desktop.sh` 注册桌面图标 |
| **完整性校验** | [SHA256SUMS.txt](https://github.com/feiyuggg/antigravity-account-manager/releases/download/v1.5.0/SHA256SUMS.txt) | `SHA-256` 校验文件 |

<details>
<summary>首次打开系统安全提示处理（macOS / Windows / Linux）</summary>

- **macOS**：当前 Release 使用本地 ad-hoc 签名（未经 Apple 公证）。若拖入 `/Applications` 后首次打开提示「无法验证开发者」或「已损坏」，请在终端执行一次：
  ```bash
  xattr -cr "/Applications/Antigravity Account Manager.app"
  ```
- **Windows**：若 SmartScreen 提示未知发布者，点击「更多信息」->「仍要运行」。
- **Linux**：若系统限制非特权 User Namespaces 导致沙盒报错，可执行以下命令修复权限或附加 `--no-sandbox` 启动：
  ```bash
  sudo chown root:root chrome-sandbox && sudo chmod 4755 chrome-sandbox
  ```

</details>

---

## 工作原理架构

```mermaid
flowchart LR
  UI["Antigravity Account Manager<br/>Electron + React UI"] -->|"1. agy acp (OAuth / 状态校验)"| ACP["官方 agy CLI<br/>仅调用 ACP 协议"]
  UI -->|"2. 构建隔离环境"| ISO["~/.antigravity-accounts/profiles/<slot-id>/"]
  ISO -->|"独立认证存储"| AUTH["macOS: HOME + login.keychain-db<br/>Windows: USERPROFILE / AppData<br/>Linux: HOME / XDG_*"]
  ISO -->|"非凭据数据共享同步"| SHARED["主目录 ~/.gemini/<br/>conversations / brain / projects / skills / plugins"]
  UI -->|"3. 注入隔离环境与启动参数重启"| APP["Google Antigravity"]
  APP -->|"4. 同步 DevToolsActivePort & 等待工作台页面"| HOOKS["重启后 Hook 列表<br/>(Obsidian Prism / Context Viewer)"]
```

---

## 快速上手

1. **前置条件**：确保本机已安装 Google Antigravity 及官方 `agy` CLI（通常位于 `~/.local/bin/agy` 或通过包管理器安装，可在「隔离与设置」中查看或指定路径）。
2. **纳管已有主号（可选）**：若当前系统已登录一个 Antigravity 账号，点击「纳管当前系统登录为第 1 个槽位」即可保留现有默认环境为槽位 `#1`。
3. **添加新账号**：点击右上角 **「一键添加账号（浏览器认证）」**，工具会自动新建隔离槽位、初始化独立认证存储，并调用 `agy acp` 拉起浏览器授权；登录完成后自动识别并回填邮箱。
4. **随时一键切换**：点击任意卡片的 **「切换并重启 Antigravity」**（或从顶部状态栏图标菜单选择槽位），工具会自动退出当前 Antigravity 并以目标账号隔离环境重启，直接免重登可用。

### 联动第三方 CDP 插件示例

在 **「隔离与设置」** 中配置：

- **Antigravity 附加启动参数**：`--remote-debugging-port=58321`
- **重启后自动执行命令列表**：可添加多条热挂载命令，例如：
  - **Obsidian Prism**：`cd /path/to/obsidian-prism && npm run inject`
  - **Context Viewer**：`node /path/to/antigravity-context-viewer/cli.js live --no-launch`

> [!WARNING]
> 重启后自动执行命令中**切勿附加 `--relaunch`**，否则插件自身会再次以系统默认 `HOME` 重开 Antigravity，导致当前账号被切回默认号。

---

## 合规与安全声明

> [!IMPORTANT]
> 本工具严格遵守官方合规边界，不触碰任何私有凭据或未授权接口。

| 合规原则 | 实现保证 |
| :--- | :--- |
| **仅调用官方 `agy` CLI** | 所有登录、登出、会话探测与配额查询均严格通过启动未经修改的官方 `agy` CLI 子进程完成（`agy acp`、`agy login --status`、`agy usage --json`、`agy`），绝不修改、替换或劫持官方二进制。 |
| **绝不读取或复制凭据** | 严格依赖操作系统级目录与环境变量隔离，不读取、提取、解密或复制 Keychain / 凭据管理器中的密钥、OAuth Token、Refresh Token 或 Cookie。 |
| **绝不调用非授权接口或代理模型** | 不请求任何未公开私有接口，不向第三方工具代理 Antigravity 鉴权或模型请求；配套自动化单元测试与合规防线校验。 |

---

## 本地开发与构建

<details>
<summary>本地开发命令、截图生成与跨平台打包说明</summary>

```bash
# 1. 安装依赖
npm install

# 2. 类型检查与单元测试
npm run typecheck
npm test

# 3. 启动本地开发模式
npm run dev

# 4. 生成文档截图（无头 Electron 渲染）
npm run build && env -u ELECTRON_RUN_AS_NODE ./node_modules/.bin/electron scripts/capture-screenshots.mjs

# 5. 打包 macOS Apple Silicon Release (.app / .dmg / .zip / SHA256SUMS.txt)
npm run release:macos

# 6. 交叉打包 Windows x64 与 Linux x64 / arm64 Release（或全平台一键打包）
npm run release:cross
npm run release:all
```

生成产物位于 `release/` 目录：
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

基于 [MIT License](./LICENSE) 开源。
