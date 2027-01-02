# Messages and context

## Attach files

Drag, paste or pick up to 100 files. Mobile also accepts shares from other apps. Uploads start immediately on the thread's machine. Wait for them to finish before sending or reloading.

- Images allow 10 MiB each and 80 MiB total. Other files allow 50 MiB each, up to 2 GiB on web and desktop for local or direct LAN/Tailscale connections. Provider limits still apply. Most agents get a video path. [Antigravity](./providers-antigravity.md#skills-and-attachments) can send video to Gemini.
- On local desktop, **Folder…** gives the agent a path without uploading.
- When answering an agent's **question**, choose **Attach files**, paste an image or tap the mobile attachment button. Only custom answers support files. The 100-file limit covers the entire set of answers. The agent gets saved paths.
- Messages allow 120,000 characters. Pastes of 32 KiB or more become files. `Cmd/Ctrl+Shift+V` pastes inline and **skips [secret detection](./secrets.md)**.

Open a file chip to preview. **Unlock** uses the password on your device. Save a copy before the host file moves or disappears. Right-click media or long-press on mobile for save options. Pause a video for **Copy video frame**.

## Reference work

- Select reply or plan text and choose **Cite**. Select the quote to add a comment. Change live formatting in **Settings → Chat → Rich text composer**.
- Type `@` for a thread, project path or model. A mention leaves the workspace and model unchanged. Agents read referenced threads on demand. Dragging a thread from an unlinked environment attaches a transcript instead.
- On web and desktop, type `#` and a PR number or search term.

## Send while the agent is working

Choose **Settings → Chat → Follow-up behavior → Queue** for the next turn or **Steer** to change the current one where supported. For the opposite action, press `Cmd/Ctrl+Enter` (add Shift if that's your send shortcut) or long-press Send on mobile.

Find queued messages below the conversation or above the mobile composer. **Edit** preserves your draft. **Remove** cancels. **Send now** steers immediately, except for slash commands that must wait. On web and desktop, `Option/Alt+Up` at the start of the draft edits the newest queued message.

After a stop or restart, choose **Resume** in an empty composer to release paused messages. Mobile queues offline and resumes uploads on reconnect.

## Prompt stash

On web and desktop, `Cmd/Ctrl+S` stashes a draft after uploads finish. Press it in an empty composer to restore. Uploaded files require the original environment and expire after 24 hours. Choose **Attach again** if needed. Use Up and Down in an empty composer to recall sent prompts.

## Edit an earlier prompt

Choose **Edit from here** on web or desktop. **Revert and keep changes** rewinds the conversation and preserves files. **Revert files too** restores the checkpoint, **discarding your own later edits**. It requires an unshared worktree. Rewind needs provider support and can't undo external actions.

## Summarize part of a conversation

Free up context window space without starting a new thread. Under a sent message, open the summarize menu next to **Edit from here** on web and desktop, or the compress icon on mobile. Add a focus to steer what the summary keeps. Files and checkpoints don't change.

- **Summarize from here** replaces that message and everything after it in the agent's context. The prompt returns to the composer (attach its files again on mobile). It needs a provider that supports rewind and can't be undone.
- **Summarize up to here** replaces everything before that message. Your draft stays as it is.

Open the **Summarized conversation** marker to read the summary and, for **Summarize from here**, the turns it replaced. After **Summarize up to here**, choose **Restore full context** on the marker to switch the agent back to the full conversation. Turns taken since the summary are handed over.

The thread's model writes the summary. If its provider can't, the model in **Settings → Source Control → Text generation** does.

## Commands and skills

Type `/` for commands or `$` for [skills](./tools.md). Use `:skill-name` to insert editable local instructions. Start provider commands at the beginning of a message.

- `/compact` reduces context where supported, even with the context meter turned off. `/clear` starts a new session with earlier messages still visible.
- `/fork` starts another thread through the last completed reply. Start a message with `/side` or `/btw` to open a [side chat](./thread-sidebar.md#side-chats) for a quick question.
- If a tool change hasn't applied, run **Restart agent session** from the command palette.
- The context meter next to the composer shows how full the context window is. Hover it, or tap it on mobile, to see what fills it. Claude itemizes the window by category. Other providers report how the last request split into cached input, new input and output. Turn it off in **Settings → Chat → Context window indicator** (**Settings → Chat** on mobile).

## Goals

With Codex, Claude, Grok Build, and OpenCode 2.2.5+, send `/goal <criteria>` (for example, `/goal all tests in packages/api pass`) so the agent keeps working across turns until the goal is met.

- `/goal` shows the current goal; `/goal clear` removes it.
- Codex, Grok Build, and OpenCode support `/goal pause` and `/goal resume` (stopping pauses the goal).
- On Claude, stopping ends the current turn but keeps the goal active for your next message.
- Sending a new goal or `/goal resume` while working interrupts the current turn unless queued; `/goal clear` and `/goal pause` interrupt only when the agent is actively working on the goal.

## Suggested follow-ups

Agents can record work they noticed but did not do, such as missing tests, as a card in the conversation. Starting one opens a new thread in the same project with the agent's prompt as its first message. It follows the project's setting for new threads, or pick a new worktree from the current branch or the current checkout for that follow-up. Dismissed cards can be restored.

Every provider supports this. Ask the agent to "suggest follow-ups for anything you skip" to get them more often.

## Custom models and defaults

Choose a default in **Settings → Threads** on web or desktop. A project's available default takes priority over the environment's. Without either, Kinako tries your last selection. Add unlisted models in the provider’s **Models** section under **Settings → Providers** except for Antigravity.

Use Tab or Right Arrow to accept a suggested prompt (space on mobile) or Escape to dismiss. Suggestions use your plan. Disable **Settings → Threads → Suggest next prompt** to stop requests.

## Model settings across environments

Favorites, hidden models, model order, default efforts and custom models are saved on each environment. A change also applies to every connected environment that has the provider with the same ID and type. Built-in providers always match. Custom models sync only where you can manage providers.

Environments that were disconnected or run an older version miss the change. To catch one up, open **Settings → Providers** for it and choose **Copy models from**.

On web or desktop, set a default effort per model in **Settings → Providers → Models**. New selections use it on every client. An explicit effort in a thread or project takes priority. Choose **Provider default** to remove it.

## Switch providers

When switching providers or resuming a fork without native history, repeat essential constraints and reattach files. The new session gets selected history, prioritizing the original request and recent turns. It can retrieve older messages. Attachments and reasoning traces don't transfer. Set `T3CODE_CONTEXT_HANDOFF_TOKEN_CAP` on the server to change the initial allowance (default 16,000 tokens, range 1,024–64,000).

## Activity log

Expand a step to inspect commands and output or **Open diff**. Under **Settings → Chat → Tool calls in chat** (**Appearance** on mobile), hide successful calls or select **Zen** to hide intermediate messages too. Approvals, questions and errors remain visible.

On web and desktop, **Settings → Chat → Screen reader announcements** reads progress. **Screen reader window title** exposes thread and project names on shared screens.

### Catching up on a thread

After a turn ends, a short generated summary helps you scan the thread list. Longer work can also get a recap in the conversation covering the outcome, checks, unfinished work and next action. Simple answers usually don't. A recap can describe progress, waiting or a blocker, so it does not mean the task is finished.

Recaps use the model in **Settings → Source Control → Text generation** and never block your next message. If generation fails, the final answer is still there. Opening the thread does not retry it.

## Read replies aloud

In **Settings → Voice → Read aloud**, choose a device voice, download a model on the environment or select a paid provider. Cloud voices send reply text through your environment to that provider. Check local model licenses before commercial use. Choose **Read aloud** beside a reply to start or stop, or select text → **Read from here**. For dictation see [Voice input](./voice-input.md).
