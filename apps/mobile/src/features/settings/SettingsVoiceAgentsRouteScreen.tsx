import {
  agentChoiceProblem,
  agentEntries,
  callableAgent,
  isAgentInUse,
  PHONE_CALL_TRIGGERS,
  phoneCallMachineProblems,
  providerEntries,
  TRIGGER_MINUTE_CHOICES,
  VOICE_PROVIDER_NAMES,
  voiceAgentStatus,
  voiceAgentSummary,
} from "@t3tools/client-runtime/phone-calls";
import { AuthSettingsWriteScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  VoiceAgentId,
  VoiceProviderId,
  type PhoneCallOverrides,
  type PhoneCallTrigger,
  type PhoneCallTriggerRule,
} from "@t3tools/contracts/phoneCalls";
import { resolvePhoneCallRule } from "@t3tools/shared/phoneCalls";
import { useGT, useMessages } from "gt-react-native";
import { useEffect, useState } from "react";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListRow } from "../../components/ui/ListRow";
import { ListToggleRow } from "../../components/ui/ListToggleRow";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { uuidv4 } from "../../lib/uuid";
import { phoneCallActions, usePhoneCallSettings } from "../../state/phoneCalls";
import { useEnvironmentScope } from "../../state/session";
import { SettingsScreen } from "./components/SettingsScreen";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsSelectRow } from "./components/SettingsSelectRow";
import { useSettingsEnvironmentFilter } from "./settings-environment-filter";
import {
  CallingYouSheet,
  TestCallSheet,
  VoiceAgentSheet,
  VoiceProviderSheet,
} from "./VoiceAgentSheets";

const NO_MACHINES: ReadonlySet<EnvironmentId> = new Set();
const SHARED = "shared";
const DEFAULT_AGENT = "default";

type Open =
  | { readonly kind: "set-up"; readonly id: VoiceProviderId; readonly agentId: VoiceAgentId }
  | { readonly kind: "provider"; readonly id: VoiceProviderId }
  | { readonly kind: "agent"; readonly id: VoiceAgentId }
  | { readonly kind: "test"; readonly id: VoiceAgentId }
  | { readonly kind: "calling" };

export function SettingsVoiceAgentsRouteScreen() {
  const gt = useGT();
  const m = useMessages();
  const insets = useSafeAreaInsets();
  const { machines, shared } = usePhoneCallSettings();
  const first = machines[0];
  const readOnly = !useEnvironmentScope(first?.environmentId ?? null, AuthSettingsWriteScope);
  const [open, setOpen] = useState<Open | null>(null);
  const [unreachable, setUnreachable] = useState(NO_MACHINES);
  const machineKey = machines.map(({ environmentId }) => environmentId).join();
  const close = () => setOpen(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- asks each machine over the network whether calls can reach it
  useEffect(() => {
    let current = true;
    if (machineKey !== "") {
      void phoneCallActions.unreachableMachines().then((found) => {
        if (current) setUnreachable(found);
      });
    }
    return () => {
      current = false;
    };
  }, [machineKey]);

  const report = (
    title: string,
    run: Promise<{ readonly ok: boolean; readonly problem?: string }>,
  ) =>
    void run.then((result) => {
      if (!result.ok) Dialog.alert(title, result.problem);
    });

  const agents = agentEntries(shared);
  const providers = providerEntries(shared);
  const { preferences } = shared;
  const ready = providers.length > 0 && preferences.phoneNumber !== "";

  const removeAgent = (id: VoiceAgentId, replacementId: VoiceAgentId | null) =>
    report(
      gt`Could not delete the voice agent`,
      phoneCallActions.removeAgent(id, replacementId, m),
    );
  const confirmDelete = (id: VoiceAgentId) => {
    const name = shared.agents[id]?.name ?? "";
    const others = agents.filter(
      ([other, agent]) => other !== id && agentChoiceProblem(agent) === null,
    );
    const title = gt`Delete ${{ name }}?`;
    if (isAgentInUse(shared, id) && others.length > 0) {
      Dialog.alert(
        title,
        gt`It is also removed from your voice provider. Choose which voice agent takes over its calls.`,
        [
          { text: gt`Cancel`, style: "cancel" },
          ...others.map(([other, agent]) => ({
            text: agent.name,
            onPress: () => removeAgent(id, other),
          })),
        ],
      );
      return;
    }
    void Dialog.confirm({
      title,
      message: gt`It is also removed from your voice provider.`,
      confirmText: gt`Delete`,
      destructive: true,
      onConfirm: () => removeAgent(id, null),
    });
  };
  const showAgent = (id: VoiceAgentId) => {
    const agent = shared.agents[id];
    if (agent === undefined) return;
    const status = voiceAgentStatus(shared, id, m);
    const canCall =
      agentChoiceProblem(agent) === null &&
      machines.some(({ settings }) => callableAgent(settings.phoneCalls, id));
    Dialog.alert(agent.name, status.detail ?? status.label, [
      ...(canCall ? [{ text: gt`Call me now`, onPress: () => setOpen({ kind: "test", id }) }] : []),
      ...(readOnly
        ? []
        : [
            { text: gt`Edit`, onPress: () => setOpen({ kind: "agent", id }) },
            ...(status.kind === "failed" || status.kind === "unpublished"
              ? [
                  {
                    text: gt`Publish`,
                    onPress: () =>
                      report(
                        gt`Could not publish ${{ name: agent.name }}`,
                        phoneCallActions.publish(id, m),
                      ),
                  },
                ]
              : []),
            ...(preferences.defaultAgentId === id || agentChoiceProblem(agent) !== null
              ? []
              : [
                  {
                    text: gt`Use by default`,
                    onPress: () =>
                      report(
                        gt`Could not change the default`,
                        phoneCallActions.savePreferences({ defaultAgentId: id }, m),
                      ),
                  },
                ]),
            {
              text: gt`Delete`,
              style: "destructive" as const,
              onPress: () => confirmDelete(id),
            },
          ]),
      { text: gt`Cancel`, style: "cancel" },
    ]);
  };

  return (
    <SettingsScreen title={gt`Voice agents`}>
      <ScreenScrollView
        contentInsetAdjustmentBehavior="automatic"
        className="flex-1"
        contentContainerClassName="gap-6 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
        {first === undefined ? (
          <Text className="px-2 text-base text-foreground-muted">
            {gt`Connect a machine that supports phone calls first.`}
          </Text>
        ) : (
          <>
            <SettingsSection
              separated
              footer={gt`Agents that phone you when a thread needs you. They only ever call your number, and every machine uses the same ones.`}
            >
              {agents.map(([id, agent]) => (
                <ListRow
                  key={id}
                  label={agent.name}
                  description={voiceAgentSummary(agent, m)}
                  detail={voiceAgentStatus(shared, id, m).label}
                  onPress={() => showAgent(id)}
                />
              ))}
              <ListActionRow
                icon={ready ? "plus" : "iphone"}
                label={ready ? gt`New voice agent` : gt`Set up phone calls`}
                disabled={readOnly}
                onPress={() =>
                  setOpen(
                    ready
                      ? { kind: "agent", id: VoiceAgentId.make(uuidv4()) }
                      : {
                          kind: "set-up",
                          id: providers[0]?.[0] ?? VoiceProviderId.make(uuidv4()),
                          agentId: VoiceAgentId.make(uuidv4()),
                        },
                  )
                }
              />
            </SettingsSection>
            {ready ? (
              <>
                <SettingsSection separated title={gt`Calling you`}>
                  <ListRow
                    label={gt`Your phone number`}
                    detail={preferences.phoneNumber}
                    disabled={readOnly}
                    onPress={() => setOpen({ kind: "calling" })}
                  />
                  <ListRow
                    label={gt`Quiet hours`}
                    detail={
                      preferences.quietHours.enabled
                        ? gt`${{ start: preferences.quietHours.start }} to ${{ end: preferences.quietHours.end }}`
                        : gt`Off`
                    }
                    disabled={readOnly}
                    onPress={() => setOpen({ kind: "calling" })}
                  />
                </SettingsSection>
                <WhenToCallSection readOnly={readOnly} />
                <SettingsSection separated title={gt`Voice providers`}>
                  {providers.map(([id, provider]) => (
                    <ListRow
                      key={id}
                      label={VOICE_PROVIDER_NAMES[provider.kind]}
                      description={gt`Calls from ${{ number: provider.fromNumber }}`}
                      disabled={readOnly}
                      onPress={() => setOpen({ kind: "provider", id })}
                    />
                  ))}
                  {phoneCallMachineProblems({ machines, shared, unreachable }, m).map((problem) => (
                    <ListRow
                      key={`${problem.environmentId}:${problem.kind}:${problem.providerId ?? ""}`}
                      label={problem.title}
                      description={problem.detail}
                      disabled={readOnly || problem.providerId === undefined}
                      onPress={() => {
                        if (problem.providerId) {
                          setOpen({ kind: "provider", id: problem.providerId });
                        }
                      }}
                    />
                  ))}
                  <ListActionRow
                    icon="plus"
                    label={gt`Add provider`}
                    disabled={readOnly}
                    onPress={() =>
                      setOpen({ kind: "provider", id: VoiceProviderId.make(uuidv4()) })
                    }
                  />
                </SettingsSection>
              </>
            ) : null}
          </>
        )}
      </ScreenScrollView>
      {open?.kind === "set-up" ? (
        <VoiceProviderSheet
          id={open.id}
          saved={shared.providers[open.id]}
          setUp={{ agentId: open.agentId, phoneNumber: preferences.phoneNumber }}
          onClose={close}
        />
      ) : null}
      {open?.kind === "provider" ? (
        <VoiceProviderSheet
          id={open.id}
          saved={shared.providers[open.id]}
          {...(agents.some(([, agent]) => agent.providerId === open.id)
            ? {}
            : {
                onRemove: () =>
                  report(
                    gt`Could not remove the provider`,
                    phoneCallActions.removeProvider(open.id, m),
                  ),
              })}
          onClose={close}
        />
      ) : null}
      {open?.kind === "agent" ? (
        <VoiceAgentSheet
          id={open.id}
          saved={shared.agents[open.id]}
          settings={shared}
          onClose={close}
        />
      ) : null}
      {open?.kind === "calling" ? (
        <CallingYouSheet
          phoneNumber={preferences.phoneNumber}
          quietHours={preferences.quietHours}
          onClose={close}
        />
      ) : null}
      {open?.kind === "test" ? <TestCallSheet agentId={open.id} onClose={close} /> : null}
    </SettingsScreen>
  );
}

/** When calls are placed, for every project or one of them. */
function WhenToCallSection({ readOnly }: { readonly readOnly: boolean }) {
  const gt = useGT();
  const m = useMessages();
  const { machines, shared } = usePhoneCallSettings();
  const { projectGroups } = useSettingsEnvironmentFilter();
  const [projectKey, setProjectKey] = useState(SHARED);
  const [choosingAgents, setChoosingAgents] = useState(false);
  const group = projectGroups.find(({ key }) => key === projectKey);
  const members = (group?.members ?? []).map(({ project }) => ({
    environmentId: project.environmentId,
    projectId: project.id,
  }));
  const overrides: PhoneCallOverrides | undefined = members
    .map(
      ({ environmentId, projectId }) =>
        machines.find((machine) => machine.environmentId === environmentId)?.settings
          .projectSettingsOverrides[projectId]?.phoneCalls,
    )
    .find((entry) => entry !== undefined);
  const { triggers } = shared.preferences;
  const save = (trigger: PhoneCallTrigger, change: Partial<PhoneCallTriggerRule>) => {
    const run =
      group === undefined
        ? phoneCallActions.savePreferences(
            { triggers: { ...triggers, [trigger]: { ...triggers[trigger], ...change } } },
            m,
          )
        : phoneCallActions.saveProjectOverrides(
            members,
            {
              ...overrides,
              triggers: {
                ...overrides?.triggers,
                [trigger]: {
                  ...(overrides?.triggers?.[trigger] ?? { ...triggers[trigger], agentId: null }),
                  ...change,
                },
              },
            },
            m,
          );
    void run.then((result) => {
      if (!result.ok) Dialog.alert(gt`Could not save when to call`, result.problem);
    });
  };
  const agents = agentEntries(shared);
  return (
    <SettingsSection
      separated
      title={gt`When to call`}
      footer={gt`Only in threads where you allow phone calls. A thread can change these in its own menu.`}
    >
      {projectGroups.length === 0 ? null : (
        <SettingsSelectRow
          label={gt`Applies to`}
          value={group?.label ?? gt`All projects`}
          actions={[
            {
              id: SHARED,
              title: gt`All projects`,
              state: group === undefined ? "on" : "off",
            },
            ...projectGroups.map(({ key, label }) => ({
              id: key,
              title: label,
              state: key === projectKey ? ("on" as const) : ("off" as const),
            })),
          ]}
          onSelect={setProjectKey}
        />
      )}
      {PHONE_CALL_TRIGGERS.flatMap(({ trigger, label, description, minutes }) => {
        const name = m(label);
        const rule = resolvePhoneCallRule({
          trigger,
          thread: undefined,
          project: overrides,
          settings: shared,
        });
        const own =
          group === undefined
            ? triggers[trigger].agentId
            : (overrides?.triggers?.[trigger]?.agentId ?? null);
        return [
          <ListToggleRow
            key={trigger}
            label={name}
            {...(description === undefined ? {} : { description: m(description) })}
            value={rule.enabled}
            disabled={readOnly}
            onValueChange={(enabled) => save(trigger, { enabled })}
          />,
          ...(minutes && rule.enabled
            ? [
                <SettingsSelectRow
                  key={`${trigger}:minutes`}
                  label={gt`Minutes`}
                  value={gt`${{ minutes: rule.minutes }} min`}
                  disabled={readOnly}
                  actions={[...new Set([...TRIGGER_MINUTE_CHOICES, rule.minutes])]
                    .sort((a, b) => a - b)
                    .map((value) => ({
                      id: String(value),
                      title: gt`${{ minutes: value }} min`,
                      state: value === rule.minutes ? "on" : "off",
                    }))}
                  onSelect={(value) => save(trigger, { minutes: Number(value) })}
                />,
              ]
            : []),
          ...(choosingAgents && rule.enabled
            ? [
                <SettingsSelectRow
                  key={`${trigger}:agent`}
                  label={gt`Voice agent`}
                  value={own === null ? gt`Default agent` : (shared.agents[own]?.name ?? "")}
                  disabled={readOnly}
                  actions={[
                    {
                      id: DEFAULT_AGENT,
                      title: gt`Default agent`,
                      state: own === null ? "on" : "off",
                    },
                    ...agents.map(([id, agent]) => {
                      const problem = trigger === "agent" ? null : agentChoiceProblem(agent, m);
                      return {
                        id,
                        title: agent.name,
                        ...(problem === null
                          ? {}
                          : { subtitle: problem, attributes: { disabled: true } }),
                        state: own === id ? ("on" as const) : ("off" as const),
                      };
                    }),
                  ]}
                  onSelect={(id) =>
                    save(trigger, {
                      agentId: id === DEFAULT_AGENT ? null : VoiceAgentId.make(id),
                    })
                  }
                />,
              ]
            : []),
        ];
      })}
      <ListActionRow
        label={choosingAgents ? gt`Hide agents` : gt`Choose agents`}
        onPress={() => setChoosingAgents((value) => !value)}
      />
      {group !== undefined && overrides !== undefined && !readOnly ? (
        <ListActionRow
          label={gt`Use the shared settings`}
          onPress={() => void phoneCallActions.saveProjectOverrides(members, null, m)}
        />
      ) : null}
    </SettingsSection>
  );
}
