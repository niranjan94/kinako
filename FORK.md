# Fork maintenance

This repository is a fork of [pingdotgg/t3code](https://github.com/pingdotgg/t3code) that ships as **Kinako**, with its own builds, and sends no traffic to upstream's infrastructure. It installs and runs alongside upstream T3 Code without sharing any state. Remote access is LAN, Tailscale, SSH, and public routes through the user's own Cloudflare tunnel; T3 Connect is not built in.

## Syncing with upstream

`main` holds upstream plus this fork's changes. Upstream comes in by merging, never rebasing, so history keeps its real order and `main` is never rewritten:

```bash
git remote add upstream https://github.com/pingdotgg/t3code.git   # once
git fetch upstream
git checkout main && git pull
git merge upstream/main
git push origin main
```

Resolving conflicts:

- `pnpm-lock.yaml`: never hand-merge it. Take upstream's copy (`git checkout --theirs pnpm-lock.yaml`), then run `pnpm install` to regenerate it.
- `.github/workflows/ci.yml`: take upstream's copy (`git checkout --theirs .github/workflows/ci.yml`), then rerun the CI substitutions below.
- `README.md`: keep this fork's copy (`git checkout --ours README.md`), then port anything from upstream's change that still applies, such as new providers or docs links.

Agents should use the `merge-upstream` skill (`.agents/skills/merge-upstream/`), which scans upstream for changes that touch Kinako's identity before merging and lists the known resolutions.

`git diff upstream/main...main` shows everything this fork changes. Merge before cutting a release so it carries upstream's latest fixes. Check the Actions tab after merging and disable any workflow upstream added.

## What this fork changes

| Change                                                                                                                                                                                                                                                                                                                                                                          | Where                                                                                                                                                                                                                                                                                                                                                                                               |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Product telemetry off by default; upstream PostHog key removed                                                                                                                                                                                                                                                                                                                  | `apps/server/src/telemetry/AnalyticsService.ts`                                                                                                                                                                                                                                                                                                                                                     |
| CLI self-update, `kinako update`, SSH remote installs, mobile environment updates, and install scripts use this repo's releases                                                                                                                                                                                                                                                 | `packages/shared/src/cliRelease.ts`, `scripts/install.sh`, `scripts/install.ps1`                                                                                                                                                                                                                                                                                                                    |
| Model manifest fetched from this repo                                                                                                                                                                                                                                                                                                                                           | `apps/server/src/provider/ModelManifest.ts`                                                                                                                                                                                                                                                                                                                                                         |
| Pairing links stay on the server's own origin instead of `app.t3.codes`                                                                                                                                                                                                                                                                                                         | `apps/web/src/components/settings/pairingUrls.ts`                                                                                                                                                                                                                                                                                                                                                   |
| Copied thread links (web Copy thread, mobile copy link, outside MCP clients) use `kinako.niranjan.io` instead of `app.t3.codes`; the iOS app and desktop link handling claim that domain instead. Upstream's `apps/web/public/.well-known` files are dropped because they name upstream's apps                                                                                  | `packages/shared/src/forkBrand.ts` (`FORK_THREAD_LINK_ORIGIN`), `packages/shared/src/threadLinks.ts`, `packages/shared/src/promptLinks.ts` (`promptLinkAppPath`), `apps/server/src/auth/McpOAuth.ts`, `apps/mobile/app.config.ts`, `apps/mobile/src/App.tsx`                                                                                                                                        |
| `kinako triage` fetches its playbook, clones source, and files issues against this repo                                                                                                                                                                                                                                                                                         | `.github/triage/PLAYBOOK.md`, `apps/server/src/cli/triagePrompt.ts`                                                                                                                                                                                                                                                                                                                                 |
| Desktop release-notes links point at this repo                                                                                                                                                                                                                                                                                                                                  | `apps/web/src/components/desktopUpdate.logic.ts`                                                                                                                                                                                                                                                                                                                                                    |
| `.env.example` no longer carries upstream's production Clerk and relay values                                                                                                                                                                                                                                                                                                   | `.env.example`                                                                                                                                                                                                                                                                                                                                                                                      |
| Upstream CI runs on GitHub-hosted runners instead of Blacksmith, with doubled job timeouts                                                                                                                                                                                                                                                                                      | `.github/workflows/ci.yml`                                                                                                                                                                                                                                                                                                                                                                          |
| Fork nightly release workflow, ending in an iOS TestFlight build                                                                                                                                                                                                                                                                                                                | `.github/workflows/fork-release.yml`, `.github/workflows/fork-ios.yml`                                                                                                                                                                                                                                                                                                                              |
| npm package `kinako-cli` (command `kinako`): upstream's launcher rebranded at build time, published by the fork release; clients check npm for `kinako-cli` and suggest its commands to npm installs. Its npm page shows the repository README, not upstream's server README                                                                                                    | `packages/shared/src/forkBrand.ts` (`FORK_NPM_PACKAGE_NAME`), `scripts/build-npm-launcher.ts`, `apps/server/scripts/cli.ts`, `apps/server/src/cli/invocation.ts`, `apps/web/src/state/npmRelease.ts`, `apps/web/src/versionSkew.ts`                                                                                                                                                                 |
| Settings → About shows the repository and commit a CI build came from                                                                                                                                                                                                                                                                                                           | `apps/web/vite.config.ts`, `apps/web/src/components/settings/SettingsPanels.tsx`                                                                                                                                                                                                                                                                                                                    |
| Kinako identity: display name, `~/.kinako`, `kinako` CLI and release archives, desktop app ID, URL schemes, service names, default ports, managed policy locations, temporary worktree branches (`kinako/<hex>`; legacy `t3/<hex>` still recognized)                                                                                                                            | `packages/shared/src/forkBrand.ts`, imported by each call site; see [Rebrand seams](#rebrand-seams)                                                                                                                                                                                                                                                                                                 |
| Mobile identity: bundle IDs, Apple team, EAS project `@niranjan94/kinako`, no Clerk associated domains                                                                                                                                                                                                                                                                          | `apps/mobile/app.config.ts`, `apps/mobile/eas.json`                                                                                                                                                                                                                                                                                                                                                 |
| Experimental Nitro client identity: `io.niranjan.kinako.nitro` app IDs (plus `.dev`, `.widget`, `.share`), app group `group.io.niranjan.kinako.nitro`, `kinako-nitro` URL schemes, "Kinako Nitro" names. It is a local dev client only (`vp run mobile:install --app nitro`); the fork has no Nitro release, and upstream's `mobile-nitro-cd.yml` stays disabled                | `FORK_NITRO_*` in `packages/shared/src/forkBrand.ts`, `apps/mobile-nitro/ios/ReactNitro.xcodeproj/project.pbxproj`, the `apps/mobile-nitro/ios/*/*.entitlements`, `apps/mobile-nitro/android/app/build.gradle.kts`, `apps/mobile-nitro/android/app/src/main/AndroidManifest.xml`                                                                                                                    |
| PR worktrees are only reused from this environment's own worktree folders, so upstream's are never adopted                                                                                                                                                                                                                                                                      | `apps/server/src/git/GitManager.ts`                                                                                                                                                                                                                                                                                                                                                                 |
| Prompt links are only offered when `VITE_HOSTED_APP_URL` names a hosted app of our own, instead of sharing prompts through `app.t3.codes`                                                                                                                                                                                                                                       | `apps/web/src/components/promptLinks/copyPromptLink.ts`                                                                                                                                                                                                                                                                                                                                             |
| Commits the app makes are authored as `Kinako <kinako@localhost>` (`FORK_GIT_EMAIL`), and new project READMEs link this repo                                                                                                                                                                                                                                                    | `apps/server/src/vcs/GitVcsDriver.ts`, `packages/source-control-github/src/server/githubStackRebase.ts`, `apps/server/src/project/ManagedProjectFolders.ts`                                                                                                                                                                                                                                         |
| The project file is `kinako.json`; upstream's `t3.json` is read only when no `kinako.json` exists, and an invalid `kinako.json` never falls back to it                                                                                                                                                                                                                          | `PROJECT_FILE_NAMES` in `packages/shared/src/t3ProjectFile.ts`, read by `apps/server/src/project/T3ProjectFileLoader.ts`, `apps/server/src/vcs/GitVcsDriverCore.ts`, `apps/web/src/hooks/useT3ProjectFileScripts.ts`, `apps/web/src/lib/t3ProjectFileDefaults.ts`, `apps/web/src/components/settings/SettingsScopeContext.tsx`, `apps/mobile/src/features/threads/use-new-task-project-defaults.ts` |
| SSH-launched servers run under the service launcher, so they update from the app instead of needing `kinako update` on the host. The shared launch record lets only the desktop and route that first launched a server on a host stop it. Upstream changes to the launch or stop script conflict here: keep the launcher start, the shared record, and the legacy adoption loop | `packages/ssh/src/tunnel.ts`, `seed-service-state` in `apps/server/src/cli/sshHelper.ts`, `seedServiceState` in `apps/server/src/serviceLauncher.ts`                                                                                                                                                                                                                                                |
| Session import hides Codex sessions this app or upstream T3 Code started (originator `"T3 Code"`, `t3code_desktop`, or `"Kinako"` from older Kinako builds). The Codex replay harness ignores `clientInfo.name`                                                                                                                                                                 | `apps/server/src/project/AgentSessionScanner.ts`, `packages/effect-codex-app-server/src/replay.ts`                                                                                                                                                                                                                                                                                                  |
| User-visible text names Kinako and `kinako` commands: UI copy, dialogs, permission messages, CLI output, provider status, OAuth pages, the mobile widget. Text only agents read keeps upstream's "T3 Code" (see Rebrand seams). Upgrade hints say `kinako update`, or the `kinako-cli` npm command when the server runs from npm                                                | Call sites import `FORK_DISPLAY_NAME`/`FORK_CLI_NAME` (web components use `APP_BASE_NAME`)                                                                                                                                                                                                                                                                                                          |
| Public routes: the desktop provisions a Cloudflare Tunnel on the user's own account and hands the host only its connector token; the host runs `cloudflared` in its own tunnel runtime instance and advertises the hostname as a `public` direct endpoint                                                                                                                       | `apps/server/src/publicRoute/`, `apps/desktop/src/backend/DesktopCloudflare.ts`, `apps/web/src/components/settings/PublicRouteSettings.tsx`, `packages/contracts/src/publicRoute.ts`, `packages/shared/src/cloudflarePublicRoute.ts`                                                                                                                                                                |
| SnapShot's default capture shortcut is Ctrl+Shift+3 instead of upstream's both Shift keys, so an installed T3 Code and Kinako do not fight over one global shortcut                                                                                                                                                                                                             | `packages/contracts/src/settings.ts`, `apps/desktop/src/snapShot/`                                                                                                                                                                                                                                                                                                                                  |

Merge conflicts come from fork changes that touch the same lines as upstream. Keep new patches out of `package.json` versions, `pnpm-lock.yaml`, upstream workflows, and busy UI files. Prefer new fork-only files and environment variables.

Fork-only migrations live in `apps/server/src/persistence/Migrations/fork/` and record into their own `fork_sql_migrations` ledger (`ForkMigrations.ts`), so upstream migrations keep upstream's ids and merge without renumbering. Fork migrations run after every upstream migration; give a new one the next fork id and record the latest upstream id beside it in `firstRanAfterUpstream` (`ForkMigrations.test.ts`), which checks that later upstream migrations never drop fork schema from existing databases. Builds before this split recorded fork migrations in upstream's ledger at shifted ids; `splitForkMigrationLedger` moves them once on startup, and those older builds refuse to open the database afterwards. The mobile store promotion row is omitted until Kinako has public distribution links.

## Public routes stand in for T3 Connect

T3 Connect is two things: an account service (sign-in, relay discovery, push notifications, agent activity, holding webhooks while offline) and a tunnel that gives a host a public https address. Kinako has no account service, so those features stay hidden. The tunnel part is replaced by public routes, so any upstream feature that only needs a public address must also work when the host has a public route. Prefer T3 Connect's address when both exist, so upstream behavior is unchanged.

Upstream code usually reaches the tunnel through `hasCloudPublicConfig()` on clients, or `CloudManagedEndpointRuntime.inspectConnector` and the relay hook URL on the server. Current fallbacks, each with a test or a client-only gate:

- MCP "Use in another app": `PublicRouteWizard` in `apps/web/src/components/mcp/UseInAnotherAppDialog.tsx`.
- Sharing & access → MCP URL uses the host's live public route before its local address when there is no Connect tunnel.
- Guest share links: `servedHostnames` in `apps/server/src/guest/GuestShareService.ts`.
- Scheduled task webhook URLs: `webhookBaseUrl` in `apps/server/src/scheduledTasks/ScheduledTaskService.ts`.
- Workflow webhooks: `kinako workflow hooks` prints paths served directly by `apps/server/src/scheduledTasks/webhookRoute.ts`. Use the host's public route address with those paths.

## Unauthenticated surface

Kinako hosts can be on the public internet through public routes, so anything a request reaches before a credential check is security-critical here even where upstream treats it as LAN-only. Every upstream merge audits it (`merge-upstream` skill, step 6): `scan-upstream.sh` section 5 lists what upstream changed there, and `scan-upstream.sh --guards` fails if a resolution dropped one of the fork's guards. A new route, body read, cookie, forwarded-header check or pre-auth write from upstream gets a decision in the merge report, and an upstream bug found there gets its own fix commit with a test.

The fork's guards, each with a test that fails without it:

- A global 1 MiB request body cap (`layerUnauthenticatedBodyLimit` in `server.ts`), lifted only after authentication by `withAuthenticatedBodyLimit` in `auth/http.ts`, `http.ts` (OTLP proxy) and `mcp/McpHttpServer.ts`.
- `/oauth/token` checks a DPoP proof statelessly (`checkRequestDpopProof`) and records its replay marker (`recordDpopProofUse` in `EnvironmentAuth.ts`) only after the bootstrap credential resolves.
- Session cookies go through `sessionCookieOptions` in `auth/http.ts`, which marks them `Secure` behind a TLS-terminating proxy.
- The HTTPS redirect and HSTS (`layerForwardedHttps`) apply only to requests through Cloudflare's edge (`cf-ray`), so LAN proxies keep working.

The `surface` and `guards` lists in `.agents/skills/merge-upstream/scripts/scan-upstream.sh` are the authoritative file and guard lists; add a new guard there and here together.

## Rebrand seams

Kinako's identity lives in `packages/shared/src/forkBrand.ts`. Call sites import from it instead of carrying literals, so most upstream changes merge cleanly; a conflict on one of these lines usually means upstream touched the same literal, and the fix is to keep the import. Internal names stay upstream's on purpose: the `@t3tools/*` scope, contract names, and `T3CODE_*` environment variables. Text only agents read also keeps upstream's "T3 Code": MCP tool names and descriptions, the MCP server name, MCP errors returned to agents, and prompts injected into turns such as pull request watch wakes. Commands, paths, and repository URLs inside that text still use Kinako's values, since an agent has to be able to run them. The worktree-local dev state directory is `.kinako` like the home directory; `.t3` stays in `.gitignore` so older worktrees' data is not committed.

The desktop startup recovery window uses the fork's name and releases page from `forkBrand.ts`.

Some files cannot import TypeScript and repeat the values. Re-check them when merging upstream changes to them:

- `scripts/install.sh`, `scripts/install.ps1`: home directory, archive stem, executable and launcher names.
- `apps/server/src/cloud/serviceLauncherClient.ts`: self-update uses `FORK_CLI_NAME` to find POSIX launchers and Windows `.cmd` shims, including the shims recorded by the installer.
- `apps/desktop/scripts/electron-launcher.mjs`: dev display name, bundle ID, URL scheme, and the dev Info.plist permission descriptions.
- `apps/desktop/src/compileCache.ts`: compile cache directory.
- `apps/desktop/gnome-extension/`: extension UUID, D-Bus name and path, allowed client names (mirrored in `apps/desktop/src/snapShot/LinuxSnapShot.ts`).
- `apps/desktop/resources/linux/io.niranjan.kinako.metainfo.xml`, `apps/desktop/package.json` (`productName`).
- `apps/desktop/resources/installer.nsh`: the stage product names (`Kinako (Alpha)`, `Kinako (Beta)`, `Kinako (Nightly)`) the Windows installer matches against running executables.
- `apps/mobile/src/widgets/AgentActivity.tsx`, `apps/mobile/src/widgets/AgentActivityWidget.tsx`, `apps/mobile/src/widgets/SubscriptionUsage.tsx`, `apps/mobile/src/widgets/SubscriptionUsage.android.tsx`: widget deep link scheme and widget text (widgets are serialized, so they cannot import).
- `apps/mobile/modules/t3-native-controls/android/src/main/java/expo/modules/t3nativecontrols/T3NativeControlsModule.kt`: the Android gallery folder matches the name shown by the save confirmation in `apps/mobile/src/state/mediaActions.ts`.
- `apps/web/test/fixtures/terminal-layout/seed.mjs`: the live home (`~/.kinako`) it refuses to write to.
- `apps/server/src/preview/ServerBrowserStream.ts`: the WebSocket close reason uses the Kinako nightly npm launcher if the full browser setup command exceeds the protocol's length limit.
- `SECURITY.md`: the live home (`~/.kinako/userdata`) it tells maintainers to keep out of security tests.
- `apps/web/index.html` (title and splash), `apps/web/src/lib/bootError.ts` (copied standalone by a test, so it cannot import): display name, `kinako` and `npx kinako-cli` triage commands, and the fork repository's issue and release URLs.
- `packages/contracts/src/settings.ts`: default SnapShot shortcut (contracts do not depend on shared).
- `scripts/setup-worktree.ts`: the worktree-local `.kinako` directory for setup markers (it runs before `vp i`, so only Node built-ins exist).
- `scripts/seed-issue-21397.py` and its test: the live `~/.kinako` home it refuses to write into, and the worktree-local `.kinako` source database.
- `.github/workflows/fork-release.yml`, `.github/workflows/release-desktop.yml`: `kinako-*` archive globs.
- `scripts/npm-launcher/t3.mjs` stays byte-identical to upstream's. `LAUNCHER_REBRAND` in `scripts/build-npm-launcher.ts` swaps its home directory, archive stem, release URL, executable name, and messages at build time; the generated package names its launcher `bin/kinako.mjs` and updates the `dist/bin.mjs` compatibility import, and the build fails if upstream changed one of those literals. Add new upstream literals to that list.
- `AGENTS.md`: the Kinako paragraph under the introduction, and the live database path in rule 2 and Test data.
- `.github/triage/PLAYBOOK.md` and its byte-identical copy in `apps/server/src/cli/triagePrompt.ts`: the fork's repository for playbook updates, source clones, and issues, and the `kinako` CLI.
- `docs/user/workflows.md` and `skills/t3-workflows/SKILL.md`: the `~/.kinako/workflows/` directory and `kinako workflow` commands.
- `.agents/skills/launch-video/SKILL.md`: the `kinako-dev` mobile scheme and the warning against editing the live `~/.kinako` home.
- `apps/desktop/src/app/DesktopUserData.ts`, `apps/desktop/src/app/DesktopLegacyLocalStorage.ts`: no import from upstream's desktop profiles. `resolveUserDataPath` copies nothing and `V1_PROFILE_NAMES` stays empty.

`scripts/mobile-behavior/device.ts` targets Kinako's dev app ID and URL scheme through `forkBrand`, just like the native client and E2E runners. `scripts/metrics/mobile` reuses it, so the mobile metrics need no identity of their own.

Thread handoff uses Kinako's Git author and temporary index names. The `refs/t3code/handoff/` namespace is shared with upstream because it travels in the Git bundle.

The shared mark lives in `packages/shared/src/forkBrand.ts`. Run `vp run icons:export` to regenerate the raster icons, Icon Composer layers, and widget asset. The DMG backgrounds and Android activity notification drawable embed the paths directly. See [Brand icons](assets/README.md).

Upstream code that grows a new `t3code://` link, `~/.t3` path, `t3` executable reference, `com.t3tools.t3code` ID, 3773 default, `t3.json` read, or user-visible "T3 Code" string needs the same treatment. Grep for them after each merge.

## Moving from T3 Code to Kinako

Earlier builds of this fork installed as T3 Code and kept their data in `~/.t3`. To move once:

1. Stop the old install: quit the desktop app and run `t3 service uninstall` if you installed the background service.
2. Move the data: `mv ~/.t3 ~/.kinako`. If upstream T3 Code also uses `~/.t3` on this machine, copy instead (`cp -a ~/.t3 ~/.kinako`) and leave upstream's copy alone.
3. Remove the old launcher and app: `rm ~/.local/bin/t3` (if it points into `~/.t3`) and delete the old `T3 Code (Nightly)` app.
4. Install Kinako: `curl -fsSL https://raw.githubusercontent.com/niranjan94/kinako/main/scripts/install.sh | T3CODE_CHANNEL=nightly sh`, then `kinako service install` if you want the background service, and install the Kinako desktop app.

What does not carry over:

- **Saved remote environments in the desktop app** are encrypted with a key tied to the app's name on macOS and Linux. Delete `~/.kinako/userdata/connection-catalog.json` before the first launch and add them again.
- **Paired phones and browsers** stored the old port (3773) and `t3code://` links. Pair them again against port 3873.
- **The "No project" Scratch project** is recorded at `~/.t3/scratch`. Kinako creates a new one under `~/.kinako/scratch`; archive the old entry. Screenshots in older messages also link to `~/.t3/userdata`.
- **SnapShot setup** on Linux (GNOME extension, KDE and Hyprland helpers, Niri and Hyprland bindings) installs under new names. Run setup again from Settings, and remove the old `snap-shot@t3.codes` extension and old bindings unless upstream T3 Code uses them.

Nothing migrates automatically: Kinako never reads `~/.t3` or upstream's desktop profiles (`t3code`, `t3code-v2`), so desktop drafts, layout, and theme start fresh. If you use Tailscale Serve, it now defaults to port 8443.

## CI

GitHub's standard runners are free for public repositories but have half the cores of upstream's Blacksmith machines, so job timeouts are doubled. The web suite also doubles its 15 s per-test timeout for the heaviest browser tests. The single-executable smoke test runs `dist-exe/kinako`. Apply these substitutions in order to upstream's `ci.yml`.

```bash
perl -pi -e 'if (s/blacksmith-\d+vcpu-ubuntu-2404/ubuntu-24.04/ || s/blacksmith-\d+vcpu-macos-\d+/macos-26/) { $d = 1; next } if ($d && s/^(    timeout-minutes: )(\d+)$/$1 . $2 * 2/e) { $d = 0 }' .github/workflows/ci.yml
perl -pi -e 's/^(        run: vp run --filter \@t3tools\/web test)( --shard |$)/$1 --testTimeout=30000 --hookTimeout=30000$2/' .github/workflows/ci.yml
perl -pi -e 's#apps/server/dist-exe/t3 #apps/server/dist-exe/kinako #' .github/workflows/ci.yml
```

CI and `fork-release.yml` use Ubuntu 24.04, matching upstream. Playwright does not support Ubuntu 26.04 yet, so the server browser tests cannot install Chromium there. Linux release artifacts also link against the build machine's glibc, so a 26.04 build would not start on older distributions.

## One-time setup

1. **Actions:** enable Actions for the fork, then disable every upstream workflow except `ci.yml`, `release-desktop.yml`, and `agent-context-budget.yml`. The others expect upstream's runners, secrets, and accounts, and would otherwise queue or fail on every push. `agent-context-budget.yml` fails a pull request that grows `agentContextBudget.json` past `main`'s unless it carries the `agent-context-increase` label, and the fork's own `fork-agent-context-budget.yml` does the same for `agentContextBudget.fork.json`, which holds the bytes Kinako's tools add. Create that label in the fork. `fork-release.yml` calls `release-desktop.yml`, `fork-ios.yml`, and `fork-android.yml`.

   ```bash
   gh workflow list --repo niranjan94/kinako --all --json path --jq '.[].path' \
     | grep -v -e '/ci.yml$' -e fork-release.yml -e fork-ios.yml -e fork-android.yml -e release-desktop.yml -e agent-context-budget.yml \
     | xargs -n1 basename | xargs -I{} gh workflow disable {} --repo niranjan94/kinako
   ```

2. **npm:** `fork-release.yml` publishes `kinako-cli` with npm trusted publishing, so it needs no token, but npm only lets you register a trusted publisher on a package that already exists. Publish the first version by hand while logged in to npm, using the version of an existing nightly release (its tag without the `v`): `node scripts/build-npm-launcher.ts --version <version> && npm publish --access public --tag nightly npm-packages/kinako-cli.tgz`. Then on npmjs.com, under the package's **Settings → Trusted publishing**, add GitHub Actions with repository `niranjan94/kinako` and workflow `fork-release.yml`, with **Allow npm publish** enabled. Until then the **Publish CLI to npm** job fails; the GitHub release and iOS build are unaffected. Complete its first successful workflow publish within two days of creating the trust configuration, or npm expires it. After verifying OIDC publishing works, set the package's **Publishing access** to **Require two-factor authentication and disallow tokens**, as [npm recommends](https://docs.npmjs.com/trusted-publishers/).

## Releasing

This fork ships nightlies only: `main` tracks upstream's `main`, not its release tags, so its builds match upstream's nightly train rather than a stable version.

Public `kinako update` downloads work without a GitHub token. The updater can use `--github-token`, `GH_TOKEN`, or `GITHUB_TOKEN` to fetch a draft preview from the fork's release repository if one exists.

Actions → **Fork release** → Run workflow on `main`, usually after merging upstream and seeing CI pass. The version follows upstream's nightly scheme, `<next patch>-nightly.<UTC date>.<run number>` (for example `0.0.46-nightly.20261013.4`), and the release is published here as a prerelease named `Kinako Nightly <version> (<commit>)`. The workflow builds macOS, Windows, and Linux installers plus CLI archives.

- Install the CLI with `curl -fsSL https://raw.githubusercontent.com/niranjan94/kinako/main/scripts/install.sh | T3CODE_CHANNEL=nightly sh`. Without it the script installs from the stable channel, which this fork does not publish. An installed nightly CLI updates along the nightly channel on its own.
- If only npm publishing fails, rerun **Fork release** on `main` with **cli_release_version** set to the existing release version without `v`. This verifies the release and its checksums and publishes only the launcher, without rebuilding desktop or iOS. It can run while the original iOS job finishes.
- After the GitHub release, the same version is published to npm as `kinako-cli` under the `nightly` dist-tag, so `npx kinako-cli@nightly` runs it. The workflow publishes only from this repository's `main`, uses npm OIDC trusted publishing with provenance on a GitHub-hosted runner, and builds the launcher from an uncached frozen-lockfile install. Its generated manifest points to this public repository, as npm provenance requires. The workflow updates only `nightly`, so use `@nightly` explicitly rather than relying on `latest`.
- The desktop app installs as **Kinako (Nightly)** and follows the nightly update channel on every platform.
- macOS builds are signed and notarized, so they open without warnings. Windows installers are unsigned: SmartScreen warns, choose **More info → Run anyway**.

## Mobile releases

Android nightlies go to Google Play **Internal testing**. After publishing the GitHub release, `fork-release.yml` calls `fork-android.yml` at the same commit. To bootstrap or retry Android on its own, run **Fork Android** on `main`. The job uses the existing `EXPO_TOKEN` to build the production `io.niranjan.kinako` variant locally on a GitHub Ubuntu runner and submit the signed `.aab` with EAS. EAS manages the Android `versionCode`, the upload keystore, and the Play service account key assigned to this package in Expo Credentials. The signed bundle is kept as a workflow artifact for 14 days, including when submission fails. Add testers in Play Console and share the Internal testing opt-in link.

iOS ships to TestFlight only as part of a nightly: once `fork-release.yml` publishes the GitHub release, it calls `fork-ios.yml`, which builds the production variant with `eas build --local` on a GitHub macOS runner and uploads it with `eas submit` to the App Store Connect app `6822450068`. Building on GitHub's runner spends no EAS build credits; EAS only stores the signing credentials and the App Store Connect API key and assigns the build number. Every build lands in the internal TestFlight group "Kinako Nightly", which has automatic distribution on. The marketing version is `version` in `apps/mobile/app.config.ts`. CI on each commit uses nothing from EAS, and upstream's `mobile-eas-*` workflows stay disabled. No over-the-air updates are published.

The job skips itself without the `EXPO_TOKEN` secret, an access token named "kinako-ci" on the `niranjan94` Expo account. Signing is set up by hand rather than through `eas credentials`:

- Apple Developer portal: App IDs `io.niranjan.kinako` (App Groups, Associated Domains, Push Notifications, Sign in with Apple), `io.niranjan.kinako.widgets` and `io.niranjan.kinako.sharing` (App Groups), all in app group `group.io.niranjan.kinako`. Each has an App Store profile ("Kinako iOS App Store", "Kinako iOS Widgets App Store", "Kinako iOS Share Extension App Store") on the iOS Distribution certificate `11F00A1A…`, all expiring 2027-06-02.
- expo.dev → kinako → Credentials: one iOS entry per bundle ID with that certificate (already stored on the account), its uploaded profile, and the account's "EAS" App Store Connect API key (`87C7QBTG4T`) for submission.

When the profiles expire, or after changing a capability on any of these App IDs, regenerate the affected profiles in the portal and upload them to the matching expo.dev entries. Changing a capability on `io.niranjan.kinako` also invalidates the desktop "Kinako Developer ID" profile: regenerate it and update `MACOS_PROVISIONING_PROFILE` with `base64 -i Kinako_Developer_ID.provisionprofile | tr -d '\n' | gh secret set MACOS_PROVISIONING_PROFILE`.

The production bundle ID is also the desktop App ID. EAS turns off any App ID capability missing from the iOS entitlements, so the app declares `webcredentials:kinako.niranjan.io` to keep Associated Domains on for the desktop Developer ID profile.

## Signing

### macOS

`release-desktop.yml` signs and notarizes whenever the secrets below are present. Signing uses a Developer ID Application certificate created only for CI (`5RKVW6D5F2`, team `6456AUQBLS`, G2 intermediate, expires 2031-09-17), not the maintainer's personal one, so revoking it affects nothing else. Its private key exists only in the `CSC_LINK` secret.

| Name                         | Kind     | Holds                                                                                                                                      |
| ---------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `CSC_LINK`                   | secret   | Base64 `.p12` of the CI certificate and its key                                                                                            |
| `CSC_KEY_PASSWORD`           | secret   | Password of that `.p12`                                                                                                                    |
| `MACOS_PROVISIONING_PROFILE` | secret   | Base64 Developer ID profile "Kinako Developer ID" for App ID `io.niranjan.kinako` (Associated Domains enabled), tied to the CI certificate |
| `APPLE_API_KEY`              | secret   | Contents of the App Store Connect team key "Kinako notarization" (`.p8`, Developer role)                                                   |
| `APPLE_API_KEY_ID`           | secret   | `38ZR36XBRG`                                                                                                                               |
| `APPLE_API_ISSUER`           | secret   | Issuer ID shown on App Store Connect → Users and Access → Integrations                                                                     |
| `APPLE_TEAM_ID`              | variable | `6456AUQBLS`                                                                                                                               |
| `CLERK_PASSKEY_RP_DOMAINS`   | variable | `kinako.niranjan.io`                                                                                                                       |

A signed build refuses to start without a passkey domain, which upstream derives from its Clerk key. Without Clerk the fork names `kinako.niranjan.io`. GitHub Pages serves it from the `gh-pages` branch, which holds the `CNAME`, the `apple-app-site-association` file (`webcredentials` for the desktop app and the three iOS bundle IDs, and `applinks` for `/threads/*`), and a `404.html` that opens a copied thread link in the desktop or mobile app through `kinako://`. Android uses that page for copied thread links. Edit that branch when the bundle IDs change.

To replace the certificate (expiry, leak, or loss):

1. Generate a key and CSR locally with `openssl`, leaving the email out of the subject.
2. In Certificates, Identifiers & Profiles, create a **Developer ID Application** certificate on the **G2 Sub-CA** from the CSR, and revoke the old one.
3. Edit the "Kinako Developer ID" profile to use the new certificate and download it.
4. Bundle the key and certificate into a `.p12` with `openssl pkcs12 -export`, then update `CSC_LINK`, `CSC_KEY_PASSWORD`, and `MACOS_PROVISIONING_PROFILE`. Delete the local files.

Apps already notarized keep working after the certificate expires; only new builds need the replacement.

### Windows

Unsigned. Adding the Azure Trusted Signing secrets that `release-desktop.yml` reads (`AZURE_*`) turns it on without workflow changes.

## Not covered yet

- The Clerk config plugin is still loaded in the mobile app even though the fork does not use Clerk.
- Upstream links left as-is because they are user-initiated: marketing and legal pages (mobile Settings → Legal), the triage playbook, and the `app.t3.codes` entry in `packages/shared/src/providerAuthReturnUrl.ts`.
- "T3" left on purpose: names providers and models read (client names and titles sent to Codex, Claude, Antigravity, Muse and other providers, the ChatGPT sign-in `agent_name_hint`, Cursor agent and API key names, OpenCode session titles, the MCP OAuth `resource_name`, reasons sent back to a provider) and all system prompts, agent instructions and MCP tool descriptions, including the "T3 thread" and "T3-owned" terms that pair with the `t3_*` tool names (the triage playbook alone names Kinako, because the agent diagnoses a Kinako install); T3 Connect strings (Connect is not built in); protocol and storage identifiers (`t3_*` MCP tools, `t3code:*` keys, `T3CODE_*` variables, the `owner: "t3"` credential binding).
