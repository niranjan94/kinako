import {
  blankAgent,
  normalizePhoneNumber,
  parseClockTime,
  phoneCallDetail,
  phoneCallTitle,
  phoneNumberProblem,
  providerEntries,
  VOICE_PROVIDER_NAMES,
  voiceAgentProblem,
  voiceChoices,
  voiceLanguageChoices,
  type VoiceAgentDraft,
} from "@t3tools/client-runtime/phone-calls";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  VoiceProviderId,
  type PhoneCall,
  type PhoneCallQuietHours,
  type PhoneCallSettings,
  type VoiceAgent,
  type VoiceAgentId,
  type VoiceProviderConnection,
  type VoiceProviderOptions,
} from "@t3tools/contracts/phoneCalls";
import { voiceAgentVariables } from "@t3tools/shared/phoneCalls";
import { useGT, useLocale, useMessages } from "gt-react-native";
import { useEffect, useState } from "react";
import { Keyboard } from "react-native";

import * as Dialog from "../../components/ui/Dialog";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListChoiceRow } from "../../components/ui/ListChoiceRow";
import { ListInputRow } from "../../components/ui/ListInputRow";
import { ListRow } from "../../components/ui/ListRow";
import { ListSection } from "../../components/ui/ListSection";
import { ListToggleRow } from "../../components/ui/ListToggleRow";
import { Sheet } from "../../components/ui/Sheet";
import { SheetFormScrollView } from "../../components/ui/SheetFormScrollView";
import { phoneCallActions } from "../../state/phoneCalls";
import { PhoneCallTranscript } from "../threads/PhoneCallCard";
import { SettingsSelectRow } from "./components/SettingsSelectRow";

const MINUTES = [1, 2, 3, 5, 10, 15, 20, 30, 45, 60];

function useFormSheet() {
  const [open, setOpen] = useState(true);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const submit = async (
    run: () => Promise<{ readonly ok: boolean; readonly problem?: string }>,
  ) => {
    if (saving) return;
    Keyboard.dismiss();
    setSaving(true);
    setProblem(null);
    const result = await run();
    setSaving(false);
    if (result.ok) setOpen(false);
    else setProblem(result.problem ?? "");
  };
  return { open, setOpen, saving, problem, setProblem, submit };
}

/** The provider's key and calling number, and on first setup the user's own number too. */
export function VoiceProviderSheet(props: {
  readonly id: VoiceProviderId;
  readonly saved: VoiceProviderConnection | undefined;
  /** Present while nothing is set up yet: also creates the first voice agent under this id. */
  readonly setUp?: { readonly agentId: VoiceAgentId; readonly phoneNumber: string };
  /** Absent while voice agents still call through it. */
  readonly onRemove?: () => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { open, setOpen, saving, problem, setProblem, submit } = useFormSheet();
  const kind = props.saved?.kind ?? "smallest";
  const provider = VOICE_PROVIDER_NAMES[kind];
  const [apiKey, setApiKey] = useState("");
  const [fromNumber, setFromNumber] = useState(props.saved?.fromNumber ?? "");
  const [phoneNumber, setPhoneNumber] = useState(props.setUp?.phoneNumber ?? "");
  const [finding, setFinding] = useState(false);
  const stored = (props.saved?.apiKey ?? "") !== "";

  const find = async () => {
    setFinding(true);
    setProblem(null);
    const found = await phoneCallActions.providerOptions(
      {
        providerId: props.id,
        unsaved: { kind, ...(apiKey.trim() === "" ? {} : { apiKey: apiKey.trim() }) },
      },
      m,
    );
    setFinding(false);
    if (!found.ok) return setProblem(found.problem);
    const [first] = found.value.numbers;
    if (first === undefined) {
      return setProblem(gt`You don't have a number in ${{ provider }} yet.`);
    }
    if (found.value.numbers.length === 1) return setFromNumber(first);
    Dialog.alert(
      gt`Call from`,
      undefined,
      found.value.numbers.map((number) => ({
        text: number,
        onPress: () => setFromNumber(number),
      })),
    );
  };

  const save = () =>
    void submit(async () => {
      const invalid =
        phoneNumberProblem(fromNumber, m) ??
        (props.setUp === undefined ? null : phoneNumberProblem(phoneNumber, m));
      if (invalid !== null) return { ok: false, problem: invalid };
      if (apiKey.trim() === "" && !stored) return { ok: false, problem: gt`Enter the API key.` };
      const key = apiKey.trim() === "" ? {} : { apiKey: apiKey.trim() };
      if (props.setUp === undefined) {
        if (fromNumber === "") return { ok: false, problem: gt`Enter the number to call from.` };
        return phoneCallActions.saveProvider(props.id, { kind, fromNumber, ...key }, m);
      }
      if (phoneNumber === "") return { ok: false, problem: gt`Enter your phone number.` };
      return phoneCallActions.setUp(
        {
          providerId: props.id,
          agentId: props.setUp.agentId,
          kind,
          fromNumber,
          phoneNumber,
          ...key,
        },
        m,
      );
    });

  return (
    <Sheet
      title={props.setUp === undefined ? provider : gt`Set up phone calls`}
      open={open}
      dismissDisabled={saving}
      confirm={{ label: gt`Save`, loading: saving, onPress: save }}
      onClose={props.onClose}
    >
      <SheetFormScrollView>
        <ListSection
          separated
          problem={problem ?? undefined}
          footer={gt`Calls go through your own ${{ provider }} account, which bills you for them. The key needs access to every agent.`}
        >
          <ListInputRow
            label={gt`API key`}
            value={apiKey}
            onChangeText={setApiKey}
            keyboard="verbatim"
            secret
            stored={stored}
            saving={saving}
            disabled={saving}
          />
          <ListInputRow
            label={gt`Call from`}
            value={fromNumber}
            onChangeText={(text) => setFromNumber(normalizePhoneNumber(text))}
            placeholder="+14155550199"
            keyboard="verbatim"
            disabled={saving}
          />
          <ListActionRow
            label={gt`Find my numbers`}
            loading={finding}
            disabled={saving || (apiKey.trim() === "" && !stored)}
            onPress={() => void find()}
          />
        </ListSection>
        {props.setUp === undefined ? null : (
          <ListSection
            footer={gt`The only number that can be called. Include the country code. No calls come between 22:00 and 08:00 unless you change that later.`}
          >
            <ListInputRow
              label={gt`Your phone number`}
              value={phoneNumber}
              onChangeText={(text) => setPhoneNumber(normalizePhoneNumber(text))}
              placeholder="+14155550100"
              keyboard="verbatim"
              disabled={saving}
            />
          </ListSection>
        )}
        {props.saved !== undefined && props.onRemove ? (
          <ListSection>
            <ListActionRow
              icon="trash"
              tone="danger"
              label={gt`Remove provider`}
              disabled={saving}
              onPress={() => {
                props.onRemove?.();
                setOpen(false);
              }}
            />
          </ListSection>
        ) : null}
      </SheetFormScrollView>
    </Sheet>
  );
}

/** The user's number and quiet hours. */
export function CallingYouSheet(props: {
  readonly phoneNumber: string;
  readonly quietHours: PhoneCallQuietHours;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { open, saving, problem, submit } = useFormSheet();
  const [phoneNumber, setPhoneNumber] = useState(props.phoneNumber);
  const [enabled, setEnabled] = useState(props.quietHours.enabled);
  const [start, setStart] = useState(props.quietHours.start);
  const [end, setEnd] = useState(props.quietHours.end);
  const save = () =>
    void submit(async () => {
      const [from, to] = [parseClockTime(start), parseClockTime(end)];
      const invalid =
        phoneNumber === "" ? gt`Enter your phone number.` : phoneNumberProblem(phoneNumber, m);
      if (invalid !== null) return { ok: false, problem: invalid };
      if (from === null || to === null) {
        return { ok: false, problem: gt`Write times like 22:00.` };
      }
      return phoneCallActions.savePreferences(
        { phoneNumber, quietHours: { ...props.quietHours, enabled, start: from, end: to } },
        m,
      );
    });
  return (
    <Sheet
      title={gt`Calling you`}
      open={open}
      dismissDisabled={saving}
      confirm={{ label: gt`Save`, loading: saving, onPress: save }}
      onClose={props.onClose}
    >
      <SheetFormScrollView>
        <ListSection problem={problem ?? undefined} footer={gt`The only number that can be called`}>
          <ListInputRow
            label={gt`Your phone number`}
            value={phoneNumber}
            onChangeText={(text) => setPhoneNumber(normalizePhoneNumber(text))}
            placeholder="+14155550100"
            keyboard="verbatim"
            disabled={saving}
          />
        </ListSection>
        <ListSection
          separated
          footer={gt`Calls wait until these end. Your time, on every machine.`}
        >
          <ListToggleRow label={gt`Quiet hours`} value={enabled} onValueChange={setEnabled} />
          <ListInputRow
            label={gt({ context: "when quiet hours start" })`From`}
            value={start}
            onChangeText={setStart}
            placeholder="22:00"
            keyboard="verbatim"
            disabled={saving || !enabled}
          />
          <ListInputRow
            label={gt({ context: "when quiet hours end" })`Until`}
            value={end}
            onChangeText={setEnd}
            placeholder="08:00"
            keyboard="verbatim"
            disabled={saving || !enabled}
          />
        </ListSection>
      </SheetFormScrollView>
    </Sheet>
  );
}

export function VoiceAgentSheet(props: {
  readonly id: VoiceAgentId;
  readonly saved: VoiceAgent | undefined;
  readonly settings: PhoneCallSettings;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { open, saving, problem, setProblem, submit } = useFormSheet();
  const providers = providerEntries(props.settings);
  const [draft, setDraft] = useState<VoiceAgentDraft>(
    () =>
      props.saved ??
      blankAgent(providers[0]?.[0] ?? VoiceProviderId.make("none"), { id: "blake", name: "Blake" }),
  );
  const [options, setOptions] = useState<VoiceProviderOptions | null>(null);
  const [choosingVoice, setChoosingVoice] = useState(false);
  const change = (next: Partial<VoiceAgentDraft>) => {
    setDraft((current) => ({ ...current, ...next }));
    setProblem(null);
  };
  const { providerId } = draft;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads the chosen provider's voices over the network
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
  const setVariable = (name: string, next: Partial<VoiceAgent["variables"][number]>) =>
    change({
      variables: variables.map((variable) =>
        variable.name === name ? { ...variable, ...next } : variable,
      ),
    });
  const save = () =>
    void submit(async () => {
      const invalid = voiceAgentProblem(draft, m);
      if (invalid !== null) return { ok: false, problem: invalid };
      return phoneCallActions.saveAgent(props.id, { ...draft, variables }, m);
    });

  return (
    <Sheet
      title={props.saved?.name ?? gt`New voice agent`}
      open={open}
      fullHeight
      dismissDisabled={saving}
      confirm={{ label: gt`Publish`, loading: saving, onPress: save }}
      onClose={props.onClose}
      pages={
        choosingVoice
          ? [
              {
                key: "voice",
                title: gt`Voice`,
                onBack: () => setChoosingVoice(false),
                children: (
                  <SheetFormScrollView>
                    <ListSection separated>
                      {voices.map((choice) => (
                        <ListChoiceRow
                          key={choice.value}
                          label={choice.label}
                          selected={choice.value === draft.voice.id}
                          onPress={() => {
                            change({ voice: choice.voice });
                            setChoosingVoice(false);
                          }}
                        />
                      ))}
                    </ListSection>
                  </SheetFormScrollView>
                ),
              },
            ]
          : []
      }
    >
      <SheetFormScrollView>
        <ListSection separated problem={problem ?? undefined}>
          <ListInputRow
            label={gt`Name`}
            value={draft.name}
            onChangeText={(name) => change({ name: name.slice(0, 50) })}
            disabled={saving}
          />
          {providers.length > 1 ? (
            <SettingsSelectRow
              label={gt`Provider`}
              value={props.settings.providers[providerId]?.fromNumber ?? ""}
              actions={providers.map(([id, provider]) => ({
                id,
                title: `${VOICE_PROVIDER_NAMES[provider.kind]} · ${provider.fromNumber}`,
                state: id === providerId ? "on" : "off",
              }))}
              onSelect={(id) => change({ providerId: VoiceProviderId.make(id) })}
            />
          ) : null}
        </ListSection>
        <ListSection title={gt`Opening line`}>
          <ListInputRow
            accessibilityLabel={gt`Opening line`}
            placeholder={gt`What you hear first when you pick up`}
            value={draft.openingLine}
            onChangeText={(openingLine) => change({ openingLine })}
            multiline
            disabled={saving}
          />
        </ListSection>
        <ListSection
          title={gt`Instructions`}
          footer={gt`Type ${{ example: "{{name}}" }} to add a variable. Kinako always adds the reason for the call, how to look things up, and when to hang up.`}
        >
          <ListInputRow
            accessibilityLabel={gt`Instructions`}
            value={draft.instructions}
            onChangeText={(instructions) => change({ instructions })}
            multiline
            disabled={saving}
          />
        </ListSection>
        {variables.map((variable) => (
          <ListSection
            key={variable.name}
            separated
            title={variable.name}
            footer={gt`The thread fills this in when it calls. Don't put secrets in it, because it goes to the provider.`}
          >
            <ListInputRow
              label={gt`What it is`}
              value={variable.description}
              onChangeText={(description) => setVariable(variable.name, { description })}
            />
            <ListInputRow
              label={gt`Default`}
              value={variable.default === undefined ? "" : String(variable.default)}
              onChangeText={(text) => setVariable(variable.name, { default: text })}
            />
            <ListToggleRow
              label={gt`Required`}
              value={variable.required}
              onValueChange={(required) => setVariable(variable.name, { required })}
            />
          </ListSection>
        ))}
        <ListSection separated title={gt`Voice and call`}>
          <SettingsSelectRow
            label={gt`Language`}
            value={languages.find(({ value }) => value === draft.language)?.label ?? ""}
            actions={languages.map(({ value, label }) => ({
              id: value,
              title: label,
              state: value === draft.language ? "on" : "off",
            }))}
            onSelect={(language) => change({ language })}
          />
          <ListRow
            label={gt`Voice`}
            detail={draft.voice.name}
            onPress={() => {
              Keyboard.dismiss();
              setChoosingVoice(true);
            }}
          />
          <SettingsSelectRow
            label={gt`Longest call`}
            value={gt`${{ minutes: draft.maxMinutes }} min`}
            actions={[...new Set([...MINUTES, draft.maxMinutes])]
              .sort((a, b) => a - b)
              .map((minutes) => ({
                id: String(minutes),
                title: gt`${{ minutes }} min`,
                state: minutes === draft.maxMinutes ? "on" : "off",
              }))}
            onSelect={(minutes) => change({ maxMinutes: Number(minutes) })}
          />
        </ListSection>
        <ListSection
          separated
          footer={
            draft.voicemailMessage === null
              ? undefined
              : gt`Left word for word. Variables don't work here.`
          }
        >
          <ListToggleRow
            label={gt`Leave a voicemail message`}
            value={draft.voicemailMessage !== null}
            onValueChange={(leave) =>
              change({
                voicemailMessage: leave
                  ? gt`Hi, it's Kinako. A thread needs you. Open Kinako when you can.`
                  : null,
              })
            }
          />
          {draft.voicemailMessage === null ? null : (
            <ListInputRow
              accessibilityLabel={gt`Voicemail message`}
              value={draft.voicemailMessage}
              onChangeText={(voicemailMessage) => change({ voicemailMessage })}
              multiline
            />
          )}
        </ListSection>
        <ListSection
          footer={gt`Answers your questions from the thread during the call. Anything the thread has printed can be sent to the text generation model and to the provider.`}
        >
          <ListToggleRow
            label={gt`Live lookups`}
            value={draft.liveLookups}
            onValueChange={(liveLookups) => change({ liveLookups })}
          />
        </ListSection>
      </SheetFormScrollView>
    </Sheet>
  );
}

/** A test call from Settings, followed until it ends. */
export function TestCallSheet(props: {
  readonly agentId: VoiceAgentId;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  const [call, setCall] = useState<{
    readonly environmentId: EnvironmentId;
    readonly call: PhoneCall;
  } | null>(null);
  const [starting, setStarting] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const callId = call?.call.callId;
  const environmentId = call?.environmentId;
  const ended = call?.call.state === "ended";

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- polls the running call, which has no subscription outside a thread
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
    setProblem(null);
    const result = await phoneCallActions.testCall(props.agentId, m);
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
    <Sheet
      title={call ? phoneCallTitle(call.call, m, locale) : gt`Call yourself?`}
      onClose={props.onClose}
    >
      <SheetFormScrollView>
        <ListSection
          problem={problem ?? call?.call.problem ?? undefined}
          footer={
            call
              ? phoneCallDetail(call.call, m, locale)
              : gt`Your phone rings in a few seconds. Your voice provider bills this call.`
          }
        >
          {call === null ? (
            <ListActionRow
              icon="iphone"
              label={gt`Call me now`}
              loading={starting}
              onPress={() => void start()}
            />
          ) : ended ? null : (
            <ListActionRow
              icon="iphone"
              tone="danger"
              label={gt`Cancel call`}
              onPress={() => void stop()}
            />
          )}
        </ListSection>
        {call && call.call.transcript.length > 0 ? <PhoneCallTranscript call={call.call} /> : null}
      </SheetFormScrollView>
    </Sheet>
  );
}
