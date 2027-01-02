import {
  blankAgent,
  KINAKO_VARIABLES,
  phoneCallDetail,
  phoneCallTitle,
  phoneNumberProblem,
  normalizePhoneNumber,
  providerEntries,
  quickQuestionAgent,
  VOICE_PROVIDER_KEYS_URL,
  VOICE_PROVIDER_NAMES,
  VOICE_PROVIDER_NUMBERS_URL,
  voiceAgentProblem,
  voiceAgentStatus,
  voiceChoices,
  voiceLanguageChoices,
  type PhoneCallMachine,
  type VoiceAgentDraft,
} from "@t3tools/client-runtime/phone-calls";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  MAX_VOICE_AGENT_CALL_MINUTES,
  VoiceAgentId,
  VoiceProviderId,
  type PhoneCall,
  type PhoneCallQuietHours,
  type PhoneCallSettings,
  type VoiceAgent,
  type VoiceProviderConnection,
  type VoiceProviderOptions,
} from "@t3tools/contracts/phoneCalls";
import type { SecretReference } from "@t3tools/contracts/secretReference";
import { isSecretReference } from "@t3tools/contracts/settingsSecretValue";
import {
  VOICE_AGENT_CALL_CONTEXT,
  VOICE_AGENT_LOOKUP_CONTEXT,
  voiceAgentVariables,
} from "@t3tools/shared/phoneCalls";
import { T, useGT, useLocale, useMessages } from "gt-react";
import { ChevronRightIcon } from "lucide-react";
import { useEffect, useId, useState, type ReactNode } from "react";

import { randomUUID } from "../../lib/utils";
import { phoneCallActions } from "../../state/phoneCalls";
import { PhoneCallTranscript } from "../chat/PhoneCallCard";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import {
  NumberField,
  NumberFieldDecrement,
  NumberFieldGroup,
  NumberFieldIncrement,
  NumberFieldInput,
} from "../ui/number-field";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Spinner } from "../ui/spinner";
import { Switch } from "../ui/switch";
import { Textarea } from "../ui/textarea";
import { SecretSourceInput, useSecretSources } from "./SecretSourceInput";

function Field({
  label,
  hint,
  children,
}: {
  readonly label: string;
  readonly hint?: ReactNode;
  readonly children: (id: string) => ReactNode;
}) {
  const id = useId();
  return (
    <div className="grid content-start gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children(id)}
      {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

function Problem({ children }: { readonly children: string | null }) {
  return children ? (
    <p role="alert" className="text-sm text-destructive">
      {children}
    </p>
  ) : null;
}

function Choice({
  id,
  label,
  value,
  options,
  onChange,
  disabled = false,
}: {
  readonly id?: string;
  readonly label: string;
  readonly value: string;
  readonly options: ReadonlyArray<{ readonly value: string; readonly label: string }>;
  readonly onChange: (value: string) => void;
  readonly disabled?: boolean;
}) {
  return (
    <Select
      value={value}
      disabled={disabled}
      onValueChange={(next) => {
        if (next !== null) onChange(next);
      }}
    >
      <SelectTrigger {...(id === undefined ? {} : { id })} aria-label={label}>
        <SelectValue>
          {(held: string) => options.find((option) => option.value === held)?.label ?? held}
        </SelectValue>
      </SelectTrigger>
      <SelectPopup alignItemWithTrigger={false}>
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  );
}

/** Provider key and calling number. `onDone` gets the saved provider's id. */
function ProviderForm({
  environmentId,
  id,
  saved,
  submitLabel,
  onDone,
  secondary,
}: {
  readonly environmentId: EnvironmentId;
  readonly id: VoiceProviderId;
  readonly saved: VoiceProviderConnection | undefined;
  readonly submitLabel: string;
  readonly onDone: (options: VoiceProviderOptions | null) => void;
  readonly secondary?: ReactNode;
}) {
  const gt = useGT();
  const m = useMessages();
  const sources = useSecretSources(environmentId);
  const kind = saved?.kind ?? "smallest";
  const name = VOICE_PROVIDER_NAMES[kind];
  const [key, setKey] = useState<string | SecretReference>(
    isSecretReference(saved?.apiKey) ? saved.apiKey : "",
  );
  const [number, setNumber] = useState(saved?.fromNumber ?? "");
  const [options, setOptions] = useState<VoiceProviderOptions | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const typed = typeof key === "string" ? key.trim() : key;
  const hasKey = typed !== "" || (saved?.apiKey ?? "") !== "";
  const numberProblem = phoneNumberProblem(number, m);
  const choices = [
    ...new Set([...(options?.numbers ?? []), ...(number === "" ? [] : [number])]),
  ].map((value) => ({ value, label: value }));

  /** The provider's numbers, which also shows whether it takes the key. */
  const check = async () => {
    setBusy(true);
    setProblem(null);
    const result = await phoneCallActions.providerOptions(
      { providerId: id, unsaved: { kind, ...(typed === "" ? {} : { apiKey: typed }) } },
      m,
    );
    setBusy(false);
    if (!result.ok) {
      setProblem(result.problem);
      return null;
    }
    setOptions(result.value);
    if (number === "" && result.value.numbers[0] !== undefined) setNumber(result.value.numbers[0]);
    return result.value;
  };
  const save = async () => {
    const found = options ?? (await check());
    if (found === null) return;
    const from = number || found.numbers[0] || "";
    if (from === "") return;
    setBusy(true);
    const result = await phoneCallActions.saveProvider(
      id,
      { kind, fromNumber: from, ...(typed === "" ? {} : { apiKey: typed }) },
      m,
    );
    setBusy(false);
    if (result.ok) onDone(found);
    else setProblem(result.problem);
  };
  const noNumbers = options !== null && options.numbers.length === 0;

  return (
    <form
      className="contents"
      onSubmit={(event) => {
        event.preventDefault();
        if (!busy && hasKey && numberProblem === null) void save();
      }}
    >
      <DialogPanel>
        <Field
          label={gt`${{ provider: name }} API key`}
          hint={
            <>
              {gt`It needs access to every agent, so Kinako can create yours.`}{" "}
              <a
                className="underline underline-offset-2"
                href={VOICE_PROVIDER_KEYS_URL[kind]}
                target="_blank"
                rel="noreferrer"
              >
                <T>Get a key</T>
              </a>
            </>
          }
        >
          {(fieldId) => (
            <SecretSourceInput
              id={fieldId}
              environmentId={environmentId}
              sources={sources}
              value={key}
              configured={(saved?.apiKey ?? "") !== ""}
              disabled={busy}
              autoFocus
              onChange={(event) => {
                setKey(event.target.value);
                setOptions(null);
                setProblem(null);
              }}
              onSecretChange={(secret) => {
                setKey(secret ?? "");
                setOptions(null);
              }}
            />
          )}
        </Field>
        <Field
          label={gt`Call from`}
          hint={
            noNumbers ? (
              <>
                {gt`You don't have a number in ${{ provider: name }} yet.`}{" "}
                <a
                  className="underline underline-offset-2"
                  href={VOICE_PROVIDER_NUMBERS_URL[kind]}
                  target="_blank"
                  rel="noreferrer"
                >
                  <T>Get a number</T>
                </a>
              </>
            ) : (
              (numberProblem ?? gt`A number you own in ${{ provider: name }}.`)
            )
          }
        >
          {(fieldId) =>
            options !== null && options.numbers.length > 0 ? (
              <Choice
                id={fieldId}
                label={gt`Call from`}
                value={number}
                options={choices}
                disabled={busy}
                onChange={setNumber}
              />
            ) : (
              <div className="flex gap-2">
                <Input
                  id={fieldId}
                  type="tel"
                  placeholder="+14155550199"
                  aria-invalid={numberProblem !== null}
                  value={number}
                  disabled={busy}
                  onChange={(event) => setNumber(normalizePhoneNumber(event.target.value))}
                />
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy || !hasKey}
                  onClick={() => void check()}
                >
                  <T>Find mine</T>
                </Button>
              </div>
            )
          }
        </Field>
        <Problem>{problem}</Problem>
      </DialogPanel>
      <DialogFooter variant="bare">
        {secondary}
        <Button type="submit" disabled={busy || !hasKey || numberProblem !== null || noNumbers}>
          {busy ? <Spinner /> : null}
          {submitLabel}
        </Button>
      </DialogFooter>
    </form>
  );
}

export function VoiceProviderDialog({
  environmentId,
  id,
  saved,
  inUse,
  onClose,
}: {
  readonly environmentId: EnvironmentId;
  readonly id: VoiceProviderId;
  readonly saved: VoiceProviderConnection | undefined;
  /** Voice agents still call through it. */
  readonly inUse: boolean;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const name = VOICE_PROVIDER_NAMES[saved?.kind ?? "smallest"];
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogPopup className="max-w-md">
        <DialogHeader>
          <DialogTitle>{name}</DialogTitle>
          <DialogDescription>
            {gt`Calls go through your own ${{ provider: name }} account, which bills you for them.`}
          </DialogDescription>
        </DialogHeader>
        <ProviderForm
          environmentId={environmentId}
          id={id}
          saved={saved}
          submitLabel={gt`Save`}
          onDone={onClose}
          secondary={
            saved === undefined ? null : (
              <Button
                type="button"
                variant="outline"
                disabled={inUse}
                title={inUse ? gt`Delete its voice agents first` : undefined}
                onClick={() => {
                  void phoneCallActions.removeProvider(id, m);
                  onClose();
                }}
              >
                <T>Remove provider</T>
              </Button>
            )
          }
        />
      </DialogPopup>
    </Dialog>
  );
}

export function QuietHoursFields({
  value,
  onChange,
  disabled = false,
}: {
  readonly value: PhoneCallQuietHours;
  readonly onChange: (value: PhoneCallQuietHours) => void;
  readonly disabled?: boolean;
}) {
  const gt = useGT();
  const time = (key: "start" | "end", label: string) => (
    <Input
      nativeInput
      size="sm"
      type="time"
      className="w-32"
      aria-label={label}
      disabled={disabled || !value.enabled}
      value={value[key]}
      onChange={(event) => {
        if (/^\d{2}:\d{2}$/.test(event.target.value)) {
          onChange({ ...value, [key]: event.target.value });
        }
      }}
    />
  );
  return (
    <div className="flex flex-wrap items-center gap-2">
      {time("start", gt`Quiet hours start`)}
      <span className="text-xs text-muted-foreground">
        {gt({ context: "between two times, as in: 22:00 to 08:00" })`to`}
      </span>
      {time("end", gt`Quiet hours end`)}
      <Switch
        aria-label={gt`Quiet hours`}
        checked={value.enabled}
        disabled={disabled}
        onCheckedChange={(enabled) => onChange({ ...value, enabled })}
      />
    </div>
  );
}

/** Three steps to a phone that rings: the provider, the user's number, and a test call. */
export function PhoneCallSetupDialog({
  environmentId,
  settings,
  onTest,
  onClose,
}: {
  readonly environmentId: EnvironmentId;
  readonly settings: PhoneCallSettings;
  readonly onTest: (agentId: VoiceAgentId) => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const existing = providerEntries(settings)[0];
  const [providerId] = useState(() => existing?.[0] ?? VoiceProviderId.make(randomUUID()));
  const [agentId] = useState(
    () => settings.preferences.defaultAgentId ?? VoiceAgentId.make(randomUUID()),
  );
  const [voice, setVoice] = useState<VoiceAgent["voice"]>({ id: "blake", name: "Blake" });
  const [step, setStep] = useState<"provider" | "number" | "test">("provider");
  const [phoneNumber, setPhoneNumber] = useState(settings.preferences.phoneNumber);
  const [quietHours, setQuietHours] = useState(settings.preferences.quietHours);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const numberProblem = phoneNumberProblem(phoneNumber, m);
  const status = voiceAgentStatus(settings, agentId, m);

  const finish = async () => {
    setBusy(true);
    setProblem(null);
    const saved = await phoneCallActions.savePreferences({ phoneNumber, quietHours }, m);
    const created =
      saved.ok && settings.agents[agentId] === undefined
        ? await phoneCallActions.saveAgent(agentId, quickQuestionAgent(providerId, voice, m), m)
        : saved;
    setBusy(false);
    if (created.ok) setStep("test");
    else setProblem(created.problem);
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogPopup className="max-w-md">
        <DialogHeader>
          <DialogTitle>
            {step === "provider"
              ? gt`Set up phone calls`
              : step === "number"
                ? gt`Your phone`
                : gt`Try it`}
          </DialogTitle>
          <DialogDescription>
            {step === "provider"
              ? gt`Kinako can phone you when a thread needs you. Calls go through your own Smallest AI account, which bills you for them.`
              : step === "number"
                ? gt`This is the only number Kinako can call.`
                : gt`Your first voice agent is Quick question. Call yourself to hear it.`}
          </DialogDescription>
        </DialogHeader>
        {step === "provider" ? (
          <ProviderForm
            environmentId={environmentId}
            id={providerId}
            saved={existing?.[1]}
            submitLabel={gt`Continue`}
            onDone={(options) => {
              if (options !== null) setVoice(options.defaultVoice);
              setStep("number");
            }}
          />
        ) : step === "number" ? (
          <form
            className="contents"
            onSubmit={(event) => {
              event.preventDefault();
              void finish();
            }}
          >
            <DialogPanel>
              <Field
                label={gt`Your phone number`}
                hint={numberProblem ?? gt`Include the country code.`}
              >
                {(fieldId) => (
                  <Input
                    id={fieldId}
                    type="tel"
                    autoComplete="tel"
                    autoFocus
                    placeholder="+14155550100"
                    aria-invalid={numberProblem !== null}
                    value={phoneNumber}
                    onChange={(event) => setPhoneNumber(normalizePhoneNumber(event.target.value))}
                  />
                )}
              </Field>
              <div className="grid gap-1.5">
                <Label>
                  <T>Quiet hours</T>
                </Label>
                <QuietHoursFields value={quietHours} onChange={setQuietHours} />
              </div>
              <Problem>{problem}</Problem>
            </DialogPanel>
            <DialogFooter variant="bare">
              <Button type="button" variant="outline" onClick={() => setStep("provider")}>
                <T>Back</T>
              </Button>
              <Button type="submit" disabled={busy || phoneNumber === "" || numberProblem !== null}>
                {busy ? <Spinner /> : null}
                <T>Continue</T>
              </Button>
            </DialogFooter>
          </form>
        ) : (
          <>
            <DialogPanel>
              <p className="text-sm text-muted-foreground">
                <T>
                  No thread can call you yet. Choose Phone calls in a thread's menu to allow it.
                </T>
              </p>
              {status.kind === "failed" ? <Problem>{status.detail ?? status.label}</Problem> : null}
            </DialogPanel>
            <DialogFooter variant="bare">
              <Button variant="outline" onClick={onClose}>
                <T>Done</T>
              </Button>
              <Button disabled={status.kind !== "live"} onClick={() => onTest(agentId)}>
                {status.kind === "publishing" ? <Spinner /> : null}
                {status.kind === "publishing" ? status.label : gt`Call me now`}
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogPopup>
    </Dialog>
  );
}

/** A test call from Settings, followed until it ends. */
export function TestCallDialog({
  agentId,
  onClose,
}: {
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
  const [problem, setProblem] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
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
    const result = await phoneCallActions.testCall(agentId, m);
    setStarting(false);
    if (result.ok) setCall(result.value);
    else setProblem(result.problem);
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogPopup className="max-w-md">
        <DialogHeader>
          <DialogTitle>
            {call ? phoneCallTitle(call.call, m, locale) : gt`Call yourself?`}
          </DialogTitle>
          <DialogDescription>
            {call
              ? phoneCallDetail(call.call, m, locale)
              : gt`Your phone rings in a few seconds. Your voice provider bills this call.`}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <Problem>{problem ?? call?.call.problem ?? null}</Problem>
          {call && call.call.transcript.length > 0 ? (
            <PhoneCallTranscript call={call.call} />
          ) : null}
        </DialogPanel>
        <DialogFooter variant="bare">
          <Button variant="outline" onClick={onClose}>
            {call ? gt`Close` : gt`Cancel`}
          </Button>
          {call === null ? (
            <Button disabled={starting} onClick={() => void start()}>
              {starting ? <Spinner /> : null}
              <T>Call me now</T>
            </Button>
          ) : ended ? null : (
            <Button
              variant="destructive"
              onClick={() => {
                void phoneCallActions
                  .cancelCall(call.environmentId, call.call.callId, m)
                  .then((result) => {
                    if (!result.ok) setProblem(result.problem);
                  });
              }}
            >
              <T>Cancel call</T>
            </Button>
          )}
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

export function VoiceAgentDialog({
  id,
  saved,
  settings,
  machines,
  onClose,
}: {
  readonly id: VoiceAgentId;
  readonly saved: VoiceAgent | undefined;
  readonly settings: PhoneCallSettings;
  readonly machines: ReadonlyArray<PhoneCallMachine>;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const providers = providerEntries(settings);
  const [draft, setDraft] = useState<VoiceAgentDraft>(
    () =>
      saved ??
      blankAgent(providers[0]?.[0] ?? VoiceProviderId.make("none"), { id: "blake", name: "Blake" }),
  );
  const [options, setOptions] = useState<VoiceProviderOptions | null>(null);
  const [optionsProblem, setOptionsProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const change = (next: Partial<VoiceAgentDraft>) => {
    setDraft((current) => ({ ...current, ...next }));
    setProblem(null);
  };
  const { providerId } = draft;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads the chosen provider's voices over the network
  useEffect(() => {
    let current = true;
    void phoneCallActions.providerOptions({ providerId }, m).then((result) => {
      if (!current) return;
      setOptions(result.ok ? result.value : null);
      setOptionsProblem(result.ok ? null : result.problem);
    });
    return () => {
      current = false;
    };
  }, [providerId, m]);

  const variables = voiceAgentVariables(draft);
  const languages = voiceLanguageChoices(options, draft.language);
  const voices = voiceChoices(options, draft);
  const setVariable = (name: string, next: Partial<VoiceAgent["variables"][number]>) =>
    change({
      variables: variables.map((variable) =>
        variable.name === name ? { ...variable, ...next } : variable,
      ),
    });

  const save = async () => {
    const invalid = voiceAgentProblem(draft, m);
    if (invalid !== null) return setProblem(invalid);
    setBusy(true);
    const result = await phoneCallActions.saveAgent(id, { ...draft, variables }, m);
    setBusy(false);
    if (result.ok) onClose();
    else setProblem(result.problem);
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogPopup className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{saved?.name ?? gt`New voice agent`}</DialogTitle>
          <DialogDescription>
            <T>
              It only ever calls your number. Changes made in the provider's own dashboard are
              overwritten when you save here.
            </T>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={gt`Name`}>
              {(fieldId) => (
                <Input
                  id={fieldId}
                  autoFocus
                  maxLength={50}
                  value={draft.name}
                  onChange={(event) => change({ name: event.target.value })}
                />
              )}
            </Field>
            <Field label={gt`Provider`}>
              {(fieldId) => (
                <Choice
                  id={fieldId}
                  label={gt`Provider`}
                  value={providerId}
                  options={providers.map(([value, provider]) => ({
                    value,
                    label: `${VOICE_PROVIDER_NAMES[provider.kind]} · ${provider.fromNumber}`,
                  }))}
                  onChange={(value) => change({ providerId: VoiceProviderId.make(value) })}
                />
              )}
            </Field>
          </div>
          <Field label={gt`Opening line`}>
            {(fieldId) => (
              <Input
                id={fieldId}
                maxLength={1_000}
                placeholder={gt`What you hear first when you pick up`}
                value={draft.openingLine}
                onChange={(event) => change({ openingLine: event.target.value })}
              />
            )}
          </Field>
          <Field
            label={gt`Instructions`}
            hint={gt`Type ${{ example: "{{name}}" }} to add a variable.`}
          >
            {(fieldId) => (
              <Textarea
                id={fieldId}
                rows={6}
                maxLength={20_000}
                value={draft.instructions}
                onChange={(event) => change({ instructions: event.target.value })}
              />
            )}
          </Field>
          <Collapsible>
            <CollapsibleTrigger className="group flex items-center gap-1.5 text-start text-sm text-muted-foreground hover:text-foreground">
              <ChevronRightIcon
                aria-hidden
                className="size-3.5 shrink-0 transition-transform group-data-panel-open:rotate-90"
              />
              <T>
                Kinako always adds the reason for the call, how to look things up, and when to hang
                up
              </T>
            </CollapsibleTrigger>
            <CollapsiblePanel>
              <p className="mt-2 whitespace-pre-wrap rounded-lg bg-muted/50 p-3 text-xs text-muted-foreground">
                {draft.liveLookups
                  ? `${VOICE_AGENT_CALL_CONTEXT}\n\n${VOICE_AGENT_LOOKUP_CONTEXT}`
                  : VOICE_AGENT_CALL_CONTEXT}
              </p>
            </CollapsiblePanel>
          </Collapsible>
          <fieldset className="grid gap-2">
            <legend className="text-sm font-medium">
              <T>Variables</T>
            </legend>
            <p className="text-xs text-muted-foreground">
              <T>
                The thread fills these in when it calls. Don't put secrets in them, because they go
                to the provider.
              </T>
            </p>
            {variables.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                {gt`None yet. Kinako fills in ${{
                  names: KINAKO_VARIABLES.map(({ name }) => `{{${name}}}`).join(", "),
                }} by itself.`}
              </p>
            ) : (
              variables.map((variable) => (
                <div
                  key={variable.name}
                  className="grid items-center gap-2 sm:grid-cols-[minmax(0,10rem)_minmax(0,1fr)_minmax(0,8rem)_auto]"
                >
                  <code className="truncate text-xs">{variable.name}</code>
                  <Input
                    size="sm"
                    aria-label={gt`What ${{ name: variable.name }} is`}
                    placeholder={gt`What it is`}
                    maxLength={300}
                    value={variable.description}
                    onChange={(event) =>
                      setVariable(variable.name, { description: event.target.value })
                    }
                  />
                  <Input
                    size="sm"
                    aria-label={gt`Default for ${{ name: variable.name }}`}
                    placeholder={gt`Default`}
                    maxLength={2_000}
                    value={variable.default === undefined ? "" : String(variable.default)}
                    onChange={(event) =>
                      setVariable(variable.name, { default: event.target.value })
                    }
                  />
                  <label className="flex items-center gap-1.5 text-xs">
                    <Checkbox
                      checked={variable.required}
                      onCheckedChange={(required) =>
                        setVariable(variable.name, { required: required === true })
                      }
                    />
                    <T>Required</T>
                  </label>
                </div>
              ))
            )}
          </fieldset>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={gt`Voice`} hint={optionsProblem}>
              {(fieldId) => (
                <Choice
                  id={fieldId}
                  label={gt`Voice`}
                  value={draft.voice.id}
                  options={voices}
                  onChange={(value) => {
                    const chosen = voices.find((entry) => entry.value === value);
                    if (chosen) change({ voice: chosen.voice });
                  }}
                />
              )}
            </Field>
            <Field label={gt`Language`}>
              {(fieldId) => (
                <Choice
                  id={fieldId}
                  label={gt`Language`}
                  value={draft.language}
                  options={languages}
                  onChange={(language) => change({ language })}
                />
              )}
            </Field>
            <Field label={gt`Longest call, in minutes`}>
              {(fieldId) => (
                <NumberField
                  id={fieldId}
                  min={1}
                  max={MAX_VOICE_AGENT_CALL_MINUTES}
                  value={draft.maxMinutes}
                  onValueChange={(value) => {
                    if (value !== null) change({ maxMinutes: Math.round(value) });
                  }}
                >
                  <NumberFieldGroup>
                    <NumberFieldDecrement />
                    <NumberFieldInput />
                    <NumberFieldIncrement />
                  </NumberFieldGroup>
                </NumberField>
              )}
            </Field>
            <Field label={gt`If voicemail answers`}>
              {(fieldId) => (
                <Choice
                  id={fieldId}
                  label={gt`If voicemail answers`}
                  value={draft.voicemailMessage === null ? "hang-up" : "message"}
                  options={[
                    { value: "hang-up", label: gt`Hang up` },
                    { value: "message", label: gt`Leave a message` },
                  ]}
                  onChange={(value) =>
                    change({
                      voicemailMessage:
                        value === "hang-up"
                          ? null
                          : gt`Hi, it's Kinako. A thread needs you. Open Kinako when you can.`,
                    })
                  }
                />
              )}
            </Field>
          </div>
          {draft.voicemailMessage === null ? null : (
            <Field
              label={gt`Voicemail message`}
              hint={gt`Left word for word. Variables don't work here.`}
            >
              {(fieldId) => (
                <Input
                  id={fieldId}
                  maxLength={500}
                  value={draft.voicemailMessage ?? ""}
                  onChange={(event) => change({ voicemailMessage: event.target.value })}
                />
              )}
            </Field>
          )}
          <label className="flex items-start justify-between gap-4">
            <span className="grid gap-0.5">
              <span className="text-sm font-medium">
                <T>Live lookups</T>
              </span>
              <span className="text-xs text-muted-foreground">
                <T>
                  Answers your questions from the thread during the call. Anything the thread has
                  printed can be sent to the text generation model and to the provider.
                </T>
              </span>
            </span>
            <Switch
              checked={draft.liveLookups}
              onCheckedChange={(liveLookups) => change({ liveLookups })}
            />
          </label>
          <Problem>{problem}</Problem>
        </DialogPanel>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            <T>Cancel</T>
          </Button>
          <Button disabled={busy || machines.length === 0} onClick={() => void save()}>
            {busy ? <Spinner /> : null}
            <T>Save and publish</T>
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
