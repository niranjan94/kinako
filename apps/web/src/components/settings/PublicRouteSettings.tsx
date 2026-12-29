import { resolveDirectPairingUrl } from "@t3tools/client-runtime/environment-access";
import { useAtomValue } from "@effect/atom-react";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { AuthStandardClientScopes, AuthTerminalOperateScope } from "@t3tools/contracts/auth";
import { type DesktopCloudflareTunnel, type DesktopCloudflareZone } from "@t3tools/contracts/ipc";
import { type EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { type PublicRouteAccess, type PublicRouteStatus } from "@t3tools/contracts/publicRoute";
import {
  CLOUDFLARE_TOKEN_PERMISSIONS,
  CLOUDFLARE_TOKEN_TEMPLATE_URL,
} from "@t3tools/shared/cloudflarePublicRoute";
import * as Redacted from "effect/Redacted";
import { mSource, msg, T, useGT, useMessages } from "gt-react";
import { useEffect, useState } from "react";

import { requestConfirmDialog } from "~/confirmDialog";
import type { MessageResolver } from "~/i18n/messages";
import { authEnvironment } from "~/state/auth";
import {
  desktopCloudflareBridge,
  desktopCloudflareErrorMessage,
  desktopCloudflareStateAtom,
  refreshDesktopCloudflareState,
} from "~/state/desktopCloudflare";
import { publicRouteEnvironment } from "~/state/publicRoute";
import { useEnvironmentSessionScopes } from "~/state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { QRCodeSvg } from "../ui/qr-code";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { SecretInput } from "./SecretInput";
import { SettingsRow, SettingsSection } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";

const STATE_LABELS: Record<PublicRouteStatus["state"], string> = {
  off: msg("Off"),
  connecting: msg("Connecting to Cloudflare…"),
  live: msg("Live"),
  rejected: msg("Cloudflare rejected the tunnel, so the host stopped it."),
  "cloudflared-missing": msg("Installing cloudflared on the host…"),
  failed: msg("The tunnel connector failed to start."),
};

// A just-created DNS record can take a while to answer, so a failed check is retried.
const VERIFY_RETRY_MS = 15_000;

// A phone needs the standard permissions, but not a shell on the host.
const PHONE_SCOPES = AuthStandardClientScopes.filter((scope) => scope !== AuthTerminalOperateScope);

const reportError = (title: string, error: unknown) =>
  toastManager.add(
    stackedThreadToast({ type: "error", title, description: desktopCloudflareErrorMessage(error) }),
  );

export function usePublicRouteStatus(environmentId: EnvironmentId): PublicRouteStatus | null {
  const result = useAtomValue(publicRouteEnvironment.status({ environmentId, input: {} }));
  return result._tag === "Success" ? result.value : null;
}

/** Whether the hostname answers as this environment, checked from the desktop once the host says it is live. */
function useRouteVerified(environmentId: EnvironmentId, status: PublicRouteStatus | null) {
  const hostname = status?.state === "live" ? status.hostname : null;
  const access = status?.access ?? "full";
  const [verified, setVerified] = useState<{ hostname: string; ok: boolean } | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- asks the desktop to fetch the public hostname once it goes live
  useEffect(() => {
    const bridge = desktopCloudflareBridge();
    if (!bridge || hostname === null) return;
    let cancelled = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const check = () =>
      void bridge.verify({ hostname, environmentId, access }).then((ok) => {
        if (cancelled) return;
        setVerified({ hostname, ok });
        if (!ok) retry = setTimeout(check, VERIFY_RETRY_MS);
      });
    check();
    return () => {
      cancelled = true;
      clearTimeout(retry);
    };
  }, [environmentId, hostname, access]);
  return verified !== null && verified.hostname === hostname ? verified.ok : null;
}

function describeStatus(
  status: PublicRouteStatus,
  verified: boolean | null,
  resolve: MessageResolver = mSource,
): string {
  if (status.state !== "live" || status.hostname === null) {
    return status.detail && status.state === "failed"
      ? `${resolve(STATE_LABELS.failed)} ${status.detail}`
      : resolve(STATE_LABELS[status.state]);
  }
  if (verified === false)
    return resolve(
      msg`${{ url: `https://${status.hostname}` }} is not answering as this environment yet.`,
    );
  const url = `https://${status.hostname}`;
  return status.access === "webhooks" ? resolve(msg`${{ url }} · webhooks only`) : url;
}

function AddToPhoneDialog({
  label,
  pairing,
  onOpenChange,
}: {
  readonly label: string;
  readonly pairing: { readonly url: string | null; readonly error: string | null };
  readonly onOpenChange: (open: boolean) => void;
}) {
  const gt = useGT();
  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogPopup className="max-w-sm">
        <DialogHeader>
          <DialogTitle>{gt`Add ${{ label }} to a phone`}</DialogTitle>
          <DialogDescription>
            {gt`Scan with the mobile app. The code works once, for five minutes, and does not grant terminal control.`}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="flex flex-col items-center gap-3">
            {pairing.url ? (
              <QRCodeSvg value={pairing.url} size={196} level="M" title={gt`Pairing QR code`} />
            ) : pairing.error ? (
              <p className="text-xs text-destructive">{pairing.error}</p>
            ) : (
              <p className="text-xs text-muted-foreground">{gt`Creating a pairing code…`}</p>
            )}
          </div>
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}

/** The switch, status, and actions for one environment's public route. */
export function PublicRouteSetting({
  environmentId,
  label,
}: {
  readonly environmentId: EnvironmentId;
  readonly label: string;
}) {
  const gt = useGT();
  const m = useMessages();
  const bridge = desktopCloudflareBridge();
  const status = usePublicRouteStatus(environmentId);
  const verified = useRouteVerified(environmentId, status);
  const cloudflare = useAtomValue(desktopCloudflareStateAtom);
  const canWrite = useAtomValue(publicRouteEnvironment.enable.permissionAtom(environmentId));
  const enableRoute = useAtomCommand(publicRouteEnvironment.enable, { reportFailure: false });
  const disableRoute = useAtomCommand(publicRouteEnvironment.disable, { reportFailure: false });
  const createPairingLink = useAtomCommand(authEnvironment.createPairingCredential, {
    reportFailure: false,
  });
  const grantedScopes = useEnvironmentSessionScopes(environmentId);
  const [busy, setBusy] = useState(false);
  const [nextAccess, setNextAccess] = useState<PublicRouteAccess>("full");
  const [pairing, setPairing] = useState<{
    readonly url: string | null;
    readonly error: string | null;
  } | null>(null);

  if (status === null) return null;
  const configured = status.state !== "off" && status.state !== "rejected";
  const zoneReady = cloudflare._tag === "Success" && cloudflare.value.zone !== null;
  // An older host would serve everything on a route it was asked to limit.
  const canLimit = status.access !== undefined;
  const access = canLimit ? (configured ? (status.access ?? "full") : nextAccess) : "full";
  // Without the desktop, only an existing route is shown.
  if (!bridge && !configured) return null;

  const handOver = async (
    routeAccess: PublicRouteAccess,
    provision: () => Promise<{
      readonly hostname: string;
      readonly tunnelId: string;
      readonly connectorToken: string;
    }>,
  ) => {
    const route = await provision();
    const result = await enableRoute({
      environmentId,
      input: {
        hostname: route.hostname,
        tunnelId: route.tunnelId,
        connectorToken: Redacted.make(route.connectorToken),
        access: routeAccess,
      },
    });
    if (result._tag === "Failure") throw squashAtomCommandFailure(result);
  };

  const run = async (title: string, action: () => Promise<void>) => {
    setBusy(true);
    await action()
      .catch((error: unknown) => reportError(title, error))
      .finally(() => setBusy(false));
  };

  const turnOn = () =>
    run(gt`Could not turn on the public route`, () =>
      handOver(access, () =>
        bridge!.provision({ environmentId, originPort: status.originPort, access }),
      ),
    );

  const changeAccess = async (next: PublicRouteAccess) => {
    if (next === access) return;
    if (!configured) return setNextAccess(next);
    const confirmed = await requestConfirmDialog(
      next === "webhooks"
        ? gt`Limit the public route for ${{ label }} to webhooks?\nDevices, guest links, and apps using it lose their connection.`
        : gt`Open the public route for ${{ label }} to everything?\nAnyone who learns the address reaches its sign-in.`,
    );
    if (confirmed !== true) return;
    await run(gt`Could not change the public route`, () =>
      handOver(next, () =>
        bridge!.provision({ environmentId, originPort: status.originPort, access: next }),
      ),
    );
  };

  const turnOff = async () => {
    const confirmed = await requestConfirmDialog(
      gt`Turn off the public route for ${{ label }}?\nDevices using it lose their connection, and its address stops working.`,
    );
    if (confirmed !== true) return;
    await run(gt`Could not turn off the public route`, async () => {
      const result = await disableRoute({ environmentId, input: {} });
      // An unreachable host still loses the route: deleting the tunnel closes it at Cloudflare.
      if (result._tag === "Failure" && !zoneReady) throw squashAtomCommandFailure(result);
      if (zoneReady) await bridge?.remove(environmentId);
    });
  };

  const rotate = async () => {
    const confirmed = await requestConfirmDialog(
      gt`Give ${{ label }} a new public address?\nThe current one keeps working for ten minutes so connected devices can move over.`,
    );
    if (confirmed !== true) return;
    await run(gt`Could not rotate the address`, () =>
      handOver(access, () =>
        bridge!.rotate({ environmentId, originPort: status.originPort, access }),
      ),
    );
  };

  // Each opening mints one single-use pairing code on the host.
  const addToPhone = async (hostname: string) => {
    setPairing({ url: null, error: null });
    const result = await createPairingLink({
      environmentId,
      input: {
        // oxlint-disable-next-line t3code/no-untranslated-copy -- credential label stored on the host, not UI copy
        label: "Phone",
        scopes: PHONE_SCOPES.filter((scope) => grantedScopes?.includes(scope) ?? false),
      },
    });
    setPairing(
      result._tag === "Failure"
        ? { url: null, error: desktopCloudflareErrorMessage(squashAtomCommandFailure(result)) }
        : {
            url: resolveDirectPairingUrl(`https://${hostname}`, result.value.credential),
            error: null,
          },
    );
  };

  const description =
    !configured && !zoneReady
      ? gt`Connect a Cloudflare account under Public routes to reach this environment from anywhere.`
      : describeStatus(status, verified, m);
  const routeActions = (
    <>
      {status.state === "live" && status.hostname && access === "full" ? (
        <Button
          size="xs"
          variant="outline"
          onClick={() => status.hostname && void addToPhone(status.hostname)}
        >
          {gt`Add to phone`}
        </Button>
      ) : null}
      {zoneReady ? (
        <Button size="xs" variant="ghost" disabled={busy} onClick={() => void rotate()}>
          {gt`Rotate address`}
        </Button>
      ) : null}
    </>
  );
  const actions =
    bridge && zoneReady && canWrite && canLimit ? (
      <div className="flex flex-wrap gap-1">
        <Select
          value={access}
          disabled={busy}
          onValueChange={(value) => {
            if (value === "full" || value === "webhooks") void changeAccess(value);
          }}
        >
          <SelectTrigger size="xs" aria-label={gt`What the public route serves`}>
            <SelectValue>
              {(value: PublicRouteAccess) =>
                value === "webhooks" ? gt`Webhooks only` : gt`Everything`
              }
            </SelectValue>
          </SelectTrigger>
          <SelectPopup align="start" alignItemWithTrigger={false}>
            <SelectItem hideIndicator value="full">{gt`Everything`}</SelectItem>
            <SelectItem hideIndicator value="webhooks">{gt`Webhooks only`}</SelectItem>
          </SelectPopup>
        </Select>
        {configured ? routeActions : null}
      </div>
    ) : bridge && configured && canWrite ? (
      <div className="flex flex-wrap gap-1">{routeActions}</div>
    ) : null;
  const control = (
    <Switch
      checked={configured}
      disabled={busy || !canWrite || !bridge || (!configured && !zoneReady)}
      onCheckedChange={(checked) => void (checked ? turnOn() : turnOff())}
      aria-label={gt`Public route for ${{ label }}`}
    />
  );
  const dialog = pairing ? (
    <AddToPhoneDialog label={label} pairing={pairing} onOpenChange={() => setPairing(null)} />
  ) : null;

  return (
    <>
      <SettingsRow title={gt`Public route`} description={description} control={control}>
        {actions}
      </SettingsRow>
      {dialog}
    </>
  );
}

function ConnectCloudflareForm() {
  const gt = useGT();
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const connect = async () => {
    const bridge = desktopCloudflareBridge();
    if (!bridge || token.trim().length === 0) return;
    setBusy(true);
    await bridge
      .connect(token)
      .then(() => {
        setToken("");
        refreshDesktopCloudflareState();
      })
      .catch((error: unknown) => reportError(gt`Could not connect Cloudflare`, error))
      .finally(() => setBusy(false));
  };
  return (
    <div className="flex flex-col gap-3 px-4 py-3 sm:px-5">
      <p className="text-xs text-muted-foreground">
        <T>
          Reach your environments over the internet through Cloudflare Tunnel, on your own account
          and domain, without a VPN on your phone.{" "}
          <a
            className="underline"
            href={CLOUDFLARE_TOKEN_TEMPLATE_URL}
            target="_blank"
            rel="noreferrer"
          >
            Create an API token
          </a>{" "}
          with these permissions, then paste it here. It stays on this computer.
        </T>
      </p>
      <ul className="list-disc pl-5 text-xs text-muted-foreground">
        {CLOUDFLARE_TOKEN_PERMISSIONS.map((permission) => (
          <li key={permission}>{permission}</li>
        ))}
      </ul>
      <div className="flex gap-2">
        <SecretInput
          placeholder={gt`Cloudflare API token`}
          value={token}
          onChange={(event) => setToken(event.currentTarget.value)}
          aria-label={gt`Cloudflare API token`}
        />
        <Button
          size="sm"
          disabled={busy || token.trim().length === 0}
          onClick={() => void connect()}
        >
          {gt`Connect`}
        </Button>
      </div>
    </div>
  );
}

function ZonePicker({ zone }: { readonly zone: DesktopCloudflareZone | null }) {
  const gt = useGT();
  const [zones, setZones] = useState<ReadonlyArray<DesktopCloudflareZone> | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- lists the domains the stored token can manage, from the desktop
  useEffect(() => {
    const bridge = desktopCloudflareBridge();
    if (!bridge) return;
    let cancelled = false;
    bridge.listZones().then(
      (next) => {
        if (!cancelled) setZones(next);
      },
      (error: unknown) => reportError(gt`Could not list Cloudflare domains`, error),
    );
    return () => {
      cancelled = true;
    };
  }, [gt]);
  const choose = async (zoneId: string) => {
    try {
      await desktopCloudflareBridge()?.selectZone(zoneId);
      refreshDesktopCloudflareState();
    } catch (error) {
      reportError(gt`Could not choose the domain`, error);
    }
  };
  const options = zones ?? (zone ? [zone] : []);
  return (
    <Select
      value={zone?.id ?? null}
      onValueChange={(value) => {
        if (typeof value === "string") void choose(value);
      }}
    >
      <SelectTrigger size="sm" className="w-full sm:w-56" aria-label={gt`Cloudflare domain`}>
        <SelectValue>
          {(value: string | null) =>
            options.find((option) => option.id === value)?.name ?? gt`Choose a domain`
          }
        </SelectValue>
      </SelectTrigger>
      <SelectPopup align="end" alignItemWithTrigger={false}>
        {options.map((option) => (
          <SelectItem key={option.id} hideIndicator value={option.id}>
            {option.name} ({option.accountName})
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  );
}

function TunnelList({
  environments,
}: {
  readonly environments: ReadonlyArray<{ readonly environmentId: string; readonly label: string }>;
}) {
  const gt = useGT();
  const [tunnels, setTunnels] = useState<ReadonlyArray<DesktopCloudflareTunnel> | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- lists this account's tunnels from Cloudflare through the desktop
  useEffect(() => {
    const bridge = desktopCloudflareBridge();
    if (!bridge) return;
    let cancelled = false;
    bridge.listTunnels().then(
      (next) => {
        if (!cancelled) setTunnels(next);
      },
      () => {
        if (!cancelled) setTunnels([]);
      },
    );
    return () => {
      cancelled = true;
    };
  }, []);
  if (tunnels === null || tunnels.length === 0) return null;
  const labels = new Map(environments.map((entry) => [entry.environmentId, entry.label]));
  const remove = async (tunnel: DesktopCloudflareTunnel) => {
    const confirmed = await requestConfirmDialog(
      gt`Delete the tunnel ${{ name: tunnel.name }}?\nIts address stops working, and the host drops its connector.`,
    );
    if (confirmed !== true) return;
    setRemoving(tunnel.tunnelId);
    await (desktopCloudflareBridge()?.removeTunnel(tunnel.tunnelId) ?? Promise.resolve())
      .then(() =>
        setTunnels(
          (current) => current?.filter((entry) => entry.tunnelId !== tunnel.tunnelId) ?? null,
        ),
      )
      .catch((error: unknown) => reportError(gt`Could not delete the tunnel`, error))
      .finally(() => setRemoving(null));
  };
  return (
    <div className="flex flex-col gap-1 px-4 py-3 sm:px-5">
      <p className="text-xs font-medium text-foreground">{gt`Tunnels on this account`}</p>
      {tunnels.map((tunnel) => (
        <div key={tunnel.tunnelId} className="flex items-center justify-between gap-3">
          <p className="min-w-0 truncate text-xs text-muted-foreground">
            {labels.get(tunnel.environmentId) ??
              gt`${{ name: tunnel.name }} (no known environment)`}
          </p>
          <Button
            size="xs"
            variant="ghost-destructive"
            disabled={removing === tunnel.tunnelId}
            onClick={() => void remove(tunnel)}
          >
            {gt`Delete`}
          </Button>
        </div>
      ))}
    </div>
  );
}

/** Settings → Environments → Public routes: the Cloudflare account the desktop provisions with. */
export function PublicRoutesSection({
  environments,
}: {
  readonly environments: ReadonlyArray<{ readonly environmentId: string; readonly label: string }>;
}) {
  const gt = useGT();
  const setting = useSearchableSetting();
  const state = useAtomValue(desktopCloudflareStateAtom);
  const [revision, setRevision] = useState(0);
  if (!desktopCloudflareBridge() || state._tag !== "Success") return null;
  const { connected, zone, encryptionAvailable } = state.value;

  const disconnect = async () => {
    const confirmed = await requestConfirmDialog(
      gt`Disconnect Cloudflare?\nExisting public routes keep working. Delete their tunnels first if you want them gone; without the token this app cannot.`,
    );
    if (confirmed !== true) return;
    try {
      await desktopCloudflareBridge()?.disconnect();
      refreshDesktopCloudflareState();
    } catch (error) {
      reportError(gt`Could not disconnect Cloudflare`, error);
    }
  };

  return (
    <SettingsSection {...setting("public-routes")}>
      {!encryptionAvailable ? (
        <p className="px-4 py-3 text-xs text-muted-foreground sm:px-5">
          {gt`This system has no secure storage for the Cloudflare token, so public routes are unavailable.`}
        </p>
      ) : !connected ? (
        <ConnectCloudflareForm />
      ) : (
        <>
          <SettingsRow
            title={gt`Cloudflare domain`}
            description={
              zone
                ? gt`New public routes get a random address under ${{ zone: zone.name }}.`
                : gt`Choose the domain public routes live under.`
            }
            control={<ZonePicker zone={zone} />}
          >
            <div className="flex gap-1">
              <Button size="xs" variant="ghost" onClick={() => setRevision((value) => value + 1)}>
                {gt`Refresh tunnels`}
              </Button>
              <Button size="xs" variant="ghost-destructive" onClick={() => void disconnect()}>
                {gt`Disconnect Cloudflare`}
              </Button>
            </div>
          </SettingsRow>
          {zone ? <TunnelList key={revision} environments={environments} /> : null}
        </>
      )}
    </SettingsSection>
  );
}
