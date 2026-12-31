# Running Kinako in the background

## Manage the service

Install the `kinako` CLI first ([Command line](./install.md#command-line)), then run these commands on the host machine:

| Task                                    | Command                                                           |
| --------------------------------------- | ----------------------------------------------------------------- |
| Set up access from other devices        | `kinako up`                                                       |
| Check how other devices reach it        | `kinako status`                                                   |
| Install and start (or repair)           | `kinako service install`                                          |
| Check status and log path               | `kinako service status`                                           |
| Update to a newer release               | `kinako update`                                                   |
| Restart                                 | `kinako service restart`                                          |
| Stop and remove from startup            | `kinako service uninstall`                                        |
| Remove service, launcher, and downloads | `kinako uninstall` (keeps `~/.kinako/userdata` and `service.env`) |

- Pairing codes are never written to logs; run `kinako pair` or `kinako up` on the host to connect a device.
- `kinako update` asks before restarting (pass `--yes` in scripts). Pin a version with `kinako update 0.0.42`, switch tracks with `--channel nightly`, or downgrade with `--allow-downgrade`.

## Use the desktop app on the same computer

Only one server can use a Kinako home at a time. If the service is already running when you open the desktop app, choose **Turn off and open**. This turns off **Settings → Environments → Local environment** and leaves the service running.

If your projects don't appear, run `kinako pair` and add the link in **Settings → Environments**. To go back to the app's own server, run `kinako service uninstall`, then turn **Local environment** back on.

## Local network access

See [remote pairing](./remote-access.md#pair-over-a-lan-or-private-network). A new service accepts connections only from its own computer. Use `kinako up --lan` to accept them from your LAN and tailnet or `kinako up --no-lan` to stop. On untrusted networks set `T3CODE_HOST=127.0.0.1` in `service.env` and reach the host through a [public route](./remote-access.md#public-routes-with-your-cloudflare-account), [iroh](./remote-access.md#iroh) or [SSH](./remote-access.md#desktop-managed-ssh). It overrides `T3CODE_LAN`.

## Configure the service environment

Add `KEY=VALUE` entries to `service.env` in your Kinako home directory (`~/.kinako/service.env` by default). Values are literal (quote spaces or `#`; no shell expansion) and survive installs and updates.

```dotenv
T3CODE_PORT=3873
T3CODE_HOST=127.0.0.1
```

- `PATH`, `T3CODE_HOME`, `T3_BOOT_SERVICE_UNIT`, and `T3_SERVICE_LAUNCHER_CONTEXT` cannot be overridden here.
- Run `kinako service restart` after editing (and `chmod 600 ~/.kinako/service.env` if it holds secrets).

If an agent is missing, set **Settings → Providers → Command** to its absolute path on the host. After restarting, check `kinako service status` and refresh the provider.

## Keep running after logout

- Linux needs systemd user services and lingering. For memory pressure run `kinako service protect` as your user, review the changes before granting sudo, then restart the service. Reverse with `kinako service protect --undo`.
- On macOS and Windows stay logged in and lock the screen. On macOS, if protected folders fail, grant Full Disk Access to the `kinako` path in `~/Library/LaunchAgents/io.niranjan.kinako.service.plist`.

## Keep the computer awake

A sleeping computer stops running agents and disconnects every remote client. By default Kinako keeps the computer awake while any agent runs, and for a minute after the last run ends. To turn this off, use **Settings → Maintenance → Keep awake while agents work**. The setting belongs to each environment and applies to the computer that runs it, even when you change it from another device.

The screen can still turn off, and closing a laptop lid still puts it to sleep. Keep awake works on macOS, on Windows, and on Linux with systemd.

## Troubleshooting

Run `kinako service status` on the host to see the log path and health checks:

| Status                                 | Fix                                                                                                                                            |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `linger-disabled`                      | Run `sudo loginctl enable-linger "$(id -un)"` (or `ssh -t your-server '...'`), then retry setup as your normal user. Never run Kinako as root. |
| `linger-unavailable`                   | Check `loginctl show-user "$(id -un)" --property=Linger` and verify `systemd-logind`.                                                          |
| `user-manager-unavailable`             | Run `systemctl --user status` in a login session to verify systemd user support.                                                               |
| `service-disabled` / `service-stopped` | Check the log and `systemctl --user status kinako.service`, then run `kinako service install`.                                                 |
| `restart-pending`                      | Run `kinako service restart` to switch to the newly installed version.                                                                         |

## Reclaim database space

**Settings → Labs → Delete old tool calls** permanently removes older tool details and reasoning above 1 GiB, including inactive subagent output after two days and ordinary thread output after 30. Compaction can shorten older calls after two days. Messages remain. Turn this off on each host to stop deletion. Lost details stay lost and long outputs can still be truncated.

Space returns gradually. **Settings → Maintenance → Reclaim** forces compaction and **stops running agents**. Older databases need this once before they shrink automatically.

For manually started servers (or CLI use), stop any hand-started server or desktop app and run:

```sh
kinako doctor          # Interactive repair (auto-stops/restarts a background service)
kinako doctor --dry-run
kinako doctor --fix    # Non-interactive recommended repairs
```

- Needs free disk space of ~2× active data size (in `TMPDIR`/`/var/tmp` and beside the database). Large databases can take over an hour.
- `kinako doctor` optionally offers to remove the legacy pre-0.1.0 `state.sqlite` backup only when all active projects and threads exist in the current database (`--fix` never deletes it automatically).
