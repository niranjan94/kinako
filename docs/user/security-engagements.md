# Security engagements

A security engagement turns a thread into a penetration testing workspace. The agent runs its commands in a Kali Linux container instead of on your machine, and records what it finds in a findings panel. **Only test systems you own or have written permission to test.**

## Before you start

- Install Docker on the machine running the environment, and make sure the user running Kinako can use the `docker` command.
- Use Claude, Codex or OpenCode. Other providers can't run an engagement.
- The first command downloads the container image, which is large. If the download fails, a source checkout builds the image itself, which can take up to 30 minutes. Other installs need the download to succeed.

## Start an engagement

1. Turn on **Security engagement**. You can set it on a brand new thread before you send anything, or on a thread that has already started. On web, it is the shield **Engagement** chip in the composer's controls, next to the model picker (a plain shield icon until it is on). On mobile, it is on the new thread screen and in an existing thread's settings.
2. Enter an engagement directory, such as `engagements/acme`. It must be a folder inside the project, not the project root. Kinako creates it if needed.
3. Tell the agent what is in scope, what is off limits and what you want tested.

Set on a new thread, the engagement applies the moment the thread starts. The container starts when the agent first needs it. Threads that use the same directory in the same environment share one container.

Turn the switch off to return the thread to normal; you can turn it off even after switching to a provider that can't run engagements. Kinako will not start a new engaged thread on a provider or server that can't apply the engagement, so pick a supported provider or turn the engagement off.

## What the agent can use

- **Shell:** persistent terminals in the container, with common security tools installed.
- **Proxy:** an intercepting HTTPS proxy that captures traffic from tools pointed at it.
- **Browser:** headless Chromium that always goes through the proxy.
- **Findings:** each has a severity and description, and can include a CVSS score, OWASP and CWE references, evidence and a recommendation.

Open **Findings** in the right panel, or choose **Show security findings** in the command palette. On mobile, open **Security findings** from the thread. The panel is read-only. Ask the agent to correct a finding or mark it as a false positive.

## What is isolated, and what is not

During an engagement Kinako turns off the agent's own shell and web tools, your MCP servers, and Kinako's browser and device tools. The agent can delegate only to providers that support engagements, in the same environment and without a new worktree.

The container is not a complete boundary:

- **The agent's file tools still work on your machine.** It can read and edit files outside the container as far as the thread's [permission mode](./permission-modes.md) allows. Avoid **Full access** when you test untrusted code or targets.
- **The network is open.** The container can reach the internet, your local network and services on the host. Kinako does not enforce your scope, so state it clearly.
- **The engagement directory is shared.** Files the container writes there appear in your project, and may include malicious samples or captured credentials. Keep the directory out of Git.

## Keep your work

Only the engagement directory, `/workspace` in the container, is kept. Kinako removes the container after 30 minutes without use and when the server stops. Installed packages, open terminals and files elsewhere in the container go with it. Findings are saved with the thread.

Each container can use up to 4 GB of memory.
