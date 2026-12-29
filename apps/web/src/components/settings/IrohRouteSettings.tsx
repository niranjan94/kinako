import { useAtomValue } from "@effect/atom-react";
import { resolveDirectPairingUrl } from "@t3tools/client-runtime/environment-access";
import {
  irohRouteForm,
  irohRouteInput,
  shortIrohId,
  type IrohRouteForm,
} from "@t3tools/client-runtime/iroh-route-form";
import {
  type AtomCommandResult,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { IrohAdmission, IrohRelayMode, IrohRouteStatus } from "@t3tools/contracts/irohRoute";
import type { ServerDirectEndpoint } from "@t3tools/contracts/server";
import { buildPairingAppLink } from "@t3tools/shared/remote";
import { msg, useGT, useMessages } from "gt-react";
import { useState } from "react";

import { requestConfirmDialog } from "~/confirmDialog";
import { desktopCloudflareErrorMessage } from "~/state/desktopCloudflare";
import { irohRouteEnvironment } from "~/state/irohRoute";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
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
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { Textarea } from "../ui/textarea";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { useAddToPhone } from "./AddToPhone";
import { SecretInput } from "./SecretInput";
import { SettingsRow } from "./settingsLayout";

const RELAY_LABELS: Record<IrohRelayMode, string> = {
  public: msg("iroh's public relays"),
  custom: msg("My own relays"),
  disabled: msg("No relay, direct only"),
};
const ADMISSION_LABELS: Record<IrohAdmission, string> = {
  anyone: msg("Any device, then sign-in"),
  approved: msg("Approved devices only"),
};
const RELAY_MODES = ["public", "custom", "disabled"] as const;
const ADMISSIONS = ["anyone", "approved"] as const;

export const irohAddressOf = (endpoints: ReadonlyArray<ServerDirectEndpoint> | undefined) =>
  endpoints?.find((endpoint) => endpoint.kind === "iroh")?.httpBaseUrl ?? null;

/** The switch, status, options, and devices for reaching one environment over iroh. */
export function IrohRouteSetting({
  environmentId,
  label,
  address,
}: {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly address: string | null;
}) {
  const gt = useGT();
  const m = useMessages();
  const result = useAtomValue(irohRouteEnvironment.status({ environmentId, input: {} }));
  const canWrite = useAtomValue(irohRouteEnvironment.configure.permissionAtom(environmentId));
  const configure = useAtomCommand(irohRouteEnvironment.configure, { reportFailure: false });
  const setDevice = useAtomCommand(irohRouteEnvironment.setDevice, { reportFailure: false });
  const rotate = useAtomCommand(irohRouteEnvironment.rotate, { reportFailure: false });
  const { addToPhone, dialog } = useAddToPhone(environmentId, label);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<IrohRouteForm | null>(null);

  // Hosts from before iroh fail the subscription, so they show nothing.
  if (result._tag !== "Success") return null;
  const status = result.value;
  const enabled = status.state !== "off";

  const run = async (action: () => Promise<AtomCommandResult<IrohRouteStatus, unknown>>) => {
    setBusy(true);
    const outcome = await action();
    setBusy(false);
    if (outcome._tag !== "Failure") return true;
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title: gt`Could not change iroh`,
        description: desktopCloudflareErrorMessage(squashAtomCommandFailure(outcome)),
      }),
    );
    return false;
  };

  const save = async (form: IrohRouteForm, next: boolean) => {
    const checked = irohRouteInput(form, next);
    if ("problem" in checked) {
      toastManager.add(stackedThreadToast({ type: "error", title: m(checked.problem) }));
      return false;
    }
    return run(() => configure({ environmentId, input: checked.input }));
  };

  const turnOff = async () => {
    const confirmed = await requestConfirmDialog(
      gt`Turn off iroh for ${{ label }}?\nDevices and linked environments using it lose their connection.`,
    );
    if (confirmed === true) await save(irohRouteForm(status), false);
  };

  const changeIdentity = async () => {
    const confirmed = await requestConfirmDialog(
      gt`Give ${{ label }} a new iroh ID?\nThe current one stops working at once. Devices learn the new one the next time they connect another way.`,
    );
    if (confirmed === true) await run(() => rotate({ environmentId, input: {} }));
  };

  const remove = async (endpointId: string, name: string) => {
    const confirmed = await requestConfirmDialog(
      gt`Remove ${{ name }}?\nWhile only approved devices can connect, it is cut off over iroh at once.`,
    );
    if (confirmed === true) {
      await run(() => setDevice({ environmentId, input: { endpointId, label: null } }));
    }
  };

  const description = {
    off: gt`Reach this environment from the desktop and mobile apps, encrypted end to end, with no VPN or domain.`,
    starting: gt`Starting iroh…`,
    live: gt`Live · ID ${{ id: shortIrohId(status.endpointId ?? "") }} · ${{ relays: m(RELAY_LABELS[status.relayMode]) }}`,
    failed: status.detail ?? gt`iroh is not running.`,
  }[status.state];

  return (
    <>
      <SettingsRow
        title="iroh"
        description={description}
        control={
          <Switch
            checked={enabled}
            disabled={busy || !canWrite}
            onCheckedChange={(checked) =>
              void (checked ? save(irohRouteForm(status), true) : turnOff())
            }
            aria-label={gt`iroh for ${{ label }}`}
          />
        }
      >
        {canWrite ? (
          <div className="flex flex-wrap gap-1">
            {status.state === "live" && address !== null ? (
              <Button
                size="xs"
                variant="outline"
                onClick={() =>
                  void addToPhone((credential) =>
                    buildPairingAppLink(resolveDirectPairingUrl(address, credential)),
                  )
                }
              >
                {gt`Add to phone`}
              </Button>
            ) : null}
            <Button size="xs" variant="ghost" onClick={() => setEditing(irohRouteForm(status))}>
              {gt`Options`}
            </Button>
            {enabled ? (
              <Button
                size="xs"
                variant="ghost"
                disabled={busy}
                onClick={() => void changeIdentity()}
              >
                {gt`New ID`}
              </Button>
            ) : null}
          </div>
        ) : null}
        {canWrite ? (
          <IrohDevices
            status={status}
            busy={busy}
            onApprove={(endpointId, name) =>
              void run(() => setDevice({ environmentId, input: { endpointId, label: name } }))
            }
            onRemove={(endpointId, name) => void remove(endpointId, name)}
          />
        ) : null}
      </SettingsRow>
      {editing ? (
        <IrohOptionsDialog
          label={label}
          form={editing}
          hasRelayToken={status.hasRelayToken}
          busy={busy}
          onChange={setEditing}
          onClose={() => setEditing(null)}
          onSave={() => void save(editing, enabled).then((saved) => saved && setEditing(null))}
        />
      ) : null}
      {dialog}
    </>
  );
}

function IrohDevices({
  status,
  busy,
  onApprove,
  onRemove,
}: {
  readonly status: IrohRouteStatus;
  readonly busy: boolean;
  readonly onApprove: (endpointId: string, name: string) => void;
  readonly onRemove: (endpointId: string, name: string) => void;
}) {
  const gt = useGT();
  const [names, setNames] = useState<Readonly<Record<string, string>>>({});
  if (status.devices.length === 0 && status.refused.length === 0) return null;
  return (
    <div className="mt-2 flex flex-col gap-1">
      {status.refused.map(({ endpointId }) => {
        const id = shortIrohId(endpointId);
        const name = names[endpointId]?.trim() || id;
        return (
          <div key={endpointId} className="flex items-center gap-2">
            <p className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
              {gt`${{ id }} tried to connect`}
            </p>
            <Input
              size="sm"
              className="w-36"
              placeholder={gt`Device name`}
              aria-label={gt`Name for ${{ id }}`}
              value={names[endpointId] ?? ""}
              onChange={(event) => {
                const { value } = event.currentTarget;
                setNames((current) => ({ ...current, [endpointId]: value }));
              }}
            />
            <Button
              size="xs"
              variant="outline"
              disabled={busy}
              onClick={() => onApprove(endpointId, name)}
            >
              {gt`Approve`}
            </Button>
          </div>
        );
      })}
      {status.devices.map((device) => (
        <div key={device.endpointId} className="flex items-center gap-2">
          <p className="min-w-0 flex-1 truncate text-xs text-foreground">
            {device.label}{" "}
            <span className="text-muted-foreground">{shortIrohId(device.endpointId)}</span>
          </p>
          <Button
            size="xs"
            variant="ghost-destructive"
            disabled={busy}
            onClick={() => onRemove(device.endpointId, device.label)}
          >
            {gt`Remove`}
          </Button>
        </div>
      ))}
    </div>
  );
}

function IrohOptionsDialog({
  label,
  form,
  hasRelayToken,
  busy,
  onChange,
  onClose,
  onSave,
}: {
  readonly label: string;
  readonly form: IrohRouteForm;
  readonly hasRelayToken: boolean;
  readonly busy: boolean;
  readonly onChange: (form: IrohRouteForm) => void;
  readonly onClose: () => void;
  readonly onSave: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const relayHelp = {
    public: gt`Relays help devices find each other and carry traffic when no direct path works. They cannot read it, but see addresses, times, and amounts. The public ones are rate-limited.`,
    custom: gt`Devices get these addresses and the token when they connect or scan the code.`,
    disabled: gt`Works only where devices can reach this environment's network address, such as with a forwarded UDP port.`,
  }[form.relayMode];
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogPopup className="max-w-md">
        <DialogHeader>
          <DialogTitle>{gt`iroh options for ${{ label }}`}</DialogTitle>
          <DialogDescription>
            {gt`Saving restarts iroh, so its connections drop for a moment.`}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="flex flex-col gap-4">
            <div className="flex flex-col gap-1.5">
              <Label>{gt`Relays`}</Label>
              <Select
                value={form.relayMode}
                onValueChange={(relayMode) => {
                  if (relayMode !== null) onChange({ ...form, relayMode });
                }}
              >
                <SelectTrigger aria-label={gt`Relays`}>
                  <SelectValue>{(value: IrohRelayMode) => m(RELAY_LABELS[value])}</SelectValue>
                </SelectTrigger>
                <SelectPopup alignItemWithTrigger={false}>
                  {RELAY_MODES.map((mode) => (
                    <SelectItem key={mode} hideIndicator value={mode}>
                      {m(RELAY_LABELS[mode])}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
              <p className="text-xs text-muted-foreground">{relayHelp}</p>
            </div>
            {form.relayMode === "custom" ? (
              <>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="iroh-relay-urls">{gt`Relay URLs, one per line`}</Label>
                  <Textarea
                    id="iroh-relay-urls"
                    placeholder="https://relay.example.com"
                    value={form.relayUrls}
                    onChange={(event) =>
                      onChange({ ...form, relayUrls: event.currentTarget.value })
                    }
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label>{gt`Relay token, if it needs one`}</Label>
                  <SecretInput
                    aria-label={gt`Relay token`}
                    placeholder={hasRelayToken ? gt`Saved. Type to replace it.` : ""}
                    disabled={form.removeRelayToken}
                    value={form.relayToken}
                    onChange={(event) =>
                      onChange({ ...form, relayToken: event.currentTarget.value })
                    }
                  />
                  {hasRelayToken ? (
                    <Label>
                      <Checkbox
                        checked={form.removeRelayToken}
                        onCheckedChange={(checked) =>
                          onChange({ ...form, removeRelayToken: checked, relayToken: "" })
                        }
                      />
                      {gt`Remove the saved token`}
                    </Label>
                  ) : null}
                </div>
              </>
            ) : null}
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="iroh-udp-port">{gt`UDP port`}</Label>
              <Input
                id="iroh-udp-port"
                inputMode="numeric"
                placeholder={gt`Any free port`}
                value={form.udpPort}
                onChange={(event) => onChange({ ...form, udpPort: event.currentTarget.value })}
              />
              <p className="text-xs text-muted-foreground">
                {gt`Set one to forward it on your router, so devices connect directly more often.`}
              </p>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label>{gt`Who can connect`}</Label>
              <Select
                value={form.admission}
                onValueChange={(admission) => {
                  if (admission !== null) onChange({ ...form, admission });
                }}
              >
                <SelectTrigger aria-label={gt`Who can connect`}>
                  <SelectValue>{(value: IrohAdmission) => m(ADMISSION_LABELS[value])}</SelectValue>
                </SelectTrigger>
                <SelectPopup alignItemWithTrigger={false}>
                  {ADMISSIONS.map((admission) => (
                    <SelectItem key={admission} hideIndicator value={admission}>
                      {m(ADMISSION_LABELS[admission])}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
              <p className="text-xs text-muted-foreground">
                {gt`Devices always sign in. With approval, a new device is turned away once and then listed here for you to approve.`}
              </p>
            </div>
          </div>
        </DialogPanel>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>{gt`Cancel`}</Button>
          <Button disabled={busy} onClick={onSave}>{gt`Save`}</Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
