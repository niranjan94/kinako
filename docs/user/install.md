# Install Kinako

[Download the desktop app](https://github.com/niranjan94/kinako/releases) or install the CLI below on the computer with your code. On the Welcome page choose **Set up** for one [provider](#providers), install it if needed and sign in. Choose **Start**, open a folder and select [New thread](./thread-sidebar.md#start-a-thread).

Kinako publishes nightly builds only. It installs alongside T3 Code and keeps its own data in `~/.kinako`.

## Command line

Install the `kinako` command to `~/.local/bin`:

```bash
# macOS / Linux
curl -fsSL https://raw.githubusercontent.com/niranjan94/kinako/main/scripts/install.sh | T3CODE_CHANNEL=nightly sh
```

```powershell
# Windows (PowerShell)
$env:T3CODE_CHANNEL = "nightly"
irm https://raw.githubusercontent.com/niranjan94/kinako/main/scripts/install.ps1 | iex
```

Set `T3CODE_VERSION=<version>` to pin a version. To try once without installing, run `npx kinako-cli@nightly` (requires Node.js 20.11 or newer). CLI builds support macOS, Linux and Windows on x64 and arm64, including Intel Macs.

Run `kinako` to open the web app, `kinako serve` for a headless server or [`kinako up`](./remote-access.md) for remote access. If a server already owns this data directory, use `kinako pair` to connect or pass a separate `--base-dir`. See the [CLI reference](./cli.md).

## Desktop app

Download the installer for your platform from [Kinako Releases](https://github.com/niranjan94/kinako/releases). The app updates itself along the nightly channel. Homebrew, winget, Scoop, AUR and nixpkgs carry T3 Code, not Kinako.

- **macOS**: Open the signed and notarized `.dmg` and drag Kinako into Applications.
- **Windows**: Run the installer. It is unsigned, so if SmartScreen warns, choose **More info → Run anyway**.
- **Ubuntu and Debian**: Run `sudo apt install ./Kinako-*.deb`. Kinako asks for your password when it installs an update.
- **Linux AppImage**: Make the file executable and run it directly (`chmod +x ./Kinako-*.AppImage && ./Kinako-*.AppImage`). Extracted copies cannot update themselves. If you already extracted the app, point your shortcut to the original AppImage.

### The `kinako` command

The desktop app bundles `kinako` and sets it up on first launch (manage anytime under **Settings → About**). Use **Add to PATH** if needed, then open a new terminal.

- **Open a folder in the running desktop app**: Run `kinako app` (or `kinako app ../my-project`) from a terminal, or drag folders from your file manager onto the desktop sidebar.

### Windows Subsystem for Linux

Select a WSL distro in **Settings → Sharing & access** to run agents and projects inside WSL (install provider CLIs inside that distro). Kinako manages its own server runtime inside WSL automatically. With **WSL only** on, the `kinako` command installs inside that distro, where it uses the same server and data as the app.

## Mobile app

Kinako's mobile app is not in the public stores. The App Store and Google Play listings for T3 Code install upstream's app. The mobile app connects to a server on another machine via [remote access](./remote-access.md).

- **Android**: Nightly builds go to Google Play internal testing. Ask the maintainer to add you as a tester and send you the opt-in link, then install Kinako from Google Play.
- **iPhone and iPad**: Nightly builds go to TestFlight.
- If the mobile app crashes on launch, open **Settings → Diagnostics** on the next launch to copy recent startup crash reports.

## Providers

In **Settings → Providers**, select the machine running your agents. Choose **Add provider** for another account. If the service can't find a working CLI, set **Command** to its absolute path on that machine.

| Provider           | Install and authenticate                                                                                                                | Guide                                     |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| **Codex**          | **Set up** on the Welcome page installs [Codex CLI](https://developers.openai.com/codex/cli) and signs in, or run `codex login`.        | [Codex](./providers-codex.md)             |
| **Claude**         | **Set up** on the Welcome page installs [Claude Code](https://claude.com/product/claude-code) and signs in, or run `claude auth login`. | [Claude](./providers-claude.md)           |
| **Grok Build**     | Enable Grok Build and sign in in Settings, or set `CURSOR_API_KEY`.                                                                     | [Grok Build](./providers-grok.md)         |
| **Antigravity**    | **Set up** on the Welcome page installs Google's CLI (or the managed runtime) and signs in with Google.                                 | [Antigravity](./providers-antigravity.md) |
| **OpenCode**       | Install [OpenCode](https://opencode.ai) and run `opencode auth login`.                                                                  | [OpenCode](./providers-opencode.md)       |
| **Kiro**           | Install [Kiro CLI](https://kiro.dev/docs/cli/) and run `kiro-cli login`.                                                                | [Kiro](./providers-kiro.md)               |
| **Pi**             | Install [Pi](./providers-pi.md) (Node.js 22.19+) and run `pi` → `/login`.                                                               | [Pi](./providers-pi.md)                   |
| **Muse Code**      | Install [Muse Code](https://dev.meta.ai/docs/muse-code) and run `muse login`.                                                           | [Muse Code](./providers-muse.md)          |
| **fx**             | Install [fx](https://fx.sh) and run `fx login`.                                                                                         | [fx](./providers-fx.md)                   |
| **GitHub Copilot** | Install the [Copilot CLI](./providers-copilot.md) (`npm install -g @github/copilot`), then sign in from the Welcome page or Settings.   | [GitHub Copilot](./providers-copilot.md)  |
| **ACP Registry**   | Add other agents in **Settings → Providers → Add provider → More agents**.                                                              | [ACP](./providers-acp.md)                 |

### Provider check timeouts

If a working CLI times out, set `T3CODE_CODEX_PROBE_TIMEOUT_MS=60000` on the server or in [`service.env`](./background-service.md#configure-the-service-environment) and restart. Replace `CODEX` with `CLAUDE`, `CURSOR` (Grok Build), `ANTIGRAVITY`, `KIRO`, `FX`, `PI`, `MUSE`, `OPENCODE`, `COPILOT` or `ACP_REGISTRY`.

## Import projects and conversations

Open **Settings → Projects → Import projects and their threads** on the right environment, or **Settings → About → Welcome page → Open**. Choose **Review all** for Claude Code, Codex and Pi sessions active in the last 30 days. Enable Pi under **Add more agents** first. For your home, Downloads or temp directory, add the folder as a project first.

Repeat for more than 100 conversations or 4 GiB per project. Import skips duplicates and inactive sessions older than 30 days. It also skips sessions over 4 GiB, 100,000 records or 32 MiB of retained history. It leaves out conversations that may still be open in a terminal. Imported threads keep the first prompt and recent messages (200 total), omitting attachments and tool activity. To bring in older history or pick individual conversations, use **Import CLI history** from the command palette. For an old database, see [V1 recovery](./updating.md#recover-v1-threads).
