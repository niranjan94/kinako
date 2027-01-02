import {
  PhoneCallError,
  type PhoneCallSettings,
  type PhoneCallSettingsPatch,
  type PublishVoiceAgentInput,
  type RemoveVoiceAgentInput,
  type VoiceAgent,
  type VoiceAgentId,
  type VoiceAgentPublication,
  type VoiceProviderId,
  type VoiceProviderOptions,
  type VoiceProviderOptionsInput,
} from "@t3tools/contracts/phoneCalls";
import type { SettingsSecretValue } from "@t3tools/contracts/settingsSecretValue";
import * as SecretResolver from "@t3tools/secret-provider-core/server/SecretResolver";
import { nextEditStamp, voiceAgentVariables } from "@t3tools/shared/phoneCalls";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Semaphore from "effect/Semaphore";

import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import { requireSettingsSecret } from "../secrets/settingsSecretValue.ts";
import { forkParked } from "../serverActivation.ts";
import * as ServerSettings from "../serverSettings.ts";
import { SECRET_REDACTED } from "../settingsSecrets.ts";
import * as SmallestVoiceProvider from "./SmallestVoiceProvider.ts";
import type { VoiceProvider, VoiceProviderAccess } from "./VoiceProvider.ts";

export class VoiceAgents extends Context.Service<
  VoiceAgents,
  {
    readonly settings: Effect.Effect<PhoneCallSettings, PhoneCallError>;
    readonly connect: (
      settings: PhoneCallSettings,
      providerId: VoiceProviderId,
    ) => Effect.Effect<
      {
        readonly provider: VoiceProvider;
        readonly access: VoiceProviderAccess;
        readonly fromNumber: string;
      },
      PhoneCallError
    >;
    /** Creates the provider's copy if needed, then publishes in the background. */
    readonly publish: (input: PublishVoiceAgentInput) => Effect.Effect<void, PhoneCallError>;
    readonly remove: (input: RemoveVoiceAgentInput) => Effect.Effect<void, PhoneCallError>;
    readonly options: (
      input: VoiceProviderOptionsInput,
    ) => Effect.Effect<VoiceProviderOptions, PhoneCallError>;
  }
>()("t3/phoneCalls/VoiceAgents") {}

const notConfigured = (message: string) =>
  new PhoneCallError({ reason: "not-configured", message });

const keptVariables = (held: VoiceAgentPublication | undefined) =>
  held?.liveVariables === undefined ? {} : { liveVariables: held.liveVariables };

const unsupported = () =>
  notConfigured("This machine needs a newer Kinako to use this voice provider.");

const unreadable = () =>
  new PhoneCallError({ reason: "unavailable", message: "Kinako could not read its settings." });

export const layer = Layer.effect(
  VoiceAgents,
  Effect.gen(function* () {
    const settingsService = yield* ServerSettings.ServerSettingsService;
    const secrets = yield* SecretResolver.SecretResolver;
    const environment = yield* ServerEnvironment.ServerEnvironment;
    const environmentId = yield* environment.getEnvironmentId;
    const scope = yield* Effect.scope;
    const providers: Readonly<Record<string, VoiceProvider>> = {
      smallest: yield* SmallestVoiceProvider.make,
    };
    const publishing = Semaphore.makeUnsafe(1);

    const settings = settingsService.getSettings.pipe(
      Effect.map(({ phoneCalls }) => phoneCalls),
      Effect.mapError(unreadable),
    );
    const save = (phoneCalls: PhoneCallSettingsPatch) =>
      settingsService.updateSettings({ phoneCalls }).pipe(
        Effect.tapError((cause) => Effect.logWarning("Saving voice agents failed", { cause })),
        Effect.mapError(
          () =>
            new PhoneCallError({
              reason: "unavailable",
              message: "Kinako could not save its settings.",
            }),
        ),
      );

    const readKey = (apiKey: SettingsSecretValue) =>
      requireSettingsSecret(secrets, apiKey).pipe(
        Effect.mapError(({ message }) => notConfigured(message)),
      );

    const connect: VoiceAgents["Service"]["connect"] = Effect.fn("VoiceAgents.connect")(
      function* (current, providerId) {
        const connection = current.providers[providerId];
        if (connection === undefined) {
          return yield* notConfigured("This voice agent's provider was removed.");
        }
        const provider = providers[connection.kind];
        if (provider === undefined) return yield* unsupported();
        if (connection.apiKey === "") {
          return yield* notConfigured("This machine needs the voice provider's API key.");
        }
        return {
          provider,
          access: { apiKey: yield* readKey(connection.apiKey) },
          fromNumber: connection.fromNumber,
        };
      },
    );

    const record = Effect.fn("VoiceAgents.record")(function* (
      id: VoiceAgentId,
      publication: Omit<VoiceAgentPublication, "updatedAt" | "environmentId">,
    ) {
      const held = (yield* settings).publications[id];
      const now = yield* Clock.currentTimeMillis;
      yield* save({
        publications: {
          [id]: { ...publication, environmentId, updatedAt: nextEditStamp(now, held?.updatedAt) },
        },
      });
    });

    const publishNow = Effect.fn("VoiceAgents.publishNow")(function* (id: VoiceAgentId) {
      const current = yield* settings;
      const agent = current.agents[id];
      const publication = current.publications[id];
      if (agent === undefined || publication === undefined) return;
      const { provider, access } = yield* connect(current, agent.providerId);
      const definition: VoiceAgent = { ...agent, variables: voiceAgentVariables(agent) };
      const publishTo = (providerAgentId: string) =>
        provider.publishAgent(access, providerAgentId, definition).pipe(Effect.as(providerAgentId));
      const result = yield* publishTo(publication.providerAgentId).pipe(
        Effect.catchIf(
          // Deleted in the provider's own dashboard.
          (error) => error.reason === "unknown-call",
          () => provider.createAgent(access, definition).pipe(Effect.flatMap(publishTo)),
        ),
        Effect.match({
          onSuccess: (providerAgentId) =>
            ({
              state: "live",
              providerAgentId,
              liveVersion: agent.updatedAt,
              liveVariables: definition.variables,
            }) as const,
          onFailure: (error) =>
            ({
              state: "failed",
              providerAgentId: publication.providerAgentId,
              liveVersion: publication.liveVersion,
              ...keptVariables(publication),
              problem: error.message,
            }) as const,
        }),
      );
      yield* record(id, { providerId: agent.providerId, version: agent.updatedAt, ...result });
    });

    const inBackground = (id: VoiceAgentId) =>
      publishNow(id).pipe(
        publishing.withPermits(1),
        Effect.catchCause((cause) =>
          Effect.logWarning("Publishing a voice agent failed", { agentId: id, cause }),
        ),
      );

    const publish: VoiceAgents["Service"]["publish"] = Effect.fn("VoiceAgents.publish")(function* ({
      agentId,
    }) {
      const current = yield* settings;
      const agent = current.agents[agentId];
      if (agent === undefined) return yield* notConfigured("That voice agent was deleted.");
      const held = current.publications[agentId];
      const reusable = held?.providerId === agent.providerId ? held : undefined;
      const { provider, access } = yield* connect(current, agent.providerId);
      const providerAgentId =
        reusable?.providerAgentId ?? (yield* provider.createAgent(access, agent));
      yield* record(agentId, {
        providerId: agent.providerId,
        providerAgentId,
        state: "publishing",
        version: agent.updatedAt,
        liveVersion: reusable?.liveVersion ?? null,
        ...keptVariables(reusable),
      });
      yield* inBackground(agentId).pipe(Effect.forkIn(scope));
    });

    const remove: VoiceAgents["Service"]["remove"] = Effect.fn("VoiceAgents.remove")(function* ({
      agentId,
      replacementId,
    }) {
      const current = yield* settings;
      const publication = current.publications[agentId];
      const { preferences } = current;
      const now = yield* Clock.currentTimeMillis;
      const replaced = (id: VoiceAgentId | null) => (id === agentId ? replacementId : id);
      const { triggers } = preferences;
      yield* save({
        removals: { [agentId]: nextEditStamp(now, current.agents[agentId]?.updatedAt) },
        preferences: {
          ...preferences,
          defaultAgentId: replaced(preferences.defaultAgentId),
          triggers: {
            agent: { ...triggers.agent, agentId: replaced(triggers.agent.agentId) },
            question: { ...triggers.question, agentId: replaced(triggers.question.agentId) },
            approval: { ...triggers.approval, agentId: replaced(triggers.approval.agentId) },
            finished: { ...triggers.finished, agentId: replaced(triggers.finished.agentId) },
            failed: { ...triggers.failed, agentId: replaced(triggers.failed.agentId) },
          },
          updatedAt: nextEditStamp(now, preferences.updatedAt),
        },
      });
      if (publication === undefined) return;
      // The agent is gone here either way; a leftover at the provider does nothing by itself.
      yield* connect(current, publication.providerId).pipe(
        Effect.flatMap(({ provider, access }) =>
          provider.removeAgent(access, publication.providerAgentId),
        ),
        Effect.catch((error) =>
          Effect.logWarning("Removing a voice agent at its provider failed", {
            agentId,
            problem: error.message,
          }),
        ),
      );
    });

    const options: VoiceAgents["Service"]["options"] = Effect.fn("VoiceAgents.options")(function* ({
      providerId,
      unsaved,
    }) {
      const saved = (yield* settings).providers[providerId];
      const kind = unsaved?.kind ?? saved?.kind;
      const typed = unsaved?.apiKey;
      const apiKey = typed === undefined || typed === SECRET_REDACTED ? saved?.apiKey : typed;
      if (kind === undefined || apiKey === undefined || apiKey === "") {
        return yield* notConfigured("Enter the voice provider's API key first.");
      }
      const provider = providers[kind];
      if (provider === undefined) return yield* unsupported();
      return yield* provider.options({ apiKey: yield* readKey(apiKey) });
    });

    // A publish this machine was running when it stopped.
    yield* forkParked(
      settings.pipe(
        Effect.flatMap(({ publications }) =>
          Effect.forEach(
            Object.entries(publications).filter(
              ([, entry]) => entry.state === "publishing" && entry.environmentId === environmentId,
            ),
            ([id]) => inBackground(id as VoiceAgentId),
            { discard: true },
          ),
        ),
        Effect.ignore,
      ),
    );

    return VoiceAgents.of({ settings, connect, publish, remove, options });
  }),
);
