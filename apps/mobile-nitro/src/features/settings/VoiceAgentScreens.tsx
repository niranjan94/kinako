import { useAtomValue } from "@effect/atom-react";
import {
  agentChoiceProblem,
  agentEntries,
  blankAgent,
  callableAgent,
  isAgentInUse,
  normalizePhoneNumber,
  parseClockTime,
  PHONE_CALL_TRIGGERS,
  phoneCallDetail,
  phoneCallMachineProblems,
  phoneCallTitle,
  phoneNumberProblem,
  providerEntries,
  TRIGGER_MINUTE_CHOICES,
  VOICE_PROVIDER_NAMES,
  voiceAgentProblem,
  voiceAgentStatus,
  voiceAgentSummary,
  voiceChoices,
  voiceLanguageChoices,
  type VoiceAgentDraft,
} from "@t3tools/client-runtime/phone-calls";
import { AuthSettingsWriteScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  VoiceAgentId,
  VoiceProviderId,
  type PhoneCall,
  type PhoneCallOverrides,
  type PhoneCallTrigger,
  type PhoneCallTriggerRule,
  type VoiceAgent,
  type VoiceProviderOptions,
} from "@t3tools/contracts/phoneCalls";
import { resolvePhoneCallRule, voiceAgentVariables } from "@t3tools/shared/phoneCalls";
import { msg } from "gt-i18n";
import { type StackNavigationProp, useNavigation, useRoute } from "nitro-ui-navigation";
import { View } from "nitro-ui-renderer";
import { useEffect, useState, type ReactNode } from "react";

import { useLocale, useMessages } from "../../i18n/messages.ts";
import { randomUUID } from "../../platform/native.ts";
import type { SettingsRoutes } from "../../routes.ts";
import { phoneCallActions, usePhoneCallSettings } from "../../state/phoneCalls.ts";
import { projectGroupsAtom } from "../../state/projects.ts";
import { useEnvironmentScope } from "../../state/server.ts";
import { GroupedRow, GroupedSection } from "../../ui/Grouped.tsx";
import { NavigationBar } from "../../ui/NavigationBar.tsx";
import { alert, chooseOption, confirmAlert, dismissKeyboard } from "../../ui/uikit.ts";
import { PhoneCallTranscript } from "../thread/PhoneCallCard.tsx";
import {
  ActionRow,
  ChoiceMenuRow,
  ChoiceRow,
  FieldRow,
  Note,
  SettingsPage,
  ToggleRow,
  ValueRow,
} from "./controls.tsx";

const NO_MACHINES: ReadonlySet<EnvironmentId> = new Set();
const SHARED = "shared";
const DEFAULT_AGENT = "default";
const CALL_MINUTES = [1, 2, 3, 5, 10, 15, 20, 30, 45, 60];

type Result = { readonly ok: boolean; readonly problem?: string };
type Navigation = StackNavigationProp<SettingsRoutes>;

const report = (title: string, run: Promise<Result>) =>
  void run.then((result) => {
    if (!result.ok) alert(title, result.problem ?? "");
  });

const useReadOnly = (environmentId: EnvironmentId | undefined) =>
  !useEnvironmentScope(environmentId ?? null, AuthSettingsWriteScope);

/** A pushed form with Save in its bar. `save` runs once at a time and leaves when it works. */
function FormPage(props: {
  readonly title: string;
  readonly confirm: string;
  readonly readOnly: boolean;
  readonly save: () => Promise<Result>;
  readonly children: (problem: string | undefined, saving: boolean) => ReactNode;
}) {
  const m = useMessages();
  const navigation = useNavigation<Navigation>();
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | undefined>(undefined);
  const submit = async () => {
    if (saving || props.readOnly) return;
    dismissKeyboard();
    setSaving(true);
    setProblem(undefined);
    const result = await props.save();
    setSaving(false);
    if (!result.ok) setProblem(result.problem);
    else if (navigation.isFocused()) navigation.goBack();
  };
  return (
    <View layout={{ flex: 1 }}>
      <NavigationBar
        itemStyle="standard"
        title={{ text: props.title }}
        confirm={{
          label: props.confirm,
          disabled: props.readOnly,
          busyLabel: saving ? m(msg("Saving…")) : undefined,
          onPress: () => void submit(),
        }}
      />
      <SettingsPage lazy>{props.children(problem, saving)}</SettingsPage>
    </View>
  );
}

export function VoiceAgentsScreen() {
  const m = useMessages();
  const navigation = useNavigation<Navigation>();
  const { machines, shared } = usePhoneCallSettings();
  const readOnly = useReadOnly(machines[0]?.environmentId);
  const [unreachable, setUnreachable] = useState(NO_MACHINES);
  const machineKey = machines.map(({ environmentId }) => environmentId).join();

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

  const agents = agentEntries(shared);
  const providers = providerEntries(shared);
  const { preferences } = shared;
  const ready = providers.length > 0 && preferences.phoneNumber !== "";
  if (machines.length === 0) {
    return (
      <SettingsPage>
        <Note>{m(msg("Connect a machine that supports phone calls first."))}</Note>
      </SettingsPage>
    );
  }
  return (
    <SettingsPage>
      <GroupedSection
        footer={m(
          msg(
            "Agents that phone you when a thread needs you. They only ever call your number, and every machine uses the same ones.",
          ),
        )}
      >
        {agents.map(([id, agent]) => (
          <GroupedRow
            key={id}
            title={agent.name}
            subtitle={voiceAgentSummary(agent, m)}
            detail={voiceAgentStatus(shared, id, m).label}
            chevron
            onPress={() => navigation.push("VoiceAgent", { agentId: id })}
          />
        ))}
        <ActionRow
          icon={ready ? "plus" : "iphone"}
          title={ready ? m(msg("New voice agent")) : m(msg("Set up phone calls"))}
          disabled={readOnly}
          onPress={() => {
            const agentId = VoiceAgentId.make(randomUUID());
            if (ready) return navigation.push("VoiceAgent", { agentId });
            navigation.push("VoiceProvider", {
              providerId: providers[0]?.[0] ?? VoiceProviderId.make(randomUUID()),
              setUpAgentId: agentId,
            });
          }}
        />
      </GroupedSection>
      {ready ? (
        <>
          <GroupedSection title={m(msg("Calling you"))}>
            <GroupedRow
              title={m(msg("Your phone number"))}
              detail={preferences.phoneNumber}
              chevron
              disabled={readOnly}
              onPress={() => navigation.push("CallingYou", undefined)}
            />
            <GroupedRow
              title={m(msg("Quiet hours"))}
              detail={
                preferences.quietHours.enabled
                  ? m(
                      msg`${{ start: preferences.quietHours.start }} to ${{ end: preferences.quietHours.end }}`,
                    )
                  : m(msg("Off"))
              }
              chevron
              disabled={readOnly}
              onPress={() => navigation.push("CallingYou", undefined)}
            />
          </GroupedSection>
          <WhenToCallSection readOnly={readOnly} />
          <GroupedSection title={m(msg("Voice providers"))}>
            {providers.map(([id, provider]) => (
              <GroupedRow
                key={id}
                title={VOICE_PROVIDER_NAMES[provider.kind]}
                subtitle={m(msg`Calls from ${{ number: provider.fromNumber }}`)}
                chevron
                disabled={readOnly}
                onPress={() => navigation.push("VoiceProvider", { providerId: id })}
              />
            ))}
            {phoneCallMachineProblems({ machines, shared, unreachable }, m).map((problem) => (
              <GroupedRow
                key={`${problem.environmentId}:${problem.kind}:${problem.providerId ?? ""}`}
                title={problem.title}
                subtitle={problem.detail}
                disabled={readOnly || problem.providerId === undefined}
                onPress={() => {
                  if (problem.providerId) {
                    navigation.push("VoiceProvider", { providerId: problem.providerId });
                  }
                }}
              />
            ))}
            <ActionRow
              icon="plus"
              title={m(msg("Add provider"))}
              disabled={readOnly}
              onPress={() =>
                navigation.push("VoiceProvider", {
                  providerId: VoiceProviderId.make(randomUUID()),
                })
              }
            />
          </GroupedSection>
        </>
      ) : null}
    </SettingsPage>
  );
}

/** When calls are placed, for every project or one of them. */
function WhenToCallSection({ readOnly }: { readonly readOnly: boolean }) {
  const m = useMessages();
  const { machines, shared } = usePhoneCallSettings();
  const groups = useAtomValue(projectGroupsAtom);
  const [projectKey, setProjectKey] = useState(SHARED);
  const [choosingAgents, setChoosingAgents] = useState(false);
  const group = groups.find(({ key }) => key === projectKey);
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
  const save = (trigger: PhoneCallTrigger, change: Partial<PhoneCallTriggerRule>) =>
    report(
      m(msg("Could not save when to call")),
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
          ),
    );
  const agents = agentEntries(shared);
  return (
    <GroupedSection
      title={m(msg("When to call"))}
      footer={m(
        msg(
          "Only in threads where you allow phone calls. A thread can change these in its own menu.",
        ),
      )}
    >
      {groups.length === 0 ? null : (
        <ChoiceMenuRow
          label={m(msg("Applies to"))}
          options={[
            { id: SHARED, title: msg("All projects") },
            ...groups.map(({ key, label }) => ({ id: key, title: label })),
          ]}
          selected={group === undefined ? SHARED : projectKey}
          onSelect={setProjectKey}
        />
      )}
      {PHONE_CALL_TRIGGERS.flatMap(({ trigger, label, description, minutes }) => {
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
          <ToggleRow
            key={trigger}
            title={m(label)}
            {...(description === undefined ? {} : { description: m(description) })}
            value={rule.enabled}
            disabled={readOnly}
            onChange={(enabled) => save(trigger, { enabled })}
          />,
          ...(minutes && rule.enabled
            ? [
                <ChoiceMenuRow
                  key={`${trigger}:minutes`}
                  label={m(msg("Minutes"))}
                  disabled={readOnly}
                  options={[...new Set([...TRIGGER_MINUTE_CHOICES, rule.minutes])]
                    .sort((a, b) => a - b)
                    .map((value) => ({
                      id: String(value),
                      title: m(msg`${{ minutes: value }} min`),
                    }))}
                  selected={String(rule.minutes)}
                  onSelect={(value) => save(trigger, { minutes: Number(value) })}
                />,
              ]
            : []),
          ...(choosingAgents && rule.enabled
            ? [
                <ChoiceMenuRow
                  key={`${trigger}:agent`}
                  label={m(msg("Voice agent"))}
                  disabled={readOnly}
                  options={[
                    { id: DEFAULT_AGENT, title: msg("Default agent") },
                    ...agents.map(([id, agent]) => ({
                      id,
                      title: agent.name,
                      denied:
                        (trigger === "agent" ? null : agentChoiceProblem(agent, m)) ?? undefined,
                    })),
                  ]}
                  selected={own ?? DEFAULT_AGENT}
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
      <ActionRow
        icon="iphone"
        title={choosingAgents ? m(msg("Hide agents")) : m(msg("Choose agents"))}
        onPress={() => setChoosingAgents((value) => !value)}
      />
      {group !== undefined && overrides !== undefined && !readOnly ? (
        <ActionRow
          icon="arrow.counterclockwise"
          title={m(msg("Use the shared settings"))}
          onPress={() =>
            report(
              m(msg("Could not save when to call")),
              phoneCallActions.saveProjectOverrides(members, null, m),
            )
          }
        />
      ) : null}
    </GroupedSection>
  );
}

/** The user's number and quiet hours. */
export function CallingYouScreen() {
  const m = useMessages();
  const { machines, shared } = usePhoneCallSettings();
  const readOnly = useReadOnly(machines[0]?.environmentId);
  const [saved] = useState(shared.preferences);
  const [phoneNumber, setPhoneNumber] = useState(saved.phoneNumber);
  const [enabled, setEnabled] = useState(saved.quietHours.enabled);
  const [start, setStart] = useState(saved.quietHours.start);
  const [end, setEnd] = useState(saved.quietHours.end);
  const save = async (): Promise<Result> => {
    const number = normalizePhoneNumber(phoneNumber);
    const [from, to] = [parseClockTime(start), parseClockTime(end)];
    const invalid =
      number === "" ? m(msg("Enter your phone number.")) : phoneNumberProblem(number, m);
    if (invalid !== null) return { ok: false, problem: invalid };
    if (from === null || to === null) {
      return { ok: false, problem: m(msg("Write times like 22:00.")) };
    }
    return phoneCallActions.savePreferences(
      { phoneNumber: number, quietHours: { ...saved.quietHours, enabled, start: from, end: to } },
      m,
    );
  };
  return (
    <FormPage
      title={m(msg("Calling you"))}
      confirm={m(msg("Save"))}
      readOnly={readOnly}
      save={save}
    >
      {(problem, saving) => (
        <>
          <GroupedSection problem={problem} footer={m(msg("The only number that can be called"))}>
            <FieldRow
              label={m(msg("Your phone number"))}
              placeholder="+14155550100"
              defaultValue={saved.phoneNumber}
              verbatim
              disabled={saving}
              onChange={setPhoneNumber}
            />
          </GroupedSection>
          <GroupedSection
            footer={m(msg("Calls wait until these end. Your time, on every machine."))}
          >
            <ToggleRow title={m(msg("Quiet hours"))} value={enabled} onChange={setEnabled} />
            <FieldRow
              label={m(msg({ context: "when quiet hours start" })`From`)}
              placeholder="22:00"
              defaultValue={saved.quietHours.start}
              verbatim
              disabled={saving || !enabled}
              onChange={setStart}
            />
            <FieldRow
              label={m(msg({ context: "when quiet hours end" })`Until`)}
              placeholder="08:00"
              defaultValue={saved.quietHours.end}
              verbatim
              disabled={saving || !enabled}
              onChange={setEnd}
            />
          </GroupedSection>
        </>
      )}
    </FormPage>
  );
}

/** The provider's key and calling number, and on first setup the user's own number too. */
export function VoiceProviderScreen() {
  const { providerId, setUpAgentId } = useRoute().params as SettingsRoutes["VoiceProvider"];
  const m = useMessages();
  const navigation = useNavigation<Navigation>();
  const { machines, shared } = usePhoneCallSettings();
  const readOnly = useReadOnly(machines[0]?.environmentId);
  const [saved] = useState(() => shared.providers[providerId]);
  const kind = saved?.kind ?? "smallest";
  const provider = VOICE_PROVIDER_NAMES[kind];
  const [apiKey, setApiKey] = useState("");
  const [fromNumber, setFromNumber] = useState(saved?.fromNumber ?? "");
  // The field is uncontrolled, so a number picked from the list remounts it.
  const [picked, setPicked] = useState(saved?.fromNumber ?? "");
  const [phoneNumber, setPhoneNumber] = useState(shared.preferences.phoneNumber);
  const [finding, setFinding] = useState(false);
  const stored = (saved?.apiKey ?? "") !== "";
  const key = apiKey.trim() === "" ? {} : { apiKey: apiKey.trim() };
  const inUse = agentEntries(shared).some(([, agent]) => agent.providerId === providerId);

  const find = async () => {
    setFinding(true);
    const found = await phoneCallActions.providerOptions(
      { providerId, unsaved: { kind, ...key } },
      m,
    );
    setFinding(false);
    if (!found.ok) return alert(m(msg("Could not find your numbers")), found.problem);
    const { numbers } = found.value;
    const index =
      numbers.length < 2
        ? 0
        : await chooseOption(
            m(msg("Call from")),
            numbers.map((number) => ({ title: number, selected: number === fromNumber })),
          );
    const number = numbers[index];
    if (number !== undefined) {
      setFromNumber(number);
      setPicked(number);
    } else if (numbers.length === 0) {
      alert(provider, m(msg`You don't have a number in ${{ provider }} yet.`));
    }
  };
  const save = async (): Promise<Result> => {
    const from = normalizePhoneNumber(fromNumber);
    const own = normalizePhoneNumber(phoneNumber);
    const invalid =
      phoneNumberProblem(from, m) ??
      (setUpAgentId === undefined ? null : phoneNumberProblem(own, m));
    if (invalid !== null) return { ok: false, problem: invalid };
    if (apiKey.trim() === "" && !stored) {
      return { ok: false, problem: m(msg("Enter the API key.")) };
    }
    if (setUpAgentId === undefined) {
      if (from === "") {
        return { ok: false, problem: m(msg("Enter the number to call from.")) };
      }
      return phoneCallActions.saveProvider(providerId, { kind, fromNumber: from, ...key }, m);
    }
    if (own === "") return { ok: false, problem: m(msg("Enter your phone number.")) };
    return phoneCallActions.setUp(
      {
        providerId,
        agentId: setUpAgentId,
        kind,
        fromNumber: from,
        phoneNumber: own,
        ...key,
      },
      m,
    );
  };
  return (
    <FormPage
      title={setUpAgentId === undefined ? provider : m(msg("Set up phone calls"))}
      confirm={m(msg("Save"))}
      readOnly={readOnly}
      save={save}
    >
      {(problem, saving) => (
        <>
          <GroupedSection
            problem={problem}
            footer={m(
              msg`Calls go through your own ${{ provider }} account, which bills you for them. The key needs access to every agent.`,
            )}
          >
            <FieldRow
              label={m(msg("API key"))}
              defaultValue=""
              verbatim
              secret
              stored={stored}
              disabled={saving}
              onChange={setApiKey}
            />
            <FieldRow
              key={picked}
              label={m(msg("Call from"))}
              placeholder="+14155550199"
              defaultValue={picked}
              verbatim
              disabled={saving}
              onChange={setFromNumber}
            />
            <ActionRow
              icon="magnifyingglass"
              title={m(msg("Find my numbers"))}
              busy={finding}
              disabled={saving || (apiKey.trim() === "" && !stored)}
              onPress={() => void find()}
            />
          </GroupedSection>
          {setUpAgentId === undefined ? null : (
            <GroupedSection
              footer={m(
                msg(
                  "The only number that can be called. Include the country code. No calls come between 22:00 and 08:00 unless you change that later.",
                ),
              )}
            >
              <FieldRow
                label={m(msg("Your phone number"))}
                placeholder="+14155550100"
                defaultValue={shared.preferences.phoneNumber}
                verbatim
                disabled={saving}
                onChange={setPhoneNumber}
              />
            </GroupedSection>
          )}
          {saved !== undefined && !inUse ? (
            <GroupedSection>
              <ActionRow
                icon="trash"
                title={m(msg("Remove provider"))}
                destructive
                disabled={saving || readOnly}
                onPress={() => {
                  report(
                    m(msg("Could not remove the provider")),
                    phoneCallActions.removeProvider(providerId, m),
                  );
                  navigation.goBack();
                }}
              />
            </GroupedSection>
          ) : null}
        </>
      )}
    </FormPage>
  );
}

/** One voice agent: what it says and how it calls, and what can be done with it. */
export function VoiceAgentScreen() {
  const { agentId } = useRoute().params as SettingsRoutes["VoiceAgent"];
  const m = useMessages();
  const navigation = useNavigation<Navigation>();
  const { machines, shared } = usePhoneCallSettings();
  const readOnly = useReadOnly(machines[0]?.environmentId);
  const providers = providerEntries(shared);
  const agent = shared.agents[agentId];
  const [initial] = useState<VoiceAgentDraft>(
    () =>
      agent ??
      blankAgent(providers[0]?.[0] ?? VoiceProviderId.make("none"), { id: "blake", name: "Blake" }),
  );
  const [draft, setDraft] = useState(initial);
  const [options, setOptions] = useState<VoiceProviderOptions | null>(null);
  const [choosingVoice, setChoosingVoice] = useState(false);
  const change = (next: Partial<VoiceAgentDraft>) =>
    setDraft((current) => ({ ...current, ...next }));
  const { providerId } = draft;

  useEffect(() => {
    let current = true;
    void phoneCallActions.providerOptions({ providerId }, m).then((result) => {
      if (current) setOptions(result.ok ? result.value : null);
    });
    return () => {
      current = false;
    };
  }, [providerId, m]);

  const variables = voiceAgentVariables(draft);
  const voices = voiceChoices(options, draft);
  const languages = voiceLanguageChoices(options, draft.language);
  const status = voiceAgentStatus(shared, agentId, m);
  const canCall = machines.some(({ settings }) => callableAgent(settings.phoneCalls, agentId));
  const setVariable = (name: string, next: Partial<VoiceAgent["variables"][number]>) =>
    // Read from the latest draft: two fields can change before a render.
    setDraft((current) => ({
      ...current,
      variables: voiceAgentVariables(current).map((variable) =>
        variable.name === name ? { ...variable, ...next } : variable,
      ),
    }));
  const save = async (): Promise<Result> => {
    const invalid = voiceAgentProblem(draft, m);
    return invalid === null
      ? phoneCallActions.saveAgent(agentId, { ...draft, variables }, m)
      : { ok: false, problem: invalid };
  };
  const remove = async () => {
    if (agent === undefined) return;
    const title = m(msg`Delete ${{ name: agent.name }}?`);
    const others = agentEntries(shared).filter(
      ([other, candidate]) => other !== agentId && agentChoiceProblem(candidate) === null,
    );
    let replacement: VoiceAgentId | null = null;
    if (isAgentInUse(shared, agentId) && others.length > 0) {
      const index = await chooseOption(
        m(msg`${{ question: title }} Choose which voice agent takes over its calls.`),
        others.map(([, candidate]) => ({ title: candidate.name, selected: false })),
      );
      const chosen = others[index];
      if (chosen === undefined) return;
      replacement = chosen[0];
    } else if (
      !(await confirmAlert({
        title,
        message: m(msg("It is also removed from your voice provider.")),
        confirmTitle: m(msg("Delete")),
        destructive: true,
      }))
    ) {
      return;
    }
    report(
      m(msg("Could not delete the voice agent")),
      phoneCallActions.removeAgent(agentId, replacement, m),
    );
    if (navigation.isFocused()) navigation.goBack();
  };

  return (
    <FormPage
      title={agent?.name ?? m(msg("New voice agent"))}
      confirm={m(msg("Publish"))}
      readOnly={readOnly}
      save={save}
    >
      {(problem, saving) => (
        <>
          <GroupedSection problem={problem}>
            <FieldRow
              label={m(msg("Name"))}
              defaultValue={initial.name}
              disabled={saving}
              onChange={(name) => change({ name: name.slice(0, 50) })}
            />
            {providers.length > 1 ? (
              <ChoiceMenuRow
                label={m(msg("Provider"))}
                options={providers.map(([id, provider]) => ({
                  id,
                  title: `${VOICE_PROVIDER_NAMES[provider.kind]} · ${provider.fromNumber}`,
                }))}
                selected={providerId}
                onSelect={(id) => change({ providerId: id })}
              />
            ) : null}
          </GroupedSection>
          <GroupedSection title={m(msg("Opening line"))}>
            <FieldRow
              placeholder={m(msg("What you hear first when you pick up"))}
              defaultValue={initial.openingLine}
              multiline
              disabled={saving}
              onChange={(openingLine) => change({ openingLine })}
            />
          </GroupedSection>
          <GroupedSection
            title={m(msg("Instructions"))}
            footer={m(
              msg`Type ${{ example: "{{name}}" }} to add a variable. Kinako always adds the reason for the call, how to look things up, and when to hang up.`,
            )}
          >
            <FieldRow
              defaultValue={initial.instructions}
              multiline
              disabled={saving}
              onChange={(instructions) => change({ instructions })}
            />
          </GroupedSection>
          {variables.map((variable) => (
            <GroupedSection
              key={variable.name}
              title={variable.name}
              footer={m(
                msg(
                  "The thread fills this in when it calls. Don't put secrets in it, because it goes to the provider.",
                ),
              )}
            >
              <FieldRow
                label={m(msg("What it is"))}
                defaultValue={variable.description}
                disabled={saving}
                onChange={(description) => setVariable(variable.name, { description })}
              />
              <FieldRow
                label={m(msg("Default"))}
                defaultValue={variable.default === undefined ? "" : String(variable.default)}
                disabled={saving}
                onChange={(text) => setVariable(variable.name, { default: text })}
              />
              <ToggleRow
                title={m(msg("Required"))}
                value={variable.required}
                onChange={(required) => setVariable(variable.name, { required })}
              />
            </GroupedSection>
          ))}
          <GroupedSection title={m(msg("Voice and call"))}>
            <ChoiceMenuRow
              label={m(msg("Language"))}
              options={languages.map(({ value, label }) => ({ id: value, title: label }))}
              selected={draft.language}
              onSelect={(language) => change({ language })}
            />
            <ValueRow
              label={m(msg("Voice"))}
              value={draft.voice.name}
              chevron="menu"
              onPress={() => setChoosingVoice((value) => !value)}
            />
            {choosingVoice
              ? voices.map((choice) => (
                  <ChoiceRow
                    key={choice.value}
                    title={choice.label}
                    selected={choice.value === draft.voice.id}
                    onPress={() => {
                      change({ voice: choice.voice });
                      setChoosingVoice(false);
                    }}
                  />
                ))
              : null}
            <ChoiceMenuRow
              label={m(msg("Longest call"))}
              options={[...new Set([...CALL_MINUTES, draft.maxMinutes])]
                .sort((a, b) => a - b)
                .map((minutes) => ({
                  id: String(minutes),
                  title: m(msg`${{ minutes }} min`),
                }))}
              selected={String(draft.maxMinutes)}
              onSelect={(minutes) => change({ maxMinutes: Number(minutes) })}
            />
          </GroupedSection>
          <GroupedSection
            {...(draft.voicemailMessage === null
              ? {}
              : { footer: m(msg("Left word for word. Variables don't work here.")) })}
          >
            <ToggleRow
              title={m(msg("Leave a voicemail message"))}
              value={draft.voicemailMessage !== null}
              onChange={(leave) =>
                change({
                  voicemailMessage: leave
                    ? m(msg("Hi, it's Kinako. A thread needs you. Open Kinako when you can."))
                    : null,
                })
              }
            />
            {draft.voicemailMessage === null ? null : (
              <FieldRow
                defaultValue={draft.voicemailMessage}
                multiline
                disabled={saving}
                onChange={(voicemailMessage) => change({ voicemailMessage })}
              />
            )}
          </GroupedSection>
          <GroupedSection
            footer={m(
              msg(
                "Answers your questions from the thread during the call. Anything the thread has printed can be sent to the text generation model and to the provider.",
              ),
            )}
          >
            <ToggleRow
              title={m(msg("Live lookups"))}
              value={draft.liveLookups}
              onChange={(liveLookups) => change({ liveLookups })}
            />
          </GroupedSection>
          {agent === undefined ? null : (
            <GroupedSection footer={status.detail ?? status.label}>
              <ActionRow
                icon="iphone"
                title={m(msg("Call me now"))}
                disabled={!canCall || agentChoiceProblem(agent) !== null}
                onPress={() => navigation.push("VoiceTestCall", { agentId })}
              />
              {shared.preferences.defaultAgentId === agentId ||
              agentChoiceProblem(agent) !== null ? null : (
                <ActionRow
                  icon="checkmark.circle"
                  title={m(msg("Use by default"))}
                  disabled={readOnly}
                  onPress={() =>
                    report(
                      m(msg("Could not change the default")),
                      phoneCallActions.savePreferences({ defaultAgentId: agentId }, m),
                    )
                  }
                />
              )}
              <ActionRow
                icon="trash"
                title={m(msg("Delete"))}
                destructive
                disabled={readOnly}
                onPress={() => void remove()}
              />
            </GroupedSection>
          )}
        </>
      )}
    </FormPage>
  );
}

/** A test call from Settings, followed until it ends. */
export function VoiceTestCallScreen() {
  const { agentId } = useRoute().params as SettingsRoutes["VoiceTestCall"];
  const m = useMessages();
  const locale = useLocale();
  const [call, setCall] = useState<{
    readonly environmentId: EnvironmentId;
    readonly call: PhoneCall;
  } | null>(null);
  const [starting, setStarting] = useState(false);
  const [problem, setProblem] = useState<string | undefined>(undefined);
  const callId = call?.call.callId;
  const environmentId = call?.environmentId;
  const ended = call?.call.state === "ended";

  useEffect(() => {
    if (callId === undefined || environmentId === undefined || ended) return;
    const timer = setInterval(() => {
      void phoneCallActions.readCall(environmentId, callId, m).then((result) => {
        if (result.ok) setCall({ environmentId, call: result.value });
      });
    }, 2_000);
    return () => clearInterval(timer);
  }, [callId, environmentId, ended, m]);

  const start = async () => {
    setStarting(true);
    setProblem(undefined);
    const result = await phoneCallActions.testCall(agentId, m);
    setStarting(false);
    if (result.ok) setCall(result.value);
    else setProblem(result.problem);
  };
  const stop = async () => {
    if (call === null) return;
    const result = await phoneCallActions.cancelCall(call.environmentId, call.call.callId, m);
    if (!result.ok) setProblem(result.problem);
  };
  return (
    <View layout={{ flex: 1 }}>
      <NavigationBar
        itemStyle="standard"
        title={{ text: call ? phoneCallTitle(call.call, m, locale) : m(msg("Call yourself?")) }}
      />
      <SettingsPage>
        <GroupedSection
          problem={problem ?? call?.call.problem}
          footer={
            call
              ? phoneCallDetail(call.call, m, locale)
              : m(msg("Your phone rings in a few seconds. Your voice provider bills this call."))
          }
        >
          {call === null ? (
            <ActionRow
              icon="iphone"
              title={m(msg("Call me now"))}
              busy={starting}
              spinner
              onPress={() => void start()}
            />
          ) : ended ? null : (
            <ActionRow
              icon="iphone"
              title={m(msg("Cancel call"))}
              destructive
              onPress={() => void stop()}
            />
          )}
        </GroupedSection>
        {call && call.call.transcript.length > 0 ? <PhoneCallTranscript call={call.call} /> : null}
      </SettingsPage>
    </View>
  );
}
