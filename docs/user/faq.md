# FAQ

## What do I pay for?

Kinako is free. Use your existing Claude Code subscription or another [provider account](./install.md#providers). There is no limit on host machines. A [public route](./remote-access.md#public-routes-with-your-cloudflare-account) uses your own Cloudflare account and domain.

## Can I add a bunch of accounts for one provider?

Add separate work and personal accounts for [Codex](./providers-codex.md#use-multiple-accounts) or [Claude](./providers-claude.md#multiple-accounts-and-presets). Kinako can [show pooled limits](./usage.md#connect-a-cliproxyapi-hub) but won't rotate accounts for you. Check your provider's terms.

## Can I use local models or an API key?

See [Claude routers](./providers-claude.md#openrouter-and-local-routers) and [text generation](./text-generation.md) for titles and summaries. Chat requires a configured agent.

## Where does my code go?

Your host runs the agent, which sends context to its provider. [Remote access](./remote-access.md) uses your LAN, Tailscale, SSH, iroh or a Cloudflare tunnel on your own account. [Telemetry](./telemetry.md) is off by default.

## How do I use Kinako remotely or on my phone?

Run `kinako up` on the host and connect over LAN or Tailscale, or add a public route. Install the [Kinako mobile app](./install.md#mobile-app) and scan the host's pairing QR code. The host runs the agents and must stay on. See [Remote access](./remote-access.md).

## Why is my provider missing?

Check the CLI and sign-in on the host. Set its [Command](./install.md#providers) if the server uses a different `PATH`. For connection failures open **Details** on the environment in **Settings → Environments**.

## Open source licenses

Open **Settings → About → Legal → Open source licenses → View licenses** or **Settings → About → Open source licenses** on mobile. The [MIT license](https://github.com/niranjan94/kinako/blob/main/LICENSE) covers source code. Kinako is an unofficial fork of T3 Code. T3 Code's name and branding belong to its authors (see their [trademark policy](https://github.com/niranjan94/kinako/blob/main/TRADEMARK.md)).
