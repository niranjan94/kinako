import { useAtomValue } from "@effect/atom-react";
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
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { IrohRouteStatus } from "@t3tools/contracts/irohRoute";
import { msg } from "gt-i18n";
import { type StackNavigationProp, useNavigation, useRoute } from "nitro-ui-navigation";
import { useState } from "react";

import { m as mNow, useMessages } from "../../i18n/messages.ts";
import type { SettingsRoutes } from "../../routes.ts";
import { irohRouteEnvironment } from "../../state/irohRoute.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { GroupedSection } from "../../ui/Grouped.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { useTheme } from "../../ui/theme.ts";
import { confirmAlert, showAlert } from "../../ui/uikit.ts";
import { AccessPage } from "./AccessScreen.tsx";
import { ActionRow, ChoiceRow, FieldRow, ToggleRow } from "./controls.tsx";
import { MatrixListRow } from "./EnvironmentMatrix.tsx";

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
  const m = useMessages();
  const theme = useTheme();
  const navigation = useNavigation<StackNavigationProp<SettingsRoutes>>();
  const { environmentId, label } = props.environment;
  const status = useIrohStatus(environmentId);
  if (status === null) return null;
  return (
    <MatrixListRow
      leading={<Icon name="checkmark.shield" size={22} color={theme.icon} />}
      title={props.named ? m(msg`iroh · ${{ environment: label }}`) : "iroh"}
      note={{ tone: "muted", text: irohStatusLine(status, m) }}
      oneLine
      chevron
      onPress={() => navigation.push("Iroh", { environmentId })}
    />
  );
}

export function IrohScreen() {
  const { environmentId } = useRoute().params as SettingsRoutes["Iroh"];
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
  const m = useMessages();
  const canWrite = useAtomValue(irohRouteEnvironment.configure.permissionAtom(environmentId));
  const [busy, setBusy] = useState(false);
  // Null shows what the host has; an edit holds until it is saved.
  const [edited, setEdited] = useState<IrohRouteForm | null>(null);
  // Fields keep their own text, so a save replaces them to show what the host has.
  const [revision, setRevision] = useState(0);
  const [name, setName] = useState("");
  const form = edited ?? irohRouteForm(status);
  const enabled = status.state !== "off";
  const disabled = busy || !canWrite;

  const run = async (action: () => Promise<AtomCommandResult<IrohRouteStatus, unknown>>) => {
    setBusy(true);
    const result = await action();
    setBusy(false);
    if (result._tag !== "Failure") return true;
    await showAlert(
      mNow(msg("Could not change iroh")),
      errorDisplayMessage(squashAtomCommandFailure(result), mNow) ??
        mNow(msg("The environment request failed.")),
      [{ title: mNow(msg("Close")), style: "cancel" }],
    );
    return false;
  };
  const save = async (next: IrohRouteForm, on: boolean) => {
    const checked = irohRouteInput(next, on);
    if ("problem" in checked) {
      await showAlert(mNow(checked.problem), "", [{ title: mNow(msg("Close")), style: "cancel" }]);
      return;
    }
    const saved = await run(() =>
      runAtomCommand(appAtomRegistry, irohRouteEnvironment.configure, {
        environmentId,
        input: checked.input,
      }),
    );
    if (!saved) return;
    setEdited(null);
    setRevision((current) => current + 1);
  };
  const toggle = async (on: boolean) => {
    if (on) return save(form, true);
    const confirmed = await confirmAlert({
      title: m(msg("Turn off iroh?")),
      message: m(msg("Devices and linked environments using it lose their connection.")),
      confirmTitle: m(msg("Turn off")),
      destructive: true,
    });
    if (confirmed) await save(irohRouteForm(status), false);
  };
  const changeDevice = (endpointId: string, label: string | null) =>
    run(() =>
      runAtomCommand(appAtomRegistry, irohRouteEnvironment.setDevice, {
        environmentId,
        input: { endpointId, label },
      }),
    );
  const approve = async (endpointId: string) => {
    const id = shortIrohId(endpointId);
    const confirmed = await confirmAlert({
      title: m(msg("Approve this device?")),
      message: m(msg`Only approve ${{ id }} if you just tried to connect it.`),
      confirmTitle: m(msg("Approve")),
    });
    if (confirmed && (await changeDevice(endpointId, name.trim() || id))) setName("");
  };
  const remove = async (endpointId: string, label: string) => {
    const confirmed = await confirmAlert({
      title: m(msg`Remove ${{ name: label }}?`),
      message: m(msg("While only approved devices can connect, it is cut off over iroh at once.")),
      confirmTitle: m(msg("Remove")),
      destructive: true,
    });
    if (confirmed) await changeDevice(endpointId, null);
  };
  const changeIdentity = async () => {
    const confirmed = await confirmAlert({
      title: m(msg("Give this environment a new iroh ID?")),
      message: m(
        msg(
          "The current one stops working at once. Devices learn the new one the next time they connect another way.",
        ),
      ),
      confirmTitle: m(msg("New ID")),
      destructive: true,
    });
    if (confirmed) {
      await run(() =>
        runAtomCommand(appAtomRegistry, irohRouteEnvironment.rotate, { environmentId, input: {} }),
      );
    }
  };

  return (
    <>
      <GroupedSection footer={irohStatusLine(status, m)}>
        <ToggleRow
          title="iroh"
          value={enabled}
          disabled={disabled}
          onChange={(on) => void toggle(on)}
        />
      </GroupedSection>
      {status.refused.length === 0 && status.devices.length === 0 ? null : (
        <GroupedSection separated title={m(msg("Devices"))}>
          {status.refused.length === 0 ? null : (
            <FieldRow
              key={`name-${status.devices.length}`}
              label={m(msg("Device name"))}
              placeholder={m(msg("Optional"))}
              defaultValue={name}
              disabled={disabled}
              onChange={setName}
            />
          )}
          {status.refused.map(({ endpointId }) => (
            <ActionRow
              key={endpointId}
              icon="questionmark.circle"
              title={m(msg("Approve"))}
              line={m(msg`${{ id: shortIrohId(endpointId) }} tried to connect`)}
              disabled={disabled}
              onPress={() => void approve(endpointId)}
            />
          ))}
          {status.devices.map((device) => (
            <MatrixListRow
              key={device.endpointId}
              title={device.label}
              note={{ tone: "muted", text: shortIrohId(device.endpointId) }}
              action={m(msg("Remove"))}
              actionTone="danger"
              disabled={disabled}
              onPress={() => void remove(device.endpointId, device.label)}
            />
          ))}
        </GroupedSection>
      )}
      <GroupedSection
        separated
        title={m(msg("Relays"))}
        footer={m(IROH_RELAY_HELP[form.relayMode])}
      >
        {IROH_RELAY_MODES.map((relayMode) => (
          <ChoiceRow
            key={relayMode}
            title={m(IROH_RELAY_LABELS[relayMode])}
            selected={form.relayMode === relayMode}
            disabled={disabled}
            onPress={() => setEdited({ ...form, relayMode })}
          />
        ))}
        {form.relayMode === "custom" ? (
          <FieldRow
            key={`urls-${revision}`}
            placeholder="https://relay.example.com"
            verbatim
            multiline
            disabled={disabled}
            defaultValue={form.relayUrls}
            onChange={(relayUrls) => setEdited({ ...form, relayUrls })}
          />
        ) : null}
        {form.relayMode === "custom" ? (
          <FieldRow
            key={`token-${revision}-${form.removeRelayToken}`}
            label={m(msg("Relay token"))}
            secret
            stored={status.hasRelayToken && !form.removeRelayToken}
            disabled={disabled || form.removeRelayToken}
            defaultValue={form.relayToken}
            onChange={(relayToken) => setEdited({ ...form, relayToken })}
          />
        ) : null}
        {form.relayMode === "custom" && status.hasRelayToken ? (
          <ToggleRow
            title={m(msg("Remove the saved token"))}
            value={form.removeRelayToken}
            disabled={disabled}
            onChange={(removeRelayToken) =>
              setEdited({ ...form, removeRelayToken, relayToken: "" })
            }
          />
        ) : null}
      </GroupedSection>
      <GroupedSection footer={m(IROH_PORT_HELP)}>
        <FieldRow
          key={`port-${revision}`}
          label={m(msg("UDP port"))}
          placeholder={m(msg("Any free port"))}
          verbatim
          disabled={disabled}
          defaultValue={form.udpPort}
          onChange={(udpPort) => setEdited({ ...form, udpPort })}
        />
      </GroupedSection>
      <GroupedSection separated title={m(msg("Who can connect"))} footer={m(IROH_ADMISSION_HELP)}>
        {IROH_ADMISSIONS.map((admission) => (
          <ChoiceRow
            key={admission}
            title={m(IROH_ADMISSION_LABELS[admission])}
            selected={form.admission === admission}
            disabled={disabled}
            onPress={() => setEdited({ ...form, admission })}
          />
        ))}
      </GroupedSection>
      <GroupedSection
        separated
        footer={m(msg("Saving restarts iroh, so its connections drop for a moment."))}
      >
        <ActionRow
          icon="checkmark.circle"
          title={m(msg("Save"))}
          busyTitle={m(msg("Saving…"))}
          busy={busy}
          disabled={disabled || edited === null}
          onPress={() => void save(form, enabled)}
        />
        {enabled ? (
          <ActionRow
            icon="arrow.clockwise"
            title={m(msg("New ID"))}
            destructive
            disabled={disabled}
            onPress={() => void changeIdentity()}
          />
        ) : null}
      </GroupedSection>
    </>
  );
}
