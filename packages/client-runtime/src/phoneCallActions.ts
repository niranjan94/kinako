import {
  AuthOrchestrationOperateScope,
  AuthProvidersManageScope,
  AuthSettingsWriteScope,
  type AuthEnvironmentScope,
} from "@t3tools/contracts/auth";
import type { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ServerConfig } from "@t3tools/contracts/server";
import type {
  PhoneCall,
  PhoneCallId,
  PhoneCallOverrides,
  PhoneCallPreferences,
  PhoneCallSettings,
  PhoneCallSettingsPatch,
  VoiceAgentId,
  VoiceProviderConnection,
  VoiceProviderId,
  VoiceProviderOptions,
  VoiceProviderOptionsInput,
} from "@t3tools/contracts/phoneCalls";
import { isSecretReference } from "@t3tools/contracts/settingsSecretValue";
import { mergePhoneCallSettings, nextEditStamp } from "@t3tools/shared/phoneCalls";
import * as Cause from "effect/Cause";
import type * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { msg, type M } from "gt-i18n";

import { errorDisplayMessage } from "./errors/index.ts";
import {
  agentPatch,
  createPhoneCallSync,
  machineForProvider,
  phoneCallMachines,
  preferencesPatch,
  providerPatch,
  quickQuestionAgent,
  sharedPhoneCallSettings,
  type PhoneCallMachine,
  type VoiceAgentDraft,
} from "./phoneCalls.ts";
import { runAtomCommand, type AtomCommandResult } from "./state/runtime.ts";
import type { createServerEnvironmentAtoms } from "./state/server.ts";

type Commands = Pick<
  ReturnType<typeof createServerEnvironmentAtoms>,
  | "updateSettings"
  | "publishVoiceAgent"
  | "removeVoiceAgent"
  | "voiceProviderOptions"
  | "phoneCallMachineStatus"
  | "startPhoneCall"
  | "getPhoneCall"
  | "cancelPhoneCall"
>;

export type PhoneCallResult<A> =
  | { readonly ok: true; readonly value: A }
  | { readonly ok: false; readonly problem: string };

/**
 * Everything the phone call screens do, for every client. An edit goes to one machine, which also
 * publishes it. The sync then brings the others up to date, so none publishes it twice.
 */
export function createPhoneCallActions(options: {
  readonly registry: AtomRegistry.AtomRegistry;
  readonly commands: Commands;
  readonly machines: () => ReadonlyArray<PhoneCallMachine>;
  readonly mayWrite: (environmentId: EnvironmentId, scope: AuthEnvironmentScope) => boolean;
  readonly now: () => number;
}) {
  const { registry, commands } = options;
  const quiet = { reportFailure: false } as const;
  /** Machines this app may change. One it can only look at must not stand in the way. */
  const permitted = (...scopes: ReadonlyArray<AuthEnvironmentScope>) =>
    options
      .machines()
      .filter(({ environmentId }) =>
        scopes.every((scope) => options.mayWrite(environmentId, scope)),
      );
  const writable = () => permitted(AuthSettingsWriteScope);
  // A machine's settings come back after its reply. The next edit must not undo this one meanwhile.
  let written: PhoneCallSettingsPatch = {};
  const shared = (): PhoneCallSettings =>
    mergePhoneCallSettings(sharedPhoneCallSettings(options.machines()), written);

  const settle = <A>(result: AtomCommandResult<A, unknown>, m: M): PhoneCallResult<A> => {
    if (result._tag === "Success") return { ok: true, value: result.value };
    const error = Cause.squash(result.cause);
    return {
      ok: false,
      problem:
        (error instanceof Error ? (errorDisplayMessage(error, m) ?? error.message) : null) ||
        m(msg("Check the connection and try again.")),
    };
  };
  const offline = (m: M) => ({
    ok: false as const,
    problem: m(msg("Connect a machine that supports phone calls first.")),
  });

  const write = async (
    environmentId: EnvironmentId,
    phoneCalls: PhoneCallSettingsPatch,
    m: M,
  ): Promise<PhoneCallResult<unknown>> => {
    const result = settle(
      await runAtomCommand(
        registry,
        commands.updateSettings,
        { environmentId, input: { patch: { phoneCalls } } },
        quiet,
      ),
      m,
    );
    if (result.ok) {
      const { providers: _providers, ...merged } = mergePhoneCallSettings(shared(), phoneCalls);
      written = merged;
    }
    return result;
  };

  const publish = async (agentId: VoiceAgentId, m: M): Promise<PhoneCallResult<unknown>> => {
    const machine = machineForProvider(writable(), shared().agents[agentId]?.providerId);
    if (machine === undefined) return offline(m);
    return settle(
      await runAtomCommand(
        registry,
        commands.publishVoiceAgent,
        { environmentId: machine.environmentId, input: { agentId } },
        quiet,
      ),
      m,
    );
  };

  const actions = {
    shared,
    publish,
    savePreferences: async (
      change: Partial<Omit<PhoneCallPreferences, "updatedAt">>,
      m: M,
    ): Promise<PhoneCallResult<unknown>> => {
      const machine = writable()[0];
      if (machine === undefined) return offline(m);
      return write(
        machine.environmentId,
        preferencesPatch(shared().preferences, change, options.now()),
        m,
      );
    },
    /** A project's own choices, on each machine that has it. Null goes back to the shared ones. */
    saveProjectOverrides: async (
      members: ReadonlyArray<{
        readonly environmentId: EnvironmentId;
        readonly projectId: ProjectId;
      }>,
      overrides: PhoneCallOverrides | null,
      m: M,
    ): Promise<PhoneCallResult<unknown>> => {
      const machines = new Map(
        options.machines().map((machine) => [machine.environmentId, machine.settings]),
      );
      const results = await Promise.all(
        members.flatMap(({ environmentId, projectId }) => {
          const settings = machines.get(environmentId);
          if (settings === undefined) return [];
          const { phoneCalls: _phoneCalls, ...entry } =
            settings.projectSettingsOverrides[projectId] ?? {};
          return [
            runAtomCommand(
              registry,
              commands.updateSettings,
              {
                environmentId,
                input: {
                  patch: {
                    projectSettingsOverrides: {
                      [projectId]: overrides === null ? entry : { ...entry, phoneCalls: overrides },
                    },
                  },
                },
              },
              quiet,
            ).then((result) => settle(result, m)),
          ];
        }),
      );
      return results.find(({ ok }) => !ok) ?? results[0] ?? offline(m);
    },
    /** A typed key goes to every connected machine, as no app can read it back to pass it on. */
    saveProvider: async (
      id: VoiceProviderId,
      change: {
        readonly kind: VoiceProviderConnection["kind"];
        readonly fromNumber: string;
        readonly apiKey?: VoiceProviderConnection["apiKey"];
      },
      m: M,
    ): Promise<PhoneCallResult<unknown>> => {
      const machines = permitted(AuthSettingsWriteScope, AuthProvidersManageScope);
      const patch = providerPatch(id, shared().providers[id], change, options.now());
      const results = await Promise.all(
        (change.apiKey ? machines : machines.slice(0, 1)).map(({ environmentId }) =>
          write(environmentId, patch, m),
        ),
      );
      // One machine is enough to go on: the others are listed as needing the key.
      return results.find(({ ok }) => ok) ?? results[0] ?? offline(m);
    },
    removeProvider: async (id: VoiceProviderId, m: M): Promise<PhoneCallResult<unknown>> => {
      const machine = writable()[0];
      if (machine === undefined) return offline(m);
      const at = nextEditStamp(options.now(), shared().providers[id]?.updatedAt);
      return write(machine.environmentId, { removals: { [id]: at } }, m);
    },
    /** Saves and publishes. The publish goes on after this returns; the agent's status follows it. */
    saveAgent: async (
      id: VoiceAgentId,
      draft: VoiceAgentDraft,
      m: M,
    ): Promise<PhoneCallResult<unknown>> => {
      const machine = machineForProvider(writable(), draft.providerId);
      if (machine === undefined) return offline(m);
      const current = shared();
      const first = current.preferences.defaultAgentId === null;
      const saved = await write(
        machine.environmentId,
        {
          ...agentPatch(id, current.agents[id], draft, options.now()),
          ...(first
            ? preferencesPatch(current.preferences, { defaultAgentId: id }, options.now())
            : {}),
        },
        m,
      );
      if (!saved.ok) return saved;
      return settle(
        await runAtomCommand(
          registry,
          commands.publishVoiceAgent,
          { environmentId: machine.environmentId, input: { agentId: id } },
          quiet,
        ),
        m,
      );
    },
    removeAgent: async (
      agentId: VoiceAgentId,
      replacementId: VoiceAgentId | null,
      m: M,
    ): Promise<PhoneCallResult<unknown>> => {
      const machine = machineForProvider(writable(), shared().agents[agentId]?.providerId);
      if (machine === undefined) return offline(m);
      return settle(
        await runAtomCommand(
          registry,
          commands.removeVoiceAgent,
          { environmentId: machine.environmentId, input: { agentId, replacementId } },
          quiet,
        ),
        m,
      );
    },
    providerOptions: async (
      input: VoiceProviderOptionsInput,
      m: M,
    ): Promise<PhoneCallResult<VoiceProviderOptions>> => {
      const key = input.unsaved?.apiKey;
      const machine = machineForProvider(
        isSecretReference(key)
          ? permitted(AuthSettingsWriteScope, AuthProvidersManageScope)
          : writable(),
        input.providerId,
      );
      if (machine === undefined) return offline(m);
      return settle(
        await runAtomCommand(
          registry,
          commands.voiceProviderOptions,
          { environmentId: machine.environmentId, input },
          quiet,
        ),
        m,
      );
    },
    /** Machines a voice agent cannot reach to look something up. */
    unreachableMachines: async (): Promise<ReadonlySet<EnvironmentId>> => {
      const found = await Promise.all(
        options.machines().map(async ({ environmentId }) => {
          const result = await runAtomCommand(
            registry,
            commands.phoneCallMachineStatus,
            { environmentId, input: {} },
            quiet,
          );
          return result._tag === "Success" && !result.value.lookupsReachable ? [environmentId] : [];
        }),
      );
      return new Set(found.flat());
    },
    testCall: async (
      agentId: VoiceAgentId,
      m: M,
    ): Promise<
      PhoneCallResult<{ readonly environmentId: EnvironmentId; readonly call: PhoneCall }>
    > => {
      const machine = machineForProvider(
        permitted(AuthOrchestrationOperateScope),
        shared().agents[agentId]?.providerId,
      );
      if (machine === undefined) return offline(m);
      const { environmentId } = machine;
      const result = settle(
        await runAtomCommand(
          registry,
          commands.startPhoneCall,
          { environmentId, input: { agentId } },
          quiet,
        ),
        m,
      );
      return result.ok ? { ok: true, value: { environmentId, call: result.value } } : result;
    },
    callAboutThread: async (
      environmentId: EnvironmentId,
      threadId: ThreadId,
      m: M,
    ): Promise<PhoneCallResult<PhoneCall>> =>
      settle(
        await runAtomCommand(
          registry,
          commands.startPhoneCall,
          { environmentId, input: { threadId } },
          quiet,
        ),
        m,
      ),
    readCall: async (
      environmentId: EnvironmentId,
      callId: PhoneCallId,
      m: M,
    ): Promise<PhoneCallResult<PhoneCall>> =>
      settle(
        await runAtomCommand(
          registry,
          commands.getPhoneCall,
          { environmentId, input: { callId } },
          quiet,
        ),
        m,
      ),
    cancelCall: async (
      environmentId: EnvironmentId,
      callId: PhoneCallId,
      m: M,
    ): Promise<PhoneCallResult<unknown>> =>
      settle(
        await runAtomCommand(
          registry,
          commands.cancelPhoneCall,
          { environmentId, input: { callId } },
          quiet,
        ),
        m,
      ),
  };

  return {
    ...actions,
    /** First setup in one go: the provider, the user's number, and a voice agent ready to call. */
    setUp: async (
      input: {
        readonly providerId: VoiceProviderId;
        readonly agentId: VoiceAgentId;
        readonly kind: VoiceProviderConnection["kind"];
        readonly apiKey?: VoiceProviderConnection["apiKey"];
        readonly fromNumber: string;
        readonly phoneNumber: string;
      },
      m: M,
    ): Promise<PhoneCallResult<unknown>> => {
      const { providerId, agentId, kind, apiKey } = input;
      const key = apiKey === undefined || apiKey === "" ? {} : { apiKey };
      const found = await actions.providerOptions({ providerId, unsaved: { kind, ...key } }, m);
      if (!found.ok) return found;
      const fromNumber = input.fromNumber || found.value.numbers[0];
      if (fromNumber === undefined) {
        return {
          ok: false,
          problem: m(msg("Your voice provider account has no number to call from yet.")),
        };
      }
      const provider = await actions.saveProvider(providerId, { kind, fromNumber, ...key }, m);
      if (!provider.ok) return provider;
      const number = await actions.savePreferences({ phoneNumber: input.phoneNumber }, m);
      if (!number.ok || Object.keys(shared().agents).length > 0) return number;
      return actions.saveAgent(
        agentId,
        quickQuestionAgent(providerId, found.value.defaultVoice, m),
        m,
      );
    },
  };
}

export type PhoneCallActions = ReturnType<typeof createPhoneCallActions>;

/**
 * Brings every connected machine up to date now and whenever one connects or changes. Each app
 * starts it once; two apps doing the same at once send patches that change nothing.
 */
export function startPhoneCallSync(options: {
  readonly registry: AtomRegistry.AtomRegistry;
  readonly updateSettings: Commands["updateSettings"];
  readonly configsAtom: Atom.Atom<ReadonlyMap<EnvironmentId, ServerConfig>>;
  readonly connectedIdsAtom: Atom.Atom<ReadonlyArray<EnvironmentId>>;
  readonly mayWrite: (environmentId: EnvironmentId, scope: AuthEnvironmentScope) => boolean;
}): () => void {
  const { registry } = options;
  const sync = createPhoneCallSync({
    mayWrite: options.mayWrite,
    send: (environmentId, phoneCalls) => {
      void runAtomCommand(
        registry,
        options.updateSettings,
        { environmentId, input: { patch: { phoneCalls } } },
        { reportFailure: false },
      );
    },
  });
  const update = () =>
    sync.update(
      phoneCallMachines(registry.get(options.configsAtom), registry.get(options.connectedIdsAtom)),
    );
  const stops = [
    registry.subscribe(options.configsAtom, update),
    registry.subscribe(options.connectedIdsAtom, update),
  ];
  update();
  return () => {
    for (const stop of stops) stop();
  };
}
