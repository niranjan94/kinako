# Voice agents that phone you

Kinako can phone you when a thread needs you. A voice agent explains what the thread is waiting for, hears your answer, and passes it back. Calls go through your own [Smallest AI](https://smallest.ai) account, which bills you for them.

## Set up

1. Open **Settings → Voice agents** and choose **Set up**.
2. Enter a Smallest AI API key and the number to call from. The key needs access to every agent, so Kinako can create yours.
3. Enter your own number with its country code, and your quiet hours.
4. Choose **Call me now** to hear the ready-made voice agent, **Quick question**.

You set this up once. Every connected machine gets the same voice agents, number and rules. API keys are never copied between machines: a machine that was offline when you entered the key is listed under **Voice providers** until you enter it there.

## Let a thread call you

Calls are off in every thread until you turn them on. In the thread's menu, choose **Phone calls → Allow phone calls**. Forks and subagents don't inherit it, and agents can't turn it on. The same menu picks another voice agent for the thread, changes when it calls, and has **Call me now**.

## When you get a call

| Reason                 | Default                                         |
| ---------------------- | ----------------------------------------------- |
| The agent asks to call | On                                              |
| A question is waiting  | After 10 minutes                                |
| An approval is waiting | After 10 minutes                                |
| The thread finished    | Off. Only for work that ran at least 30 minutes |
| The thread failed      | Off                                             |

Change these under **When to call**, for all projects or one. Opening the thread or answering in Kinako cancels the call. Each wait rings once, and Kinako doesn't ring again if you miss it. Ask to be called later during a call, and it calls once at that time.

During quiet hours, calls wait until they end and are placed only if the thread still needs you.

## What happens to your answer

- A waiting question gets your answer, as if you typed it. If it asks several things or only takes listed choices, the [text generation model](./text-generation.md) works out your answers from the call. If one is missing or unclear, the question keeps waiting and the call says so.
- An approval stays open. You approve or decline it in Kinako.
- After finished or failed work, your instructions become your next message.
- When the agent asked to call, it gets your answer and the transcript.

The thread shows each call with your decision first and the transcript below it. Anyone who picks up your phone can answer, so the thread's [permission mode](./permission-modes.md) still decides what happens next.

## Write a voice agent

Each voice agent has an opening line, instructions, a voice, a language and a longest call. Write `{{name}}` in the text to add a variable that the thread fills in when it calls. A voice agent with a required variable can only be used when an agent asks to call. Kinako always adds why it is calling.

Variables and transcripts are sent to your voice provider and stay in its call log, so keep secrets out of them. Edits you make in the provider's dashboard are overwritten the next time you save in Kinako.

## Ask about the thread during a call

With **Live lookups** on, the voice agent can answer questions such as "which tests failed?" from that thread. The [text generation model](./text-generation.md) writes the answer from the thread's recent work. It can't run commands, read files or see other threads. ACP Registry agents and Muse Code can't write these answers, so pick another provider for text generation. Anything the thread has printed can be sent to that model and to your voice provider.

Lookups need a [public route](./remote-access.md#public-routes-with-your-cloudflare-account) on the machine that runs the thread. **Webhooks only** is enough. Without one, calls still work, and the voice agent says it can't check.
