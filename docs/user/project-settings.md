# Project settings and scheduled tasks

Use the Settings filter to select a machine or project. **All environments** changes connected machines only. **Mixed** means they disagree. Choose the layers icon to inspect overrides. **Inherit** falls back from project to environment, then [`kinako.json`](./t3-json.md), then built-in defaults. A repository without a `kinako.json` has its upstream T3 Code `t3.json` read instead. Appearance and confirmations stay on this device.

In **Settings → Projects** pin, archive or restore a project (under **Organize** on mobile). Connect every machine with that project first. Archiving keeps threads, files and settings.

## Worktree settings

In **Settings → Worktrees**, choose branch naming, submodule depth and the location for new worktrees. If a folder inside another repo can't start a worktree, add the repo root or initialize and commit a separate repo there.

New worktrees contain only tracked files. To bring local files such as `.env*` along, list them in `.gitignore` syntax in **Files to copy**, or commit a `.worktreeinclude` file at the repository root to share the list. That file replaces the setting, and Claude Code and Conductor read it too. Matching git-ignored files are copied from the main checkout before any setup script runs. Files git does not ignore are never copied.

For sparse checkout set `worktreeSparsePatternsPath` in `kinako.json` to a repo-relative file of non-cone Git patterns (Git 2.35+). Select **Skip** for submodules to avoid initializing excluded ones. See [multi-repo projects](./multi-repo-projects.md).

### Storage cleanup

**Settings → Worktrees → Cleanup** is off by default. Choose inactivity, settlement or merge rules. **Settings → Maintenance → Cleanup → Delete now** runs them immediately. Active sessions and shared worktrees are protected.

- **Uncommitted changes** protects tracked edits and untracked files. **Edited tracked files** protects only tracked edits. To keep ignored files like `.env` choose **Any local files**. Even protected worktrees can lose ignored `node_modules` and, except under **Any local files**, tagged caches. Reinstall dependencies manually.
- **Any local files** also protects [files to copy](#worktree-settings) that still exist in the main checkout. Turn off **Delete edited files to copy** to protect copies edited in the worktree too.
- Sending another message recreates a removed worktree on its branch or commit. **Scratch files have no Git recovery.** Inactivity and settlement rules also apply to scratch folders unless they contain a repository or enabled scheduled task.

### Recovery snapshots

With **Edited tracked files**, cleanup also deletes a worktree's untracked files. Turn on **Save a recovery snapshot before deleting** to keep a copy first. It is off by default, can be set per project and appears only with this keep option. Ignored files such as `.env` are not saved. If a snapshot can't be saved, cleanup keeps the worktree and reports the failure.

In **Settings → Maintenance → Recovery snapshots**, **Restore** puts the files back into the thread's worktree as uncommitted changes, recreating the worktree if needed. The worktree must have no uncommitted changes. If the branch has moved on, resolve the conflict markers in conflicting files. Restoring keeps the snapshot until you choose **Discard**. Snapshots expire after 30 days, and only the 3 newest are kept per thread. `git log refs/t3/worktree-snapshots` in the project's repository also shows them.

## Moved project folders

If you move, rename or restore a project's folder, use **Change project path...** in the command palette, **Change path** in the project's settings (also on mobile) or the project's menu in the legacy sidebar instead of adding it again. Enter the path on the machine running the server. From another device you must type it.

- The folder must already exist. Nothing moves on disk. To undo, change the path back.
- Stop running turns, background tasks and checkpoint restores first, and save or discard open file edits. The change is refused until then.
- Threads keep their history and run their next message in the new folder. An agent that can't resume its session there starts a fresh one with the history handed over.
- Worktrees inside the old folder follow it. Others are relinked with `git worktree repair`. If that fails, run it yourself from the new folder.

## Keep the default branch current

Enable **Settings → Source control & issues → Automatically pull** for clean default branches with an upstream. Local changes or commits block the fast-forward, and so does an ignored file that the new commits would replace.

## Scheduled tasks and webhooks

Open **Settings → Scheduled tasks**. Choose a new thread each run, continue one conversation or start fresh in the same thread. **Queue** waits for an active turn. **Steer or start** sends during it where supported. Settle the target to hide it. Archiving blocks runs and deleting it deletes bound tasks.

- **Once** uses your local time and catches up when the server returns. Recurring fixed times use the environment's time zone. A slot more than ten minutes late is missed.
- Use **Run now** to test (except webhooks). Pause or resume from the list. Successful silent checks can settle without a notification.

### Webhook automations

Choose **On webhook** as a task's schedule to trigger runs from external services (e.g., GitHub PR or CI events). A public URL requires a [public route](./remote-access.md#public-routes-with-your-cloudflare-account) on the environment; after saving, copy the URL from the editor. Without one, the editor shows the address your device uses to reach the environment, or only the URL's path. Click **Rotate** to invalidate and replace the URL.

- **Prompt placeholders**: Insert `{{body.path}}`, `{{headers.name}}`, `{{query.name}}`, `{{body}}`, or `{{request}}`. Missing values render empty.
- **Untrusted input protection**: Placeholder values are wrapped in `<webhook-data-…>` tags, and `$`/`@`/leading `/` tokens are neutralized so untrusted payloads can't invoke skills or commands.
- **Signatures** (web/desktop setup): Enable **Require signature** to verify HMAC signatures (for GitHub, keep `x-hub-signature-256`, hex, and `sha256=` prefix with the same secret and `application/json`).
- **Filters**: Add conditions (using paths without braces, e.g. `headers.x-github-event` equals `pull_request`, or `body.action` is one of `opened, reopened`). All filters must match; non-matching requests are logged as **Filtered**.
- **Deduplication & coalescing**: Set a **Duplicate request key** (e.g. `{{headers.delivery-id}}`; ignores repeats for 7 days) or a **Coalesce key** with a 10–3600s window (default 120s; runs once with the latest payload when the window closes). Coalesced updates are rate-limited to 60/min (`HTTP 429`).
- **Offline delivery**: By default, offline environments return an error. Enable **Settings → Sharing & access → Hold webhooks while offline** to buffer T3 Connect webhooks for up to 24 hours, and optionally set **Skip requests older than** on the task.
- **Debugging**: Open **Deliveries** from a task's menu (web/desktop) to inspect recent payloads and rendered prompts.
