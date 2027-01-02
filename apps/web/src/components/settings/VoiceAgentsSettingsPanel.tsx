import {
  agentChoiceProblem,
  agentEntries,
  callableAgent,
  isAgentInUse,
  normalizePhoneNumber,
  PHONE_CALL_TRIGGERS,
  phoneCallMachineProblems,
  phoneNumberProblem,
  providerEntries,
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
  type PhoneCallSettings,
  type PhoneCallTrigger,
  type PhoneCallTriggerRule,
} from "@t3tools/contracts/phoneCalls";
import { resolvePhoneCallRule } from "@t3tools/shared/phoneCalls";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT, useMessages, Var } from "gt-react";
import { MoreVertical, PlusIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { randomUUID } from "../../lib/utils";
import { phoneCallActions, usePhoneCallSettings } from "../../state/phoneCalls";
import { useEnvironmentScope } from "../../state/session";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { DraftInput } from "../ui/draft-input";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { toastManager } from "../ui/toast";
import { FieldProblem } from "./SettingsItemRow";
import { useSettingsScope } from "./SettingsScopeContext";
import { SettingsPageContainer, SettingsRow, SettingsSection } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";
import {
  PhoneCallSetupDialog,
  QuietHoursFields,
  TestCallDialog,
  VoiceAgentDialog,
  VoiceProviderDialog,
} from "./VoiceAgentDialogs";

const NO_MACHINES: ReadonlySet<EnvironmentId> = new Set();
const ALL_PROJECTS = "";

type Open =
  | { readonly kind: "setup" }
  | { readonly kind: "agent"; readonly id: VoiceAgentId }
  | { readonly kind: "delete"; readonly id: VoiceAgentId }
  | { readonly kind: "test"; readonly id: VoiceAgentId }
  | { readonly kind: "provider"; readonly id: VoiceProviderId };

export function VoiceAgentsSettingsPanel() {
  const gt = useGT();
  const { machines } = usePhoneCallSettings();
  const first = machines[0];
  return (
    <SettingsPageContainer>
      {first === undefined ? (
        <p className="px-4 text-sm text-muted-foreground">
          {gt`Connect a machine that supports phone calls first.`}
        </p>
      ) : (
        <VoiceAgentsSections environmentId={first.environmentId} />
      )}
    </SettingsPageContainer>
  );
}

function VoiceAgentsSections({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();
  const setting = useSearchableSetting();
  const { machines, shared } = usePhoneCallSettings();
  const readOnly = !useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const [open, setOpen] = useState<Open | null>(null);
  const [unreachable, setUnreachable] = useState(NO_MACHINES);
  const machineKey = machines.map((machine) => machine.environmentId).join();
  const close = () => setOpen(null);
  const report = (
    title: string,
    run: Promise<{ readonly ok: boolean; readonly problem?: string }>,
  ) =>
    void run.then((result) => {
      if (!result.ok) {
        toastManager.add({ type: "error", title, description: result.problem });
      }
    });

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

  const agents = agentEntries(shared);
  const providers = providerEntries(shared);
  const { preferences } = shared;
  const ready = providers.length > 0 && preferences.phoneNumber !== "";
  const problems = phoneCallMachineProblems({ machines, shared, unreachable }, m);
  const testable = (id: VoiceAgentId) =>
    machines.some(({ settings }) => callableAgent(settings.phoneCalls, id));

  return (
    <>
      <SettingsSection
        {...setting("voice-agents")}
        description={gt`Agents that phone you when a thread needs you. They only ever call your number, and every machine uses the same ones.`}
        headerAction={
          readOnly || !ready ? null : (
            <Button
              size="xs"
              variant="outline"
              onClick={() => setOpen({ kind: "agent", id: VoiceAgentId.make(randomUUID()) })}
            >
              <PlusIcon className="size-3" aria-hidden />
              <T>New agent</T>
            </Button>
          )
        }
      >
        {ready ? null : (
          <SettingsRow
            title={gt`Phone calls are not set up`}
            description={gt`It takes a voice provider account, the number it calls from, and your own number.`}
            control={
              <Button size="sm" disabled={readOnly} onClick={() => setOpen({ kind: "setup" })}>
                <T>Set up</T>
              </Button>
            }
          />
        )}
        {ready && agents.length === 0 ? (
          <SettingsRow
            title={gt`No voice agents yet`}
            description={gt`Create one and it can call you right away.`}
          />
        ) : null}
        {agents.map(([id, agent]) => {
          const status = voiceAgentStatus(shared, id, m);
          return (
            <SettingsRow
              key={id}
              title={
                <span className="flex flex-wrap items-center gap-1.5">
                  {agent.name}
                  {preferences.defaultAgentId === id ? (
                    <Badge variant="secondary" size="sm">
                      {gt({ context: "the voice agent used by default" })`Default`}
                    </Badge>
                  ) : null}
                </span>
              }
              description={voiceAgentSummary(agent, m)}
              status={status.detail}
              control={
                <div className="flex items-center gap-2">
                  <Badge
                    size="sm"
                    variant={
                      status.kind === "live"
                        ? "success"
                        : status.kind === "failed"
                          ? "error"
                          : "secondary"
                    }
                  >
                    {status.label}
                  </Badge>
                  {status.kind === "failed" || status.kind === "unpublished" ? (
                    <Button
                      size="xs"
                      variant="outline"
                      disabled={readOnly}
                      onClick={() =>
                        report(
                          gt`Could not publish ${{ name: agent.name }}`,
                          phoneCallActions.publish(id, m),
                        )
                      }
                    >
                      <T>Publish</T>
                    </Button>
                  ) : null}
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={!testable(id) || agentChoiceProblem(agent) !== null}
                    title={agentChoiceProblem(agent, m) ?? undefined}
                    onClick={() => setOpen({ kind: "test", id })}
                  >
                    <T>Call me now</T>
                  </Button>
                  {readOnly ? null : (
                    <Menu>
                      <MenuTrigger
                        render={
                          <Button
                            size="icon-sm"
                            variant="ghost-muted"
                            aria-label={gt`More actions for ${{ name: agent.name }}`}
                          />
                        }
                      >
                        <MoreVertical />
                      </MenuTrigger>
                      <MenuPopup align="end">
                        <MenuItem onClick={() => setOpen({ kind: "agent", id })}>
                          <T>Edit</T>
                        </MenuItem>
                        <MenuItem
                          disabled={
                            preferences.defaultAgentId === id || agentChoiceProblem(agent) !== null
                          }
                          onClick={() =>
                            report(
                              gt`Could not change the default`,
                              phoneCallActions.savePreferences({ defaultAgentId: id }, m),
                            )
                          }
                        >
                          <T>Use by default</T>
                        </MenuItem>
                        <MenuItem
                          variant="destructive"
                          onClick={() => setOpen({ kind: "delete", id })}
                        >
                          <T>Delete</T>
                        </MenuItem>
                      </MenuPopup>
                    </Menu>
                  )}
                </div>
              }
            />
          );
        })}
      </SettingsSection>
      {ready ? (
        <>
          <SettingsSection {...setting("voice-agents-calling")}>
            <PhoneNumberRow
              number={preferences.phoneNumber}
              readOnly={readOnly}
              onSave={(phoneNumber) =>
                report(
                  gt`Could not save your number`,
                  phoneCallActions.savePreferences({ phoneNumber }, m),
                )
              }
            />
            <SettingsRow
              title={gt`Quiet hours`}
              description={gt`Calls wait until these end. Your time, on every machine.`}
              control={
                <QuietHoursFields
                  value={preferences.quietHours}
                  disabled={readOnly}
                  onChange={(quietHours) =>
                    report(
                      gt`Could not save quiet hours`,
                      phoneCallActions.savePreferences({ quietHours }, m),
                    )
                  }
                />
              }
            />
          </SettingsSection>
          <WhenToCallSection shared={shared} readOnly={readOnly} />
          <SettingsSection
            {...setting("voice-agents-providers")}
            headerAction={
              readOnly ? null : (
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() =>
                    setOpen({ kind: "provider", id: VoiceProviderId.make(randomUUID()) })
                  }
                >
                  <PlusIcon className="size-3" aria-hidden />
                  <T>Add provider</T>
                </Button>
              )
            }
          >
            {providers.map(([id, provider]) => (
              <SettingsRow
                key={id}
                title={VOICE_PROVIDER_NAMES[provider.kind]}
                description={gt`Calls from ${{ number: provider.fromNumber }}`}
                control={
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={readOnly}
                    onClick={() => setOpen({ kind: "provider", id })}
                  >
                    <T>Edit</T>
                  </Button>
                }
              />
            ))}
            {problems.map((problem) => (
              <SettingsRow
                key={`${problem.environmentId}:${problem.kind}:${problem.providerId ?? ""}`}
                title={problem.title}
                description={problem.detail}
                control={
                  problem.kind === "needs-key" ? (
                    <Button
                      size="xs"
                      variant="outline"
                      disabled={readOnly}
                      onClick={() =>
                        problem.providerId && setOpen({ kind: "provider", id: problem.providerId })
                      }
                    >
                      <T>Enter key</T>
                    </Button>
                  ) : (
                    <Button
                      size="xs"
                      variant="outline"
                      onClick={() => void navigate({ to: "/settings/connections" })}
                    >
                      <T>Set up</T>
                    </Button>
                  )
                }
              />
            ))}
          </SettingsSection>
        </>
      ) : null}
      {open?.kind === "setup" ? (
        <PhoneCallSetupDialog
          environmentId={environmentId}
          settings={shared}
          onTest={(id) => setOpen({ kind: "test", id })}
          onClose={close}
        />
      ) : null}
      {open?.kind === "agent" ? (
        <VoiceAgentDialog
          id={open.id}
          saved={shared.agents[open.id]}
          settings={shared}
          machines={machines}
          onClose={close}
        />
      ) : null}
      {open?.kind === "provider" ? (
        <VoiceProviderDialog
          environmentId={environmentId}
          id={open.id}
          saved={shared.providers[open.id]}
          inUse={agents.some(([, agent]) => agent.providerId === open.id)}
          onClose={close}
        />
      ) : null}
      {open?.kind === "test" ? <TestCallDialog agentId={open.id} onClose={close} /> : null}
      {open?.kind === "delete" ? (
        <DeleteAgentDialog
          id={open.id}
          shared={shared}
          onClose={close}
          onDelete={(replacementId) => {
            report(
              gt`Could not delete the voice agent`,
              phoneCallActions.removeAgent(open.id, replacementId, m),
            );
            close();
          }}
        />
      ) : null}
    </>
  );
}

function PhoneNumberRow({
  number,
  readOnly,
  onSave,
}: {
  readonly number: string;
  readonly readOnly: boolean;
  readonly onSave: (number: string) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const [rejected, setRejected] = useState<string | null>(null);
  const problem = rejected === null ? null : phoneNumberProblem(rejected, m);
  return (
    <SettingsRow
      title={gt`Your phone number`}
      description={gt`The only number that can be called`}
      control={
        <div className="grid w-full gap-1 sm:w-52">
          <DraftInput
            size="sm"
            type="tel"
            autoComplete="tel"
            aria-label={gt`Your phone number`}
            aria-invalid={problem !== null}
            disabled={readOnly}
            value={rejected ?? number}
            onCommit={(text) => {
              const value = normalizePhoneNumber(text);
              if (phoneNumberProblem(value) !== null) return setRejected(value);
              setRejected(null);
              if (value !== number) onSave(value);
            }}
          />
          <FieldProblem>{problem}</FieldProblem>
        </div>
      }
    />
  );
}

/** When calls are placed, for every project or one of them. */
function WhenToCallSection({
  shared,
  readOnly,
}: {
  readonly shared: PhoneCallSettings;
  readonly readOnly: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const setting = useSearchableSetting();
  const { groups } = useSettingsScope();
  const { machines } = usePhoneCallSettings();
  const [projectKey, setProjectKey] = useState(ALL_PROJECTS);
  const [choosingAgents, setChoosingAgents] = useState(false);
  const group = groups.find((candidate) => candidate.projectKey === projectKey);
  const members = (group?.memberProjects ?? []).map((project) => ({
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

  const save = (trigger: PhoneCallTrigger, change: Partial<PhoneCallTriggerRule>) => {
    const { triggers } = shared.preferences;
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
      if (!result.ok) {
        toastManager.add({
          type: "error",
          title: gt`Could not save when to call`,
          description: result.problem,
        });
      }
    });
  };
  const agents = agentEntries(shared);

  return (
    <SettingsSection
      {...setting("voice-agents-triggers")}
      description={gt`Only in threads where you allow phone calls. A thread can change these in its own menu.`}
      headerAction={
        <div className="flex items-center gap-2">
          {groups.length > 0 ? (
            <Select
              value={projectKey}
              onValueChange={(value) => setProjectKey(value ?? ALL_PROJECTS)}
            >
              <SelectTrigger size="xs" aria-label={gt`Which projects this applies to`}>
                <SelectValue>{() => group?.displayName ?? gt`All projects`}</SelectValue>
              </SelectTrigger>
              <SelectPopup align="end" alignItemWithTrigger={false}>
                <SelectItem value={ALL_PROJECTS}>{gt`All projects`}</SelectItem>
                {groups.map((candidate) => (
                  <SelectItem key={candidate.projectKey} value={candidate.projectKey}>
                    {candidate.displayName}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          ) : null}
          {group !== undefined && overrides !== undefined && !readOnly ? (
            <Button
              size="xs"
              variant="outline"
              onClick={() => void phoneCallActions.saveProjectOverrides(members, null, m)}
            >
              <T>Use the shared settings</T>
            </Button>
          ) : null}
          <Button
            size="xs"
            variant="outline"
            aria-pressed={choosingAgents}
            onClick={() => setChoosingAgents((value) => !value)}
          >
            {choosingAgents ? gt`Hide agents` : gt`Choose agents`}
          </Button>
        </div>
      }
    >
      {PHONE_CALL_TRIGGERS.map(({ trigger, label, description, minutes }) => {
        const name = m(label);
        const rule = resolvePhoneCallRule({
          trigger,
          thread: undefined,
          project: overrides,
          settings: shared,
        });
        const own =
          group === undefined
            ? shared.preferences.triggers[trigger].agentId
            : (overrides?.triggers?.[trigger]?.agentId ?? null);
        return (
          <SettingsRow
            key={trigger}
            title={name}
            description={description === undefined ? undefined : m(description)}
            control={
              <div className="flex items-center justify-end gap-2">
                {choosingAgents ? (
                  <Select
                    value={own ?? ALL_PROJECTS}
                    disabled={readOnly}
                    onValueChange={(value) =>
                      save(trigger, {
                        agentId:
                          value === ALL_PROJECTS || value === null
                            ? null
                            : VoiceAgentId.make(value),
                      })
                    }
                  >
                    <SelectTrigger
                      size="xs"
                      className="w-36"
                      aria-label={gt`Voice agent for: ${{ name }}`}
                    >
                      <SelectValue>
                        {() => (own === null ? gt`Default agent` : shared.agents[own]?.name)}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectPopup align="end" alignItemWithTrigger={false}>
                      <SelectItem value={ALL_PROJECTS}>{gt`Default agent`}</SelectItem>
                      {agents.map(([id, agent]) => {
                        const problem = trigger === "agent" ? null : agentChoiceProblem(agent, m);
                        return (
                          <SelectItem key={id} value={id} disabled={problem !== null}>
                            {problem === null ? agent.name : `${agent.name} · ${problem}`}
                          </SelectItem>
                        );
                      })}
                    </SelectPopup>
                  </Select>
                ) : null}
                {minutes ? (
                  <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    <DraftInput
                      size="sm"
                      type="number"
                      min={0}
                      max={1_440}
                      className="w-16"
                      aria-label={gt`Minutes for: ${{ name }}`}
                      disabled={readOnly || !rule.enabled}
                      value={String(rule.minutes)}
                      onCommit={(text) => {
                        const value = Math.round(Number(text));
                        if (Number.isFinite(value) && value >= 0 && value <= 1_440) {
                          save(trigger, { minutes: value });
                        }
                      }}
                    />
                    <T>min</T>
                  </span>
                ) : null}
                <Switch
                  aria-label={name}
                  checked={rule.enabled}
                  disabled={readOnly}
                  onCheckedChange={(enabled) => save(trigger, { enabled })}
                />
              </div>
            }
          />
        );
      })}
    </SettingsSection>
  );
}

function DeleteAgentDialog({
  id,
  shared,
  onDelete,
  onClose,
}: {
  readonly id: VoiceAgentId;
  readonly shared: PhoneCallSettings;
  readonly onDelete: (replacementId: VoiceAgentId | null) => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const others = agentEntries(shared).filter(
    ([other, agent]) => other !== id && agentChoiceProblem(agent) === null,
  );
  const needsReplacement = isAgentInUse(shared, id) && others.length > 0;
  const [replacement, setReplacement] = useState<VoiceAgentId | null>(others[0]?.[0] ?? null);
  return (
    <AlertDialog open onOpenChange={(open) => !open && onClose()}>
      <AlertDialogPopup>
        <AlertDialogHeader>
          <AlertDialogTitle>
            <T>
              Delete <Var>{shared.agents[id]?.name ?? ""}</Var>?
            </T>
          </AlertDialogTitle>
          <AlertDialogDescription>
            {needsReplacement
              ? gt`It is also removed from your voice provider. Choose which voice agent takes over its calls.`
              : isAgentInUse(shared, id)
                ? gt`It is also removed from your voice provider. Threads can't call you until you create another one.`
                : gt`It is also removed from your voice provider.`}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {needsReplacement ? (
          <div className="px-6 pb-4">
            <Select
              value={replacement}
              onValueChange={(value) => {
                if (value !== null) setReplacement(value);
              }}
            >
              <SelectTrigger aria-label={gt`Voice agent that takes over`}>
                <SelectValue>
                  {() => (replacement ? shared.agents[replacement]?.name : "")}
                </SelectValue>
              </SelectTrigger>
              <SelectPopup alignItemWithTrigger={false}>
                {others.map(([other, agent]) => (
                  <SelectItem key={other} value={other}>
                    {agent.name}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          </div>
        ) : null}
        <AlertDialogFooter>
          <AlertDialogClose render={<Button variant="outline" />}>
            <T>Cancel</T>
          </AlertDialogClose>
          <Button
            variant="destructive"
            onClick={() => onDelete(needsReplacement ? replacement : null)}
          >
            <T>Delete</T>
          </Button>
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  );
}
