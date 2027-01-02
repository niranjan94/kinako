# Prompt links

A prompt link opens Kinako with a prefilled draft, which is useful for sharing prompts. Some sites, including GitHub, do not make `kinako://` links clickable, so share them as text there.

Links **never** auto-send or change your permission mode, branch, or worktree. They only open a draft for you to review and send.

## Create a link

Write the link by hand and URL-encode the prompt, for example with `encodeURIComponent`:

```text
kinako://new?prompt=Rate%20my%20swearing
kinako://new?prompt=Fix%20the%20build&repo=owner/name&provider=codex&model=gpt-5.5
kinako://new?pr=owner/name/123&prompt=Fix%20the%20failing%20check
```

| Parameter  | Description                                                       |
| ---------- | ----------------------------------------------------------------- |
| `prompt`   | Draft text (up to 8,000 characters). Required unless `pr` is set. |
| `repo`     | Repository: `owner/name` on GitHub, or a repository URL.          |
| `provider` | Provider ID (e.g. `codex`, `claude`).                             |
| `model`    | Model ID or name for that provider.                               |
| `pr`       | Pull request: `owner/name/123` on GitHub, or a pull request URL.  |

**Copy prompt link** appears in the command palette and on sent messages only in a custom build that sets `VITE_HOSTED_APP_URL` to its own hosted web app. Released Kinako builds have no hosted app, so they do not show it.

## How links open

A `kinako://` link opens the installed Kinako desktop or mobile app. Links on `app.t3.codes` belong to T3 Code and do not open Kinako.

- **No `repo`**: Opens a no-project draft on your last-used machine.
- **`repo`**: Opens in your most recent project for that repo (or offers **Clone** / **Use without project**).
- **`provider` / `model`**: Applied if configured; otherwise falls back to your default with a notice.
- **`pr`**: Opens the thread linked to that PR, or prepares a new worktree draft on the PR branch after you confirm checkout.
- **Thread prompt link** (`kinako://threads/<environment>/<thread>?prompt=…`): Prefills that thread's composer (asks before overwriting an existing draft).

`repo` and `pr` URLs work on any source control host Kinako supports, such as GitLab or Bitbucket Cloud. A self-hosted server at an address like `git.example.com` works once you have a project from it and that project's machine is [signed in to the server](./source-control.md). Links to other hosts are refused, and a repository off GitHub is always shown with its host.

Kinako strips invisible characters (such as zero-width and hidden tag characters) and warns you if a prompt contained them.

## Share a thread

**Copy thread** copies a link (`https://kinako.niranjan.io/threads/<environment>/<thread>`) that opens in Kinako on desktop, web, or mobile and pastes into any composer as a thread chip. Only someone connected to the machine running that thread can view it.
