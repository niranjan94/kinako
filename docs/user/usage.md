# Usage and limits

Open **Usage** (`mod+u`) and enable **Show in Usage** for each provider you want scanned under **Settings → Providers**. This allows reading local history and, for some providers, sign-in data. Costs estimate API prices and can differ from your bill. `/wrapped` shows your year.

Scanned history defaults to 92 days. Change `usageHistoryRetentionDays` in `<kinako-home>/userdata/settings.json`. Views cover up to 90 days.

**Unpriced** usage has no known price and is left out of cost totals. When OpenCode records no cost, Kinako looks up the exact inference provider and model on models.dev, then falls back to a general price for the model name.

Claude instances managed by CLIProxyAPI follow the default Claude instance's **Show in Usage** choice, since they share its local history. Claude instances you configure separately each have their own.

On web and desktop, press `C` (Cost), `T` (Tokens), `L` (Limits) or `M` (Machine) to switch views.

## Read usage from the CLI

Run these commands on the machine hosting your Kinako server. Each prints one JSON object for the running local environment. Use `--base-dir /path/to/kinako-home` or `T3CODE_HOME` to select another local server.

```sh
kinako usage limits
kinako usage tokens
kinako usage cost --since 2026-09-01 --until 2026-09-26
```

`limits` reads cached quotas, counts duplicate accounts once, and reports remaining percentages, reset times, and when each account was checked. HTTP quotas appear under `quotaSources`. Check `notices` for failed readings. The command never refreshes providers or spends reset credits.

Dates are inclusive UTC. Check `unpricedRecords` for missing prices and `accessRequests` for providers awaiting permission.

## Custom model prices and filtering

- **Custom prices & model mapping**: Open the environment dropdown on **Usage → Model prices** (or click **Set price** on an unpriced model) to set USD per million input/output/cache tokens, or set **Map to** to merge a preview/alias model ID into a target model's totals.
- **Filter models**: Add `usageModelFilter` to `<kinako-home>/userdata/settings.json` (applied before **Map to**):

```json
{
  "usageModelFilter": {
    "include": [{ "provider": "claude", "model": "orbit-1" }, { "model": "orbit-2" }],
    "exclude": [{ "model": "drift-9" }]
  }
}
```

## Subscription limits

**Usage → Limits** pools subscription quotas per provider across connected environments and hubs (deduplicating the same account signed in on multiple machines).

Use `/usage-limits` for the current model. Pure API keys rarely report quotas. Antigravity can count the same Google account once per environment. It hides Claude and GPT limits until you use some of them. To always see them, turn on **Other models** in the **…** menu next to Antigravity. **Use reset** spends banked Codex or Claude reset credits where supported.

## Connect a CLIProxyAPI hub

Open **Settings → Providers → Usage sources → Add source → CLIProxyAPI hub** (**Add usage source** on mobile), choose the environment, and enter the hub URL and management key. Pools Codex, Claude, and Grok accounts under **Usage → Limits** (including Codex **Use reset**); Antigravity and other providers' accounts are not read. Configure the provider's endpoint to the same URL if you want threads to display that hub's limits, for example `http://127.0.0.1:8317` for both.

- **Quota forecast** (web/desktop): Open **Usage → Limits → Quota forecast** and select a hub. Choose a quota window on each provider card, or switch to **Drain rate** to see how quickly the pool has been spending. The dashed line estimates future quota from the selected burn-rate period and the hub's reported reset times; change **Future usage** to try a different spending rate. Emails stay hidden until you choose **Show emails**.
- **Quota history**: The environment saves 30 days of quota readings from its regular hub checks. The graph fills in after you connect the hub, the forecast appears once enough usage has been observed, and missed checks leave gaps. Antigravity readings saved before the hub stopped reading Antigravity accounts stay in the history until they age out.
- **Claude through the hub**: Once the hub can serve Claude requests, a separate **Claude (hub name)** provider appears. Select it when starting a thread to use the hub. It uses the default Claude provider's runtime settings with the hub's endpoint, credential, and model list, and matching models share favorites and default effort levels with the default Claude provider. Kinako refreshes the model list and credential on hub checks and hides the provider while the hub is unavailable.
- Remove the hub from **Usage sources** to remove both its usage data and its Claude provider. To send other providers' requests through the hub, configure their endpoints separately.

If Claude threads run through the hub, also [set it up to keep Claude's prompt cache](./providers-claude.md#openrouter-and-local-routers).

## Connect an HTTP quota source

Open **Settings → Providers → Usage sources → Add source → HTTP quota source** (**Add usage source** on mobile) with a GET endpoint (and optional bearer token) returning:

```json
{
  "version": 1,
  "accounts": [
    {
      "id": "primary",
      "label": "My coding plan",
      "providerInstanceId": "work-codex",
      "windows": [
        {
          "id": "monthly",
          "kind": "monthly",
          "label": "Monthly budget",
          "usedPercent": 35,
          "resetsAt": "2026-12-01T00:00:00Z"
        }
      ]
    }
  ]
}
```

`kind` is `session`, `weekly`, `monthly`, or `other`. Setting `providerInstanceId` binds the quota windows to that instance's thread details card.

## Check machine usage

**Usage → Machine** shows the CPU, memory, and disk use of each selected environment's machine. While the view is open, Kinako samples every 2 seconds by default. Choose **1s**, **2s**, or **5s** under **Sampling interval** to change the rate. Kinako saves your choice on the device. Each server returns to sampling every 30 seconds after all Machine views close.

Below each reading, a graph shows the past 24 hours. The shaded band above the line marks the highest reading in each step, so short spikes stay visible. History survives server restarts and upgrades. When the server runs in a container or a resource-limited cgroup, CPU and memory are measured against those limits rather than the whole host. If the data and worktrees are on different volumes, Disk reports the volume under the most pressure at each sample. Older servers may report live readings only.
