# Remote access

Drive Kinako from your phone, browser, or another desktop app while your agents run on a host computer or server. The host must stay awake and running while you work.

A host stays awake while agents work unless you turn that off; see [Keep the computer awake](./background-service.md#keep-the-computer-awake).

## T3 Connect

T3 Connect is upstream T3 Code’s hosted service. In Kinako, use a [public route](#public-routes-with-your-cloudflare-account) to reach your host over the internet.

When a device can reach the host over your LAN or Tailscale, the desktop and mobile apps connect directly, which is faster and allows attachments up to 2 GB. This needs no setup. On Windows, allow Kinako when Windows Firewall asks.

- **Desktop host**: Open **Settings → Sharing & access**, sign in, and turn on **T3 Connect**. Closing the desktop app's last window stops its local server unless you turn on **Settings → Labs → Keep running in tray** on Windows or Linux; then T3 Code keeps running in the system tray until you choose **Quit** from the tray icon. Use the [background service](./background-service.md) for unattended access.
- **CLI / headless host**: Run `t3 up` (or `t3 connect` / `t3 up --connect --lan --yes` for non-interactive scripts) and complete the printed sign-in link on any device. Check status with `t3 status [--json]`.
- **Other devices**: Sign in to the same T3 Connect account. Every environment on the account is added and connects by itself. To leave one out on a device, switch it off or remove it in **Settings → Environments**. A removed environment stays removed on that device until you add it again or sign out.

On Linux, **Keep running in tray** needs a desktop with a system tray. Without one, closing the window quits T3 Code.

While T3 Code is hidden in the tray, it can still notify you when a thread finishes or needs you. If notifications are off, choose **Turn on notifications** next to the setting.

### Add a machine without signing in on it

On the machine you want to add, run this command with a verified email address on your T3 account. Check the address carefully. Whoever owns it can approve the request and control this machine.

```sh
t3 connect --for you@example.com
```

Save the code the command prints. You can close the terminal. In the T3 Code desktop app, click the T3 Connect notification to review the request. The machine supplies its own name. Only select **Add machine** if the code matches the one you saved. The background service connects it automatically.

Closing the notification, selecting **Not now**, or rejecting a request mutes join notifications for this account on this desktop for 24 hours. Requests made during that time stay silent. To turn off these notifications, go to **Settings → General → Notifications → T3 Connect join requests**.

To review pending requests on any signed-in device, open your account menu → **T3 Connect**. Requests last up to 7 days and can expire earlier if the list fills up. If your request disappears before you approve it, run the command again and compare the new code.

Run `t3 connect request status` to check progress or `t3 connect request cancel` to withdraw the request. If setup fails after the machine uses your approval, run the command again and approve the new code.

### Name your environments

Environments use their machine's name. To rename one on every device, choose **Rename…** from its menu in **Settings → Environments** (on mobile, open it and tap its name; tap its icon to change that), run `kinako environment name "Big Box"` on the host, or set `"environmentName"` in its `userdata/settings.json`. Connected devices show the new name right away.

### Approve new devices

By default, any device signed into your T3 Connect account can connect. Turn on **Require approval for new devices** in **Settings → Sharing & access** on the host so new devices must present a short code (valid 10 minutes) that you approve from an existing device or via `t3 auth connect-device approve <code>`. Revoke devices anytime in **Settings → Sharing & access** or `t3 auth connect-device revoke <code>`.

### More machines with T3 Chat

Free T3 Connect accounts can link up to **3 host machines** (phones and browsers don't count). Link a paid T3 Chat account from your account menu → **T3 Chat → Link T3 Chat** to raise the limit to **10** (Pro) or **100** (Premier).

## Pair over a LAN or private network

- **Desktop host**: Enable **Settings → Sharing & access → Network access** (restarts desktop) and create a one-time pairing link.
- **CLI host**. Run `kinako up --lan` for the background service or `kinako serve --lan` for a foreground server, then run `kinako pair` to generate a QR code and pairing URL. `kinako://pair` opens in the Kinako app.
- **Hosted web app (`app.t3.codes`)**: Requires an HTTPS endpoint (T3 Connect or Tailscale HTTPS). For plain HTTP on a LAN, open the direct pairing URL in a local browser or pair from the desktop/mobile app. For custom CAs on Android, install the CA certificate in Android security settings.
- **Session lifetime**: Paired devices stay signed in while active; sessions unused for 30 days must re-pair.

### Reach one machine several ways

A host can have multiple routes (LAN, Tailscale, VPN, public URL, SSH, T3 Connect). T3 Code learns LAN and Tailscale routes from any host that has T3 Connect or network access on. It reconnects over the route that worked last, then moves to a higher-priority route once that one is connected, so switching never interrupts your session. Reorder or add routes in **Settings → Environments** (**Add route**). On mobile, open the environment and hold a route to drag it; tap a route for its address and to remove it.

While the machine is connected and your session there can manage access, **Add route** needs only the address: leave the pairing code empty and the machine issues one over its current connection. In the web and desktop apps, a live [public route](#public-routes-with-your-cloudflare-account) that is not saved yet shows in the route list with **Add**.

Routes T3 Code finds for a machine you added through T3 Connect still sign in through T3 Connect. During a T3 Connect outage they keep working for up to a day on a device that is still signed in to your T3 account, if the device and the machine both run a version that supports this and the machine's tunnel is up. Otherwise they stop working within an hour. To make one independent, choose **Pair directly** on that route while you are connected through T3 Connect. The button appears only when the machine runs a T3 Code version that supports it; update the machine if you don't see it. The host then lists this device under **Sharing & access** like any paired device, and you can revoke it there. Signing out of T3 Connect, or switching accounts, removes these routes from the device.

### Tailscale HTTPS

Join both devices to a tailnet with [MagicDNS and HTTPS certificates](https://tailscale.com/docs/how-to/set-up-https-certificates) enabled (on Linux, grant [operator permission](https://tailscale.com/docs/reference/troubleshooting/linux/linux-operator-permission)).

- **Desktop**: Enable **Settings → Sharing & access → Tailscale HTTPS**. In WSL-only mode, sign in to Tailscale on Windows and keep WSL localhost forwarding enabled.
- **CLI**. Run `kinako serve --tailscale-serve` or `kinako pair --tailscale`. The default HTTPS port is 8443. Use `--tailscale-serve-port` to change it. To remove the default route, run `tailscale serve --https=8443 --set-path=/ off`.

### Balance new threads across machines

On web and desktop with 2+ connected machines, enable **Settings → Environments → Load balancing** (per client) to auto-select a host for new threads in shared projects. Set each machine to **Prefer**, **Normal**, **Less often**, or **Manual only**.

### Machines that are often offline

T3 Code learns which machines stay online. A machine that is online less than 22 hours on most days, such as a laptop, counts as often offline after two days of use. While another machine is connected or connecting, mobile loads without waiting for it and does not report it as failing to connect. Load balancing picks it only when no other machine can take the thread, also while it is online. There is no setting.

## Public routes with your Cloudflare account

A public route makes an environment reachable from anywhere, including a phone on mobile data, through a Cloudflare Tunnel on your own Cloudflare account and domain. Nothing runs on a VPN, no router ports open, and Cloudflare's free plan covers it. You need a domain whose DNS is on Cloudflare.

Set it up from the desktop app:

1. Open **Settings → Environments → Public routes** and select **Create an API token**. The link opens Cloudflare with these permissions filled in; check they are all there before creating the token:
   - Account · Cloudflare Tunnel · Edit
   - Zone · DNS · Edit
   - Zone · Zone · Read
2. Paste the token and select **Connect**, then choose the domain if the token can see more than one. The token stays on this computer, encrypted by the operating system. The machines you expose never receive it.
3. Turn on **Public route** for an environment: under **Settings → Sharing & access**, choosing a remote one with **Showing access for**. Remote environments added over SSH work too; the host only needs outbound internet access.

Each route gets a long random address such as `https://kn-….example.com`. Nobody needs to type it:

- **Add to phone** shows a QR code with the address and a one-time pairing code. The code expires after five minutes and does not grant terminal control.
- A phone already paired over your local network or Tailscale learns the public route the next time it connects, and uses it when the other routes are out of reach.

Anyone who learns the address reaches the environment's sign-in, the same as with T3 Connect; pairing codes and sessions still protect it. If an address leaks, select **Rotate address**. The old address keeps working for ten minutes so connected devices can move over, then stops.

### Webhooks only

If you only need outside services to call your scheduled task and [workflow](./workflows.md) webhooks, choose **Webhooks only** under **Public route**. The address then answers nothing else, so devices, guest links, and hosted agents cannot use it, and you reach the environment another way, such as [iroh](#iroh) or Tailscale. Cloudflare can still read the webhook requests themselves. Changing an existing route keeps its address. The option appears once the environment runs a version that supports it.

To remove a route, turn off **Public route**. The host stops its connector, and the desktop deletes the tunnel and its DNS record, even if the host is offline. **Public routes** also lists every tunnel this app created on the account, including ones whose environment is gone, so you can delete them. Disconnecting Cloudflare leaves existing routes running; delete their tunnels first if you want them gone.

## iroh

[iroh](https://www.iroh.computer) connects the desktop app to an environment directly, encrypted end to end, with no VPN, domain, or account. It works alongside every other route, including a public route. Web browsers cannot use it.

Turn on **iroh** in **Settings → Sharing & access** for the environment. Desktop apps already paired with it learn the address the next time they connect. [Linked environments](#link-another-environment) can use it too: link them while iroh is on, and agents reach the other machine over it. If the linking server sends its requests through a proxy, add `127.0.0.1` to `NO_PROXY` first.

**Options** covers the rest:

- **Relays** help devices find each other and carry the traffic when no direct path works. They cannot read it, but they see network addresses, times, and amounts. iroh's public relays are rate-limited and meant for light use. You can enter your own instead, or use none, which works only where devices can reach the environment's network address.
- **UDP port** fixes the port so you can forward it on your router, which makes direct connections more likely.
- **Who can connect** decides whether an unknown device gets as far as signing in. With **Approved devices only**, a new device or linked environment is turned away once and then listed under **iroh** for you to approve. Removing one cuts it off at once.

**New ID** replaces the environment's identity, so its old address stops working immediately.

## Desktop-managed SSH

In the desktop app, open **Settings → Environments → Add environment → SSH** and enter a host or SSH alias (e.g. `user@example.com`). Kinako downloads its server to `~/.kinako/runtime` on the Linux or macOS host, starts or reuses a server, and manages port forwarding automatically.

- Provider CLIs must be on a non-interactive login shell's `PATH` (check with `ssh user@example.com 'sh -lc "command -v claude codex"'`).
- For 2FA/Duo hosts on macOS/Linux, enable SSH `ControlMaster` in `~/.ssh/config` and open a terminal SSH session first.
- When the server falls behind the app, update it from the app like any other environment. A server the app launched over SSH downloads the new version and restarts itself; there is nothing to run on the host.
- The server listens only on the host's loopback address. To pair a phone or another computer with it directly, open **Settings → Sharing & access**, choose the environment in **Showing access for**, and turn on **Network access**. The server restarts on the host's network, and new pairing links offer a QR code for each of its LAN and Tailscale addresses. The setting belongs to the host; a server you started on the host yourself keeps its own binding.
- Revoke unused SSH sessions in **Settings → Sharing & access** or `kinako auth session revoke <id>`.
- If you open the Kinako app on the host itself while a server started over SSH uses the host's default Kinako home, the app stops that server and uses the home, and the SSH environment reconnects to the app's server. This interrupts work running on that server. A server from a newer Kinako version is left running, and the app explains how to stop it.

## Browser on a remote environment

Browser tabs belong to the host environment so you and your agents share them from any device.

- **Streaming & local loading**: Web and mobile stream tabs from the host. In the desktop app, tabs you open for a remote environment load locally while routing `localhost` requests to the host over the **preview tunnel** (so element picker and annotations work locally).
- **Port forwarding (desktop)**: Forward any remote host port to your local `localhost` via the thread's **Servers** list or **Forwarded ports** in the command palette (`Cmd/Ctrl-click` forwards and opens in your browser).
- **Open on this device (mobile)**: Tap **Open on this device** on a streamed `localhost` tab or long-press a `localhost` link in chat for native touch scrolling.
- **Disable preview tunnel**: Turn off **Settings → Sharing & access → Preview tunnel** on the host (or via [managed policy](./managed-policy.md#other-capabilities)) to disable port forwarding and **Open on this device** (streamed tabs continue working).
- **Take control**: Click **Take control** before typing into an agent's tab, and release control when done.
- **Local servers**: T3 Code lists listening ports from your terminals and agents as `http://localhost:<port>` (set a script's **Preview URL** for HTTPS or subpaths). Disable discovery with `T3CODE_PORT_DISCOVERY=0`.

### Browser host setup

The first server browser tab downloads ~120 MB headless Chromium (shared with [HTML renders](./html-renders.md)). On Ubuntu 23.10+ or minimal Linux containers, run the one-time setup command on the host:

```sh
sudo kinako browser setup
```

This installs an AppArmor profile for Chrome's sandbox plus missing libraries and fonts. Never run the T3 server as root (Chrome's sandbox rejects root); if sandboxing is impossible on your host, set `T3CODE_SERVER_BROWSER_SANDBOX=0` in the server environment and restart.

## Link another environment

Link two T3 Code machines so agents on one can launch, message, delegate to, and manage threads on the other.

1. On the source machine, open **Settings → Environments → Linked environments → Link** (or drag from one machine's `+` to another on the Environments map, or run `kinako environment link <address> --pairing-code <code> --access <mode>`). Use **Link several…** or `--from <file>` for batch linking (make each code with `kinako pair` on that machine). Update both machines first: older versions refuse links unless **Settings → Labs → Linked environments** is on (or `"linkedEnvironmentsEnabled": true` in `userdata/settings.json`, `~/.kinako/userdata/settings.json` by default).
2. Links are one-way (tick **Also link … back** for two-way) and do not chain. Links expire after 30 days of inactivity and can be revoked in **Settings → Sharing & access** or **Forget**.

- **Access boundary**: Agents never get more permissions on the target than the link's access level or their own thread mode. Below Full access, linked agents can only modify threads they started and skip project setup scripts.
- **Delegation**: Agents can target a linked machine with `delegate_task`, or ask you to link an unlinked machine via an in-thread approval card.
- **Plain HTTP on a LAN**: A link can use a machine's plain `http://` IP address in a private range (`10.x`, `172.16–31.x`, `192.168.x`) when it is the only kind of address offered. If you also offer an HTTPS, Tailscale, or T3 Connect address, as picking a machine from the list does when it has one, the link uses only that and never falls back to plain HTTP. Forget an existing encrypted link before switching to plain HTTP. Plain HTTP to any other address or hostname is refused, except loopback and Tailscale addresses. If the server sends its requests through a proxy, add the exact LAN address to `NO_PROXY` (ranges like `192.168.0.0/16` don't work). Otherwise the link's credentials pass through the proxy unencrypted.

### Read a linked machine's threads

Open a delegated task or thread link on a linked machine to follow it live (read-only) in the right panel without pairing your client directly. Click **Connect to interact** to pair and take action (one-click if the link has Full access and you can manage access). Files, images, and HTML renders stay on the remote machine until you connect directly.

### Continue a thread on another machine

A thread can move to a linked machine with its conversation and its code: commits you have not pushed, uncommitted edits and new files. Choose **Continue on another machine** from the thread's menu or the command palette (the thread's long-press menu on mobile), then pick the machine. The thread has to be idle.

You can also tell the agent to move it, for example "I need to wrap up, move this to my VPS". The agent can only ask: a card in the thread lets you pick the machine and confirm, or decline. Once you accept, the agent finishes its reply, then the thread moves and picks up where it said it would. Sending a message before then cancels the move.

If you choose a machine this app is connected to and it still needs a link, you can set up that link from the move card. If the project is missing, choose **Add project and move** to clone it on the destination as part of the move.

A **No project** thread continues in its own new folder under **No project** on the other machine. Update T3 Code on both machines first. The folder can contain up to 10,000 files and folders and must fit in a 50 MiB transfer. Files excluded by `.gitignore`, `.env` files and their variants, and `node_modules` stay behind. The move stops if the folder contains links, special files, nested Git repositories, or names with colons or backslashes. If the other machine treats two names as the same file, the move also stops. In both cases the original thread stays active.

A Git checkout continues in a new worktree of the project with the same repository. After either kind of move, the copy here becomes read-only with a way to open it there.

If the thread's branch is already checked out on the other machine, that checkout is left alone and the new worktree starts without a branch, on the thread's commit. Scheduled tasks that send to the thread stay on this machine and turn off the next time they run, so create them again on the other machine. Ignored files such as `.env` stay behind, and a move larger than 50 MB asks you to push the branch first. A long conversation arrives with its most recent messages. Review comments, terminal excerpts and page annotations come along when T3 Code is up to date on both machines. Submodules are checked out on the other machine from their remotes according to its worktree submodule setting (a move with uncommitted submodule or parent gitlink changes is refused if that setting is **Skip**—commit the parent gitlink change or choose another submodule setting on the other machine), so commit and push any changes inside a submodule first; run `git submodule init -- <path>` there if you later run Git submodule commands in the moved worktree.

If the other machine's branch is not checked out there and has commits this one lacks, the move is refused and nothing changes on either side. Outside **No project**, the thread's folder must be a Git repository with at least one commit.

Update T3 Code on both machines before moving a thread with Git LFS files or subagent branches. Stage any renames, copies or deletions of LFS files before moving. Commit and push new or changed LFS content first. LFS files inside a submodule cannot move.

Git LFS files arrive as pointers. To download their contents, the other machine needs Git LFS installed and a trusted LFS endpoint. If the agent cannot verify the endpoint, it will ask you to confirm it before downloading.

Let subagents finish or stop them before moving. Their threads stay on the original machine. The conversation brings their tasks and last reports, with shorter summaries for older tasks when space is limited.

If a subagent’s separate checkout has only pushed commits that the thread’s branch lacks, the report gives the remote commit. Unpushed work travels as a branch named `t3code/moved/…`. Its last commit includes any uncommitted changes. If the staged version differed, the preceding commit preserves it. These branches travel with the thread on later moves. The report lists work left behind, for example when a checkout contains unpushed LFS files or the bundle would exceed 50 MB.

If the other machine has one of these subagent branches checked out at a different commit, the move is refused. Switch that worktree to another branch before you try again.

Over a link with less than full access, the thread arrives limited the way that link's delegated work is: it runs at most in the link's mode, and its agent cannot change your other threads there or use that machine's links. Moving it from an app that is also connected to the other machine lifts this. Otherwise open the thread there and choose **Make it a normal thread**.

## Manage or revoke access

Manage pairing links and active client sessions in **Settings → Sharing & access** or via `kinako auth --help`. From another device, open **Clients** on a saved environment’s row. Your client needs access permissions there, which environments added over SSH grant automatically. SSH routes share a pairing code because only the device with the SSH connection can reach them.

The page covers every environment at once. It lists each client once, with when it last connected to each environment, followed by the pairing links still open. Pick one environment at the top on web and desktop, or in the filter on mobile, to see only that one; on web and desktop this also shows what belongs to that computer, such as network access and its MCP address.

The switches below, such as **Require approval** and the managed tunnel, change every environment shown that allows it. A switch is off and says "Mixed" while environments differ; turning it on turns it on everywhere. Most phones can turn a tunnel off but not on again, so the app asks first.

Open a device to revoke it on every environment shown that lists it and that you can manage. **Sign out all other clients** signs out every client except this one, ends unused pairing links, and breaks the links other machines have to these environments. The app names any environment where a client may still have access, so you can try again there. Clients that only look alike stay separate sessions, because Kinako can't tell whether they are the same device. If a device you revoke is also listed as a separate client, revoke that one too.

- **Scoped tokens**. Pass `--scope <scope>` to `kinako pair`, `kinako auth pairing create`, or `kinako auth session issue` to restrict permissions. Repeat the flag for each scope you want to grant. Re-pair with a fresh link to change an existing client’s scopes.
- **Deregister from T3 Connect**: Open your account menu → **T3 Connect → Deregister** (or `t3 connect unlink` / `t3 connect logout` on CLI hosts). Your other devices drop it the next time they check your account, and keep any connection you added another way. Restarting the machine does not add it back: link it again to do that. Idle tunnels are automatically cleaned up after 5–10 minutes offline and recreated on reconnect (hosts on older versions offline for 7+ days need an update first).
- Treat pairing URLs and codes as passwords—never paste them into logs or screenshots.

## Desktop app as a remote only

Switch off **Settings → Environments → Local environment** in the desktop app to run with no local server, WSL backend, or incoming connections while continuing to drive remote hosts (if a local background service uses the same T3 home, **Open in** still works locally).

## Open files from a Syncthing share

Turn on **Settings → Environments → Syncthing** on the client where you want to open local copies. The integration is off by default.

Open **Settings → Projects → Syncthing shares** for the project to see the matched folders and their paths on both machines.

If the same Git project is registered in the environment on this computer and in a remote environment, Kinako can find local copies of Git-ignored files in folders you already share directly with Syncthing. Right-click a file link, file tab, or file explorer entry in a remote **Current checkout** thread to open or reveal the local copy, or choose **Copy local path**.

Make the `syncthing` CLI available on the Kinako server's `PATH` on both machines. Kinako uses the CLI's existing local configuration. If Syncthing uses a custom home directory, set `STHOMEDIR` in the Kinako server's environment. For a Syncthing instance running under a different account or in a container, set `STGUIADDRESS` and `STGUIAPIKEY` there and make sure its folder paths are accessible to Kinako. The local actions appear when both instances have indexed the file and the local copy exists.

## Troubleshooting

See [T3 Connect troubleshooting](./t3-connect-troubleshooting.md) for step-by-step connection diagnostics, and [Outside agents](./outside-agents.md) for MCP connections.
