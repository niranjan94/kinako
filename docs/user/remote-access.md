# Remote access

On the host, [install and sign in to an agent](./install.md#providers) and keep the computer awake. It [stays awake while agents work](./background-service.md#keep-the-computer-awake) unless you turn that off. Install the [mobile app](./install.md#mobile-app), use a browser or open Kinako on another desktop.

Kinako does not include T3 Connect, upstream T3 Code's hosted service. Choose a route:

| Route                                                       | Use it for                                                                      |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------- |
| [LAN or Tailscale](#pair-over-a-lan-or-private-network)     | Devices on the same network or tailnet                                          |
| [Public route](#public-routes-with-your-cloudflare-account) | Any device over the internet, through your own Cloudflare account               |
| [iroh](#iroh)                                               | Desktop and mobile apps and linked environments, with no VPN, domain or account |
| [SSH](#desktop-managed-ssh)                                 | A Linux or macOS host you can already reach over SSH, from the desktop          |

Keep the desktop app open or install the [background service](./background-service.md) for unattended use. On Windows and Linux with a system tray, **Settings → Labs → Keep running in tray** lets you close the last window.

Rename a host in **Settings → Environments** or run `kinako environment name "Big Box"`.

## Pair over a LAN or private network

No account required. Only use plain HTTP on a trusted network. **Keep pairing links and codes private.**

1. On desktop enable **Settings → Sharing & access → Network access**, restart and create a one-time pairing link. On a CLI host use `kinako up --lan` for the background service or `kinako serve --lan` in the foreground, then `kinako pair`.
2. On the phone add an environment and choose **Scan QR code** or paste the link, then connect. On a computer open the pairing URL. `kinako://pair` links open in the Kinako app.
3. After 30 days of inactivity, pair again. For a lost link, [revoke it and any unknown sessions](#manage-or-revoke-access) before making another.

### Reach one machine several ways

Desktop and mobile prefer direct LAN or Tailscale routes when reachable. **An automatic LAN route can use unencrypted HTTP.** On untrusted networks, turn off desktop **Network access** or [bind the background service to loopback](./background-service.md#local-network-access).

On a trusted network, allow Kinako through Windows Firewall if prompted. In **Settings → Environments**, use **Add route** or reorder routes. While the machine is connected and your session there can manage access, **Add route** needs only the address. Leave the pairing code empty and the machine issues one over its current connection. In the web and desktop apps, a live [public route](#public-routes-with-your-cloudflare-account) that is not saved yet shows in the route list with **Add**.

### Tailscale HTTPS

Join both devices to a tailnet with [MagicDNS and HTTPS certificates](https://tailscale.com/docs/how-to/set-up-https-certificates) enabled (on Linux, grant [operator permission](https://tailscale.com/docs/reference/troubleshooting/linux/linux-operator-permission)).

- **Desktop**: Enable **Settings → Sharing & access → Tailscale HTTPS**. In WSL-only mode, sign in to Tailscale on Windows and keep WSL localhost forwarding enabled.
  It stays with the tailnet you turned it on for: on another one it pauses, and it comes back when you switch back. If you turned it on before Kinako remembered the tailnet, the one in use when you first start the updated app counts. To use it on the other tailnet instead, turn it off and on there. The route on the first tailnet stays until you switch back and remove it with the command below.
- **CLI**: Run `kinako serve --tailscale-serve` or `kinako pair --tailscale`. The default HTTPS port is 8443. Change it with `--tailscale-serve-port`. Remove the default route with `tailscale serve --https=8443 --set-path=/ off`.

### Balance new threads across machines

On web and desktop with 2+ connected machines, enable **Settings → Environments → Load balancing** (per client) to auto-select a host for new threads in shared projects. Set each machine to **Prefer**, **Normal**, **Less often**, or **Manual only**.

## Public routes with your Cloudflare account

A public route makes an environment reachable from anywhere, including a phone on mobile data, through a Cloudflare Tunnel on your own account. It needs no VPN or open router ports, and Cloudflare's free plan covers it. You need a domain whose DNS is on Cloudflare.

Set it up from the desktop app:

1. Open **Settings → Environments → Public routes** and select **Create an API token**. The link opens Cloudflare with these permissions filled in. Check they are all there before creating the token:
   - Account · Cloudflare Tunnel · Edit
   - Zone · DNS · Edit
   - Zone · Zone · Read
2. Paste the token and select **Connect**, then choose the domain if the token can see more than one. The token stays on this computer, encrypted by the operating system. The machines you expose never receive it.
3. Turn on **Public route** in **Settings → Sharing & access**. Choose a remote environment with **Showing access for**. Environments added over SSH work too. The host only needs outbound internet access.

Each route gets a long random address such as `https://kn-….example.com`. Nobody needs to type it:

- **Add to phone** shows a QR code with the address and a one-time pairing code. The code expires after five minutes and does not grant terminal control.
- A phone already paired over your local network or Tailscale learns the public route the next time it connects, and uses it when the other routes are out of reach.

**Anyone who learns the address reaches the environment's sign-in.** Pairing codes and sessions still protect it. If an address leaks, select **Rotate address**. The old address keeps working for ten minutes so connected devices can move over, then stops.

To remove a route, turn off **Public route**. The host stops its connector, and the desktop deletes the tunnel and its DNS record, even if the host is offline. **Public routes** also lists every tunnel this app created on the account, including ones whose environment is gone, so you can delete them. Disconnecting Cloudflare leaves existing routes running, so delete their tunnels first if you want them gone.

### Webhooks only

If you only need outside services to call your scheduled task and [workflow](./workflows.md) webhooks, choose **Webhooks only** under **Public route**. The address then answers nothing else, so devices, guest links and hosted agents cannot use it. Reach the environment another way, such as [iroh](#iroh) or Tailscale. Cloudflare can still read the webhook requests themselves. Changing an existing route keeps its address. The option appears once the environment runs a version that supports it.

## iroh

[iroh](https://www.iroh.computer) connects the desktop and mobile apps to an environment directly, encrypted end to end, with no VPN, domain, or account. It works alongside every other route. Web browsers cannot connect over it, but can change its settings.

Open **Settings → Sharing & access**, choose the environment in **Showing access for**, and turn on **iroh** in the section named after that environment. On mobile, open **Settings → Sharing & access → iroh**. The setting is hidden if the environment runs a version without iroh. Apps already paired with it learn the address the next time they connect. [Linked environments](#link-another-environment) can use it too. Link them while iroh is on, and agents reach the other machine over it.

**Options** covers the rest:

- **Relays** help devices find each other and carry the traffic when no direct path works. They cannot read it, but they see network addresses, times, and amounts. iroh's public relays are rate-limited and meant for light use. You can enter your own instead, or use none, which works only where devices can reach the environment's network address.
- **UDP port** fixes the port so you can forward it on your router, which makes direct connections more likely.
- **Who can connect** decides whether an unknown device gets as far as signing in. With **Approved devices only**, a new device or linked environment is turned away once and then listed under **iroh** for you to approve. Removing one cuts it off at once.

**New ID** replaces the environment's identity, so its old address stops working immediately.

## Desktop-managed SSH

Choose **Settings → Environments → Add environment → SSH** and enter a host or SSH alias. For Duo or 2FA on macOS/Linux enable SSH `ControlMaster` and connect from a terminal first.

- On Linux or macOS (x64 or arm64), the host downloads its server to `~/.kinako/runtime` using `curl` or `wget` and `tar`. Without internet, preinstall the exact `kinako` version requested on the host's `PATH` or use a previously cached matching release. Check `ssh user@host 'sh -lc "kinako --version; command -v claude codex"'`.
- When the server falls behind the app, update it from the app like any other environment. It downloads the new version and restarts itself, with nothing to run on the host.
- The server listens only on the host's loopback address. To pair a phone or another computer with it directly, open **Settings → Sharing & access**, choose the environment in **Showing access for**, and turn on **Network access**. The server restarts on the host's network, and new pairing links offer a QR code for each of its LAN and Tailscale addresses. A server you started on the host yourself keeps its own binding.
- Opening desktop on the host can replace the SSH server using the same Kinako home and interrupt work. The SSH environment then reconnects to the app's server. A server from a newer Kinako version is left running, and the app explains how to stop it.
- Revoke sessions under **Sharing & access** or with `kinako auth session revoke <id>`.

## Browser on a remote environment

On desktop use **Servers** or **Forwarded ports** in the command palette to forward a remote port to localhost. On mobile long-press a localhost link or choose **Open on this device**. Turning off **Settings → Sharing & access → Preview tunnel** on the host disables both. Streamed tabs still work.

### Browser host setup

The first streamed tab downloads about 120 MB of Chromium. On minimal Linux or Ubuntu 23.10+, run `sudo kinako browser setup` once to install libraries, fonts and the sandbox profile. Run Kinako itself as a regular user.

## Link another environment

To let agents work across machines, open **Settings → Environments → Linked environments → Link** on the source. Select the target and access level. Links are one-way unless you choose **Also link … back**. They don't chain and expire after 30 idle days.

From a terminal, run `kinako environment link <address> --pairing-code <code> --access <mode>`, or link in batches with **Link several…** or `--from <file>`. Make each code with `kinako pair` on that machine. Update both machines first.

The link and thread permissions both limit access. Below Full access, agents can modify only threads they start and skip project setup scripts. Prefer HTTPS, Tailscale or [iroh](#iroh). For a private LAN IP over plain HTTP, put the exact IP in `NO_PROXY` to keep credentials out of proxies. An encrypted link won't fall back to plain HTTP.

### Read a linked machine's threads

Open a remote thread link to follow it read-only. Choose **Connect to interact** for files or actions.

### Continue a thread on another machine

Update both machines. Finish or stop subagents. On an idle thread choose **Continue on another machine** from the menu (long-press on mobile), select the destination and confirm. Choose **Add project and move** to clone a missing project.

The original becomes read-only. Recent messages travel with the thread. Recreate scheduled tasks on the destination.

- **Git** needs a commit. A new worktree receives unpushed commits, edits and new files. Ignored files stay behind. Push first for transfers over 50 MB. An already checked-out branch gives you a detached checkout. A divergent destination branch can block the move.
- Commit and push submodule edits and changed Git LFS content first. Commit parent gitlink changes or avoid **Skip** on the destination. Stage LFS renames, copies and deletions. LFS files arrive as pointers and need Git LFS and a trusted endpoint. LFS inside submodules can't move.
- **No project** allows 10,000 entries and 50 MiB. Ignored files, `.env` variants and `node_modules` stay behind. Links, nested repositories, special files and incompatible names can block transfer.
- Subagent threads stay behind. If one resumes after a usage limit, its result goes to the moved thread. When that machine is off, Kinako keeps trying for about a week and then says so in the copy left behind. Check the report for leftover work and `t3code/moved/…` branches. If limited by the link, open the destination and choose **Make it a normal thread** to lift those restrictions.

## Manage or revoke access

In **Settings → Sharing & access** filter to the intended host first. Changes can affect every displayed environment. Revoke unused links and each session for a lost device. **Sign out all other clients** also ends unused pairing links and incoming machine links.

From another device, open **Clients** on a saved environment's row. Your client needs access permissions there, which environments added over SSH grant automatically. SSH routes share a pairing code because only the device with the SSH connection can reach them.

Use `kinako pair --scope orchestration:read` to limit access. Repeat `--scope` for additional permissions. Re-pair to change them. `kinako auth pairing create` and `kinako auth session issue` take the same flag.

For remote-only desktop use, disable **Settings → Environments → Local environment**.

## Guest links

Enable **Settings → Labs → Guest links** and a [public route](#public-routes-with-your-cloudflare-account) on the online host, because the link points at its public address. A route set to **Webhooks only** doesn't work. Choose **Share with guest** in the thread menu. The link works in one browser for 24 hours without sign-in.

**Guests see messages, files, reasoning and command output.** They can't browse the workspace or answer approvals. Review each proposed message and attachment before choosing **Send** (runs with the thread's permissions) or **Dismiss**. Choose **Stop sharing** in the thread or **Settings → Sharing & access → Shared threads** to revoke. Turning off the host's public route also ends the link.

## Mobile notifications

Push alerts, Live Activities and Android live updates are delivered by T3 Connect, so Kinako does not send them. While the app is open and connected to an environment, it shows a reminder when a thread's snooze ends, unless you are viewing that thread. Allow notifications for Kinako in the phone's system settings.

## Open files from a Syncthing share

Turn on **Settings → Environments → Syncthing** on the client where you want to open local copies. The integration is off by default. Open **Settings → Projects → Syncthing shares** for the project to see the matched folders and their paths on both machines.

If the same Git project is registered in the environment on this computer and in a remote environment, Kinako can find local copies of Git-ignored files in folders you already share directly with Syncthing. Right-click a file link, file tab, or file explorer entry in a remote **Current checkout** thread to open or reveal the local copy, or choose **Copy local path**. These actions appear when both instances have indexed the file and the local copy exists.

Make the `syncthing` CLI available on the Kinako server's `PATH` on both machines. Kinako uses the CLI's existing local configuration. If Syncthing uses a custom home directory, set `STHOMEDIR` in the Kinako server's environment. For a Syncthing instance running under a different account or in a container, set `STGUIADDRESS` and `STGUIAPIKEY` there and make sure its folder paths are accessible to Kinako.
