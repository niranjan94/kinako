import { useAtomValue } from "@effect/atom-react";
import { type StaticScreenProps, useNavigation } from "@react-navigation/native";
import type { AccessEnvironment } from "@t3tools/client-runtime/access-matrix";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  IROH_ADMISSION_HELP,
  IROH_ADMISSION_LABELS,
  IROH_ADMISSIONS,
  IROH_PORT_HELP,
  IROH_RELAY_HELP,
  IROH_RELAY_LABELS,
  IROH_RELAY_MODES,
  irohRouteForm,
  type IrohRouteForm,
  irohRouteInput,
  irohStatusLine,
  shortIrohId,
} from "@t3tools/client-runtime/iroh-route-form";
import {
  type AtomCommandResult,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { IrohRouteStatus } from "@t3tools/contracts/irohRoute";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";

import * as Dialog from "../../../components/ui/Dialog";
import { ListActionRow } from "../../../components/ui/ListActionRow";
import { ListChoiceRow } from "../../../components/ui/ListChoiceRow";
import { ListInputRow } from "../../../components/ui/ListInputRow";
import { ListRow } from "../../../components/ui/ListRow";
import { ListToggleRow } from "../../../components/ui/ListToggleRow";
import { irohRouteEnvironment } from "../../../state/irohRoute";
import { useAtomCommand } from "../../../state/use-atom-command";
import { SettingsSection } from "../components/SettingsSection";
import { pushSettingsPage } from "../settings-navigation";
import { AccessPage } from "./SettingsAccessRouteScreen";

function useIrohStatus(environmentId: EnvironmentId): IrohRouteStatus | null {
  const result = useAtomValue(irohRouteEnvironment.status({ environmentId, input: {} }));
  // Hosts from before iroh fail the subscription, so they show nothing.
  return result._tag === "Success" ? result.value : null;
}

/** Opens iroh's page for one environment. */
export function IrohRow(props: {
  readonly environment: AccessEnvironment;
  /** Names the environment, when several are listed. */
  readonly named: boolean;
}) {
  const gt = useGT();
  const messages = useMessages();
  const navigation = useNavigation();
  const { environmentId, label } = props.environment;
  const status = useIrohStatus(environmentId);
  if (status === null) return null;
  return (
    <ListRow
      icon={{ ios: "lock.shield", android: "lock" }}
      label={props.named ? gt`iroh · ${{ environment: label }}` : "iroh"}
      description={irohStatusLine(status, messages)}
      oneLine
      onPress={() => pushSettingsPage(navigation, "SettingsIroh", { environmentId })}
    />
  );
}

export function SettingsIrohRouteScreen({
  route,
}: StaticScreenProps<{ readonly environmentId: EnvironmentId }>) {
  const { environmentId } = route.params;
  const status = useIrohStatus(environmentId);
  return (
    <AccessPage title="iroh">
      {status === null ? null : <IrohSettings environmentId={environmentId} status={status} />}
    </AccessPage>
  );
}

function IrohSettings(props: {
  readonly environmentId: EnvironmentId;
  readonly status: IrohRouteStatus;
}) {
  const { environmentId, status } = props;
  const gt = useGT();
  const messages = useMessages();
  const canWrite = useAtomValue(irohRouteEnvironment.configure.permissionAtom(environmentId));
  const configure = useAtomCommand(irohRouteEnvironment.configure, { reportFailure: false });
  const setDevice = useAtomCommand(irohRouteEnvironment.setDevice, { reportFailure: false });
  const rotate = useAtomCommand(irohRouteEnvironment.rotate, { reportFailure: false });
  const [busy, setBusy] = useState(false);
  // Null shows what the host has; an edit holds until it is saved.
  const [edited, setEdited] = useState<IrohRouteForm | null>(null);
  const form = edited ?? irohRouteForm(status);
  const enabled = status.state !== "off";
  const disabled = busy || !canWrite;

  const run = async (action: () => Promise<AtomCommandResult<IrohRouteStatus, unknown>>) => {
    setBusy(true);
    const result = await action();
    setBusy(false);
    if (result._tag !== "Failure") return true;
    Dialog.alert(
      gt`Could not change iroh`,
      errorDisplayMessage(squashAtomCommandFailure(result), messages) ??
        gt`The environment request failed.`,
    );
    return false;
  };
  const save = async (next: IrohRouteForm, on: boolean) => {
    const checked = irohRouteInput(next, on);
    if ("problem" in checked) return Dialog.alert(messages(checked.problem));
    if (await run(() => configure({ environmentId, input: checked.input }))) setEdited(null);
  };
  const toggle = (on: boolean) => {
    if (on) return void save(form, true);
    void Dialog.confirm({
      title: gt`Turn off iroh?`,
      message: gt`Devices and linked environments using it lose their connection.`,
      confirmText: gt`Turn off`,
      destructive: true,
      onConfirm: () => void save(irohRouteForm(status), false),
    });
  };
  const approve = (endpointId: string) =>
    void Dialog.prompt({
      title: gt`Approve this device?`,
      message: gt`Only approve ${{ id: shortIrohId(endpointId) }} if you just tried to connect it.`,
      placeholder: gt`Device name`,
      initialValue: "",
      confirmText: gt`Approve`,
      onConfirm: (name) =>
        void run(() =>
          setDevice({
            environmentId,
            input: { endpointId, label: name.trim() || shortIrohId(endpointId) },
          }),
        ),
    });
  const remove = (endpointId: string, name: string) =>
    void Dialog.confirm({
      title: gt`Remove ${{ name }}?`,
      message: gt`While only approved devices can connect, it is cut off over iroh at once.`,
      confirmText: gt`Remove`,
      destructive: true,
      onConfirm: () =>
        void run(() => setDevice({ environmentId, input: { endpointId, label: null } })),
    });
  const changeIdentity = () =>
    void Dialog.confirm({
      title: gt`Give this environment a new iroh ID?`,
      message: gt`The current one stops working at once. Devices learn the new one the next time they connect another way.`,
      confirmText: gt`New ID`,
      destructive: true,
      onConfirm: () => void run(() => rotate({ environmentId, input: {} })),
    });

  return (
    <>
      <SettingsSection footer={irohStatusLine(status, messages)}>
        <ListToggleRow label="iroh" value={enabled} disabled={disabled} onValueChange={toggle} />
      </SettingsSection>
      {status.refused.length === 0 && status.devices.length === 0 ? null : (
        <SettingsSection separated title={gt`Devices`}>
          {status.refused.map(({ endpointId }) => (
            <ListActionRow
              key={endpointId}
              icon="questionmark.circle.fill"
              label={gt`Approve`}
              description={gt`${{ id: shortIrohId(endpointId) }} tried to connect`}
              disabled={disabled}
              onPress={() => approve(endpointId)}
            />
          ))}
          {status.devices.map((device) => (
            <ListRow
              key={device.endpointId}
              icon="checkmark.shield"
              label={device.label}
              description={shortIrohId(device.endpointId)}
              disabled={disabled}
              onPress={() => remove(device.endpointId, device.label)}
            />
          ))}
        </SettingsSection>
      )}
      <SettingsSection
        separated
        title={gt`Relays`}
        footer={messages(IROH_RELAY_HELP[form.relayMode])}
      >
        {IROH_RELAY_MODES.map((relayMode) => (
          <ListChoiceRow
            key={relayMode}
            label={messages(IROH_RELAY_LABELS[relayMode])}
            selected={form.relayMode === relayMode}
            disabled={disabled}
            onPress={() => setEdited({ ...form, relayMode })}
          />
        ))}
        {form.relayMode === "custom" ? (
          <ListInputRow
            accessibilityLabel={gt`Relay URLs, one per line`}
            placeholder="https://relay.example.com"
            keyboard="url"
            multiline
            disabled={disabled}
            value={form.relayUrls}
            onChangeText={(relayUrls) => setEdited({ ...form, relayUrls })}
          />
        ) : null}
        {form.relayMode === "custom" ? (
          <ListInputRow
            label={gt`Relay token`}
            secret
            stored={status.hasRelayToken && !form.removeRelayToken}
            saving={busy}
            disabled={disabled || form.removeRelayToken}
            value={form.relayToken}
            onChangeText={(relayToken) => setEdited({ ...form, relayToken })}
          />
        ) : null}
        {form.relayMode === "custom" && status.hasRelayToken ? (
          <ListToggleRow
            label={gt`Remove the saved token`}
            value={form.removeRelayToken}
            disabled={disabled}
            onValueChange={(removeRelayToken) =>
              setEdited({ ...form, removeRelayToken, relayToken: "" })
            }
          />
        ) : null}
      </SettingsSection>
      <SettingsSection footer={messages(IROH_PORT_HELP)}>
        <ListInputRow
          label={gt`UDP port`}
          placeholder={gt`Any free port`}
          keyboard="verbatim"
          disabled={disabled}
          value={form.udpPort}
          onChangeText={(udpPort) => setEdited({ ...form, udpPort })}
        />
      </SettingsSection>
      <SettingsSection separated title={gt`Who can connect`} footer={messages(IROH_ADMISSION_HELP)}>
        {IROH_ADMISSIONS.map((admission) => (
          <ListChoiceRow
            key={admission}
            label={messages(IROH_ADMISSION_LABELS[admission])}
            selected={form.admission === admission}
            disabled={disabled}
            onPress={() => setEdited({ ...form, admission })}
          />
        ))}
      </SettingsSection>
      <SettingsSection
        separated
        footer={gt`Saving restarts iroh, so its connections drop for a moment.`}
      >
        <ListActionRow
          icon="checkmark"
          label={gt`Save`}
          loading={busy}
          disabled={disabled || edited === null}
          onPress={() => void save(form, enabled)}
        />
        {enabled ? (
          <ListActionRow
            icon="arrow.clockwise"
            label={gt`New ID`}
            tone="danger"
            disabled={disabled}
            onPress={changeIdentity}
          />
        ) : null}
      </SettingsSection>
    </>
  );
}
