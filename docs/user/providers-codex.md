# Codex

Choose **Set up** on the Welcome page or **Settings → Providers → Codex → Sign in**. For another device, enable device code sign-in in ChatGPT security settings and enter the displayed code on the linked page. Alternatively choose **Use API key** or run `codex login` on the host.

## Use multiple accounts

Choose **Settings → Providers → Add provider → Codex** for a second CLI login. Sign in on the host using a fresh directory.

```bash
mkdir -p ~/.codex_personal
CODEX_HOME=~/.codex_personal codex login
```

| Instance       | Config folder | Account folder      |
| -------------- | ------------- | ------------------- |
| Codex Work     | `~/.codex`    | _(leave empty)_     |
| Codex Personal | `~/.codex`    | `~/.codex_personal` |

![Settings → Providers with a Codex instance selected; its Config folder and Account folder fields are highlighted](./images/provider-instance-card.webp)

- Both instances must share the same **Config folder**. Keep the account folder fresh—don't copy your full Codex home into it.
- The second account needs file-based credential storage (`auth.json`); see [OpenAI's credential storage guide](https://learn.chatgpt.com/docs/auth#credential-storage).
- Use a separate **Config folder** (no account folder) if you want completely isolated sessions.

To switch accounts mid-thread, pick another compatible Codex instance sharing the same **Config folder** from the model picker.

## Connect a ChatGPT account

**Add provider → Codex → Connect a ChatGPT account instead** (**ChatGPT** on mobile) runs a separate copy without CLI features such as image generation, subagents and usage windows. If remote sign-in stalls, paste the full localhost redirect into the sign-in panel.

On web or desktop finish work before **Switch to Codex CLI → Switch**. Switching stops running threads and resumes from summaries. Check the CLI login first, especially on the main instance. **Switch back** reverses the choice.

## Features and options

- **Persistent** reasoning can consume limits faster. T3 Code overrides `model_reasoning_effort` when you explicitly select a level.
- For supported accounts enable image generation in new sessions with `-c features.image_generation=true` in **Launch arguments**. For audio install and enable Sound and type `$sound`.
- For MCP OAuth select **Settings → Tools → Sign in**, approve in your browser and paste the redirect into **Finish sign-in**.
- `/feedback <description>` uploads the conversation and Codex logs to OpenAI.

## OpenAI Chrome extension

Using your signed-in Chrome profile via [OpenAI's Chrome extension](https://learn.chatgpt.com/docs/chrome-extension) requires a browser connection for the Codex thread. For remote environments, forward the remote page's port or use a reachable URL—T3 Code's built-in preview browser uses its own separate session.

## Continue a thread in the Codex CLI

To pick up a Codex thread in a terminal, open the thread's menu in the chat header or sidebar and choose **Copy > CLI resume command**, or search the command palette for **Copy CLI resume command**. On mobile, long-press the thread. The command changes into the thread's folder and runs `codex resume` with the thread's session, using the instance's binary and home, including its shadow home. Run it on the machine Kinako's server runs on, and not while the thread is working in Kinako.

## Bring a Codex CLI session into Kinako

To continue a session you started with `codex` in a terminal, search the command palette for **Import CLI session** while in the project, or open the project's settings and choose **Import** under **Terminal sessions**. With per-project thread trees enabled, the project's menu in the sidebar has it too. On mobile, start a new task in the project and choose **Import CLI session**. The list shows sessions started from the project's folder under the instance's Codex home, newest first. Importing one opens a thread with the session's earlier messages, and its next turn resumes the same Codex session. Importing a session again opens its existing thread.

Close the session in the terminal before importing it. A session updated in the last few minutes is marked as possibly still open. The earlier part of the conversation shows its text only, and turns from before the import cannot be diffed or restored. Sessions started from Kinako or from upstream T3 Code, and Codex sub-agent sessions, are not listed.

To bring in sessions from all your folders at once, search the command palette for **Import CLI history**, choose **Import CLI history** when adding a project, or open a project's settings and choose it under **Terminal sessions**. On mobile, start a new task and choose **Import CLI history**. It lists every folder with Claude Code or Codex sessions on the computer the environment runs on, from the last 30 days or a longer period you choose. Select whole folders to import every session in the period, or on desktop and web expand a folder to pick sessions. Folders without a project are added as projects. Sessions import one at a time: **Stop after current** keeps what already finished, and **Retry failed** tries only what failed, showing each failure's reason. Sessions that already have a thread, in any project, are skipped, so running it again is safe, and sessions that may still be open in a terminal are left out unless you pick them. Folders that no longer exist are not listed.
