<p align="center">
  <img src="./assets/nightly/nightly-macos-1024.png" alt="" width="128" height="128">
</p>

<h1 align="center">Kinako</h1>

Kinako is an unofficial, personal fork of [T3 Code](https://github.com/pingdotgg/t3code), a GUI for driving the coding agents on your machine from web, desktop, and mobile clients.

It works with Claude Code, Codex, OpenCode, Grok Build, Antigravity, Kiro, Pi, Muse Code, fx, GitHub Copilot, and any [ACP](./docs/user/providers-acp.md) agent. If an agent is set up on your computer, Kinako can control it.

This fork exists so I can run T3 Code the way I want it. It is kept up to date with upstream on a best-effort basis, with my own changes layered on top. It is built for my own use first; anyone else is welcome to use it, but there are no support or stability promises. For the official app, use upstream.

## How it differs from upstream

Kinako installs alongside T3 Code with its own apps, `kinako` CLI, data in `~/.kinako`, and nightly updates. It does not import upstream's settings or data. Telemetry is off by default.

T3 Connect, upstream's hosted account service, is not built in. Pairing stays on your server, and you reach it over LAN, Tailscale, SSH, iroh, or your own Cloudflare account. Without T3 Connect there are no push notifications or Live Activities on mobile.

What Kinako adds:

**Agents and permissions**

- **Kinako Auto:** a permission mode that runs routine local actions, always asks you about risky ones such as pushes, `sudo`, and credentials, and sends the rest to a reviewer model. It works with every provider that sends approval requests, including ones without their own Auto. [Guide](./docs/user/permission-modes.md#kinako-auto)
- **Security engagements:** for authorized security testing, have a Claude, Codex, or OpenCode thread run its commands in a Kali container with a shell, an intercepting proxy, and a headless browser. Findings are collected in a panel with severity and CVSS scores. Needs Docker on the host. [Guide](./docs/user/security-engagements.md)
- **CLI sessions:** import Claude Code and Codex history across folders, or copy a resume command to continue a thread in the terminal. [Guide](./docs/user/providers-claude.md#bring-a-claude-code-session-into-kinako)
- **Models:** favorites, hidden models, ordering, and custom models sync across connected environments, and each model can have its own default reasoning effort. [Guide](./docs/user/composer.md#model-settings-across-environments)

**Threads**

- **Turn recaps:** a card after longer turns covers the outcome, checks, unfinished work, and next action. [Guide](./docs/user/composer.md#catching-up-on-a-thread)
- **Suggested follow-ups:** agents can record work they noticed but skipped, and you can start it as a new thread. [Guide](./docs/user/composer.md#suggested-follow-ups)
- **Context controls:** summarize part of a conversation, restore full context, and see what fills the context window. [Guide](./docs/user/composer.md#summarize-part-of-a-conversation)
- **Side by side:** open any thread beside the current one on web and desktop. [Guide](./docs/user/thread-sidebar.md#open-a-thread-beside-another)
- **Agent office:** watch your threads work as characters in a pixel office on web and desktop. [Guide](./docs/user/thread-sidebar.md#agent-office)

**Projects and code**

- **Databases:** browse Postgres, SQLite, and ClickHouse, run SQL with completion, and export results. Postgres can sign in with AWS IAM, Secrets Manager, or Parameter Store. Mobile gets read-only queries. [Guide](./docs/user/databases.md)
- **Worktrees:** copy gitignored files such as `.env` into [new worktrees](./docs/user/project-settings.md#worktree-settings), [move a thread](./docs/user/source-control.md#move-between-checkouts) between the local checkout and a worktree, and save [recovery snapshots](./docs/user/project-settings.md#recovery-snapshots) before cleanup.
- **Moved folders:** point a project at its new path and keep its threads. [Guide](./docs/user/project-settings.md#moved-project-folders)
- **GitHub:** hand [issues](./docs/user/source-control.md#issues) and PRs to an agent, and opt into [automatic CI fixes](./docs/user/source-control.md#auto-fix-ci) on watched PRs.

**Remote access and usage**

- **iroh:** connect the desktop and mobile apps, and linked environments, directly to a host with end-to-end encryption and no VPN, domain, or account. [Guide](./docs/user/remote-access.md#iroh)
- **Public routes:** reach an environment from any device through a Cloudflare Tunnel on your own account, or limit the route to webhooks. Add a phone with a QR code. [Guide](./docs/user/remote-access.md#public-routes-with-your-cloudflare-account)
- **Remote hosts:** manage pairing on remote environments, update SSH servers from the app, and use Intel Macs as hosts.
- **Syncthing:** open the local copy of a gitignored file from a remote checkout when you already share the folder. [Guide](./docs/user/remote-access.md#open-files-from-a-syncthing-share)
- **Usage:** connect a CLIProxyAPI hub to forecast when quota runs out and to run Claude through the hub. [Guide](./docs/user/usage.md#connect-a-cliproxyapi-hub)
- **Machine view:** graph CPU, memory, and disk for each environment over the past day. [Guide](./docs/user/usage.md#check-machine-usage)

See [FORK.md](./FORK.md) for fork maintenance and for moving from an older build that installed as T3 Code.

## Installation

> [!WARNING]
> Install and authenticate at least one provider before use. On the machine with your code, choose **Set up** on the Welcome page or open [Settings → Providers](./docs/user/install.md#providers), or set one up yourself:
>
> - Codex: install [Codex CLI](https://developers.openai.com/codex/cli) and run `codex login`
> - Claude: install [Claude Code](https://claude.com/product/claude-code) and run `claude auth login`
> - Grok Build: choose **Sign in** in **Settings → Providers → Grok Build** or configure `CURSOR_API_KEY` ([setup guide](./docs/user/providers-grok.md))
> - OpenCode: install [OpenCode](https://opencode.ai) and run `opencode auth login`
> - Antigravity: enable it in Settings, then use **Install Antigravity** and **Sign in with Google**. No CLI is required.
> - fx: install [fx](https://fx.sh) and run `fx login` on the machine running the Kinako server ([setup guide](./docs/user/providers-fx.md))
> - Kiro: install the [Kiro CLI](https://kiro.dev/docs/cli/) and run `kiro-cli login`, then enable it in **Settings → Providers** ([setup guide](./docs/user/providers-kiro.md))
> - Pi: install [Pi](https://pi.dev) and run `/login` inside `pi`, then enable it in **Settings → Providers** ([setup guide](./docs/user/providers-pi.md))
> - Muse Code: install [Muse Code](https://dev.meta.ai/docs/muse-code) and run `muse login`, then enable it in **Settings → Providers** ([setup guide](./docs/user/providers-muse.md))
> - GitHub Copilot: install [Copilot CLI](https://docs.github.com/en/copilot/how-tos/set-up/install-copilot-cli), then enable it in **Settings → Providers** and choose **Sign in** ([setup guide](./docs/user/providers-copilot.md))
> - Other ACP agents: add one from the ACP Registry in **Settings → Providers** ([guide](./docs/user/providers-acp.md))

### Command line

With Node.js 20.11 or newer, run the npm launcher:

```bash
npx kinako-cli@nightly
```

It offers to install the `kinako` command for you. Or install it globally:

```bash
npm install -g kinako-cli@nightly
kinako
```

The launcher downloads the matching CLI archive on first run. CLI builds support macOS, Linux, and Windows, each on x64 and arm64.

To install without npm, on macOS or Linux:

```bash
curl -fsSL https://raw.githubusercontent.com/niranjan94/kinako/main/scripts/install.sh | T3CODE_CHANNEL=nightly sh
```

On Windows, in PowerShell:

```powershell
$env:T3CODE_CHANNEL = "nightly"
irm https://raw.githubusercontent.com/niranjan94/kinako/main/scripts/install.ps1 | iex
```

This fork publishes nightlies only; use the `nightly` npm tag or the channel shown above.

Then run `kinako` to start the server and open the local web app. `kinako service install` keeps it running in the background, and `kinako --help` has the full reference. Update a script install with `kinako update`, a global npm install with `npm install -g kinako-cli@nightly`, or rerun `npx kinako-cli@nightly`.

### Desktop app

Download the installer for your platform from [GitHub Releases](https://github.com/niranjan94/kinako/releases). The app updates itself along the nightly channel.

- **macOS:** signed and notarized; open the `.dmg` and drag Kinako into Applications.
- **Windows:** installers are unsigned, so SmartScreen warns; choose **More info → Run anyway**.
- **Linux:** use the `.AppImage` or install the `.deb` with `sudo apt install ./Kinako-*.deb`.

The upstream package registries (Homebrew, winget, Scoop, AUR, nixpkgs) and the hosted app at app.t3.codes ship upstream's builds, not this fork.

### Mobile app

[Mobile nightlies](./FORK.md#mobile-releases) go to an internal TestFlight group on iOS and Google Play Internal testing on Android, so there is no public download yet. [Kinako Nitro](./FORK.md#nitro-releases), an experimental native client, ships the same way as a separate app.

## Documentation

User and internal docs live in [docs/](./docs). They come from upstream, with Kinako's features and names added. Some pages still say "T3 Code" where they mean this app, and the internal docs also cover upstream-only infrastructure such as T3 Connect.

[All user guides](./docs/user/README.md#documentation-index) · [Install](./docs/user/install.md) · [Remote access](./docs/user/remote-access.md) · [Permissions](./docs/user/permission-modes.md) · [Source control](./docs/user/source-control.md) · [Outside agents](./docs/user/outside-agents.md) · [Updates](./docs/user/updating.md) · [FAQ](./docs/user/faq.md) · [Contributor docs](./docs/README.md#working-on-t3-code)

## Building from source

T3 Code uses [Vite+](https://viteplus.dev/guide/), so install the global `vp` tool first:

```bash
# macOS / Linux
curl -fsSL https://vite.plus | bash
```

```powershell
# Windows
irm https://vite.plus/ps1 | iex
```

Then install dependencies and start the dev server:

```bash
vp i
vp run dev
```

The [development runbook](./docs/operations/00_development.md#first-checkout) covers the rest of a first checkout. The [architecture overview](./docs/internals/01_architecture.md) explains how it works.

## Issues and contributions

Bugs that reproduce on upstream belong [upstream](https://github.com/pingdotgg/t3code/issues). Issues and pull requests here are fine for fork-specific behavior, but I make no promises about acting on them.

## License

The source code is licensed under the [MIT License](./LICENSE). All credit for T3 Code goes to its upstream authors. See upstream’s [Trademark and Branding Policy](./TRADEMARK.md) for its name and branding.
