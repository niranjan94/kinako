import { it } from "@effect/vitest";
import { VoiceProviderId, type VoiceAgent } from "@t3tools/contracts/phoneCalls";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as TestClock from "effect/testing/TestClock";
import { expect } from "vite-plus/test";

import * as SmallestVoiceProvider from "./SmallestVoiceProvider.ts";

const agent: VoiceAgent = {
  name: "Release: manager 🚀",
  providerId: VoiceProviderId.make("smallest"),
  openingLine: "About {{version}}.",
  instructions: "Ask whether to ship {{version}}.",
  language: "en",
  voice: { id: "blake", name: "Blake" },
  maxMinutes: 10,
  voicemailMessage: null,
  liveLookups: true,
  variables: [{ name: "version", description: "", required: true }],
  updatedAt: "2026-01-01T00:00:00.000Z",
};
const access = { apiKey: "sk_test" };

const providerWith = (answer: (method: string, path: string, body: any) => Response) =>
  SmallestVoiceProvider.make.pipe(
    Effect.provideService(
      HttpClient.HttpClient,
      HttpClient.make((request) =>
        Effect.sync(() =>
          HttpClientResponse.fromWeb(
            request,
            answer(
              request.method,
              request.url.replace("https://api.smallest.ai/atoms/v1", ""),
              request.body._tag === "Uint8Array"
                ? JSON.parse(new TextDecoder().decode(request.body.body))
                : undefined,
            ),
          ),
        ),
      ),
    ),
  );

it.effect("publishes the shared agent and waits for the security check", () => {
  let revision = 1;
  let draft: any;
  let label = "";
  return Effect.gen(function* () {
    const provider = yield* providerWith((method, path, body) => {
      if (path.endsWith("/publish")) label = (body as { label: string }).label;
      if (path.endsWith("/branches")) {
        return Response.json({ data: { branches: [{ branch: { _id: "b1", isDefault: true } }] } });
      }
      if (path.includes("/revisions")) {
        return Response.json({ data: { revisions: [{ revisionNumber: revision }] } });
      }
      if (method === "PUT") draft = body;
      return Response.json({ data: { state: "scanning" } }, { status: 202 });
    });
    const publishing = yield* provider.publishAgent(access, "a1", agent).pipe(Effect.forkChild);
    yield* TestClock.adjust("4 seconds");
    expect(publishing.pollUnsafe()).toBeUndefined();
    revision = 2;
    yield* TestClock.adjust("2 seconds");
    yield* Fiber.join(publishing);
    expect(label).toMatch(/^[a-zA-Z0-9 .,()-]+$/);
    expect(draft.singlePromptConfig.tools[1].url).toBe(
      "https://{{lookup_host}}/api/hooks/voice_{{lookup_id}}/{{lookup_token}}",
    );
    expect(draft.singlePromptConfig.prompt).toContain("{{needed_for}}");
    expect(draft.sessionTimeoutConfig).toEqual({ timeoutTimeInSecs: 600 });
    expect(draft.redactionConfig).toEqual({ isEnabled: false });
  });
});

it.effect("names a key that cannot create agents, and sends only allowed name characters", () => {
  let name = "";
  return Effect.gen(function* () {
    const provider = yield* providerWith((_method, _path, body) => {
      name = body.name;
      return Response.json(
        { status: false, errors: ["Denied"], error_type: "scope-denied" },
        { status: 403 },
      );
    });
    const refused = yield* provider.createAgent(access, agent).pipe(Effect.flip);
    expect(refused).toMatchObject({
      reason: "key-rejected",
      message: expect.stringContaining("covers every agent"),
    });
    expect(name).toBe("Release manager");
  });
});

it("reads who picked up and waits for the answer to be extracted", () => {
  const read = SmallestVoiceProvider.readCallLog;
  const spoken = [{ role: "user", content: "Leave a message after the tone." }];
  const metric = (identifier: string, value: unknown) => ({ identifier, value });
  expect(read({ status: "in_progress" })).toEqual({ state: "ringing" });
  expect(read({ status: "active" })).toEqual({ state: "talking" });
  expect(read({ status: "completed", transcript: spoken })).toMatchObject({ complete: false });
  expect(read({ status: "completed", transcript: [] })).toMatchObject({ outcome: "no_answer" });
  expect(
    read({
      status: "completed",
      transcript: spoken,
      postCallAnalytics: {
        dispositionMetrics: [metric("answered_by", "voicemail"), metric("decision", "Leave it")],
      },
    }),
  ).toMatchObject({ outcome: "voicemail", complete: true, decision: "" });
  expect(
    read({
      status: "completed",
      transcript: spoken,
      postCallAnalytics: {
        dispositionMetrics: [metric("decision", "N/A"), metric("call_back_in_minutes", "20")],
      },
    }),
  ).toMatchObject({ outcome: "answered", decision: "", callBackInMinutes: 20 });
});
