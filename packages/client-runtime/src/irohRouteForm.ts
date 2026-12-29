import {
  IrohRouteConfigureInput,
  type IrohAdmission,
  type IrohRelayMode,
  type IrohRouteStatus,
} from "@t3tools/contracts/irohRoute";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { msg, type M } from "gt-i18n";

export interface IrohRouteForm {
  readonly relayMode: IrohRelayMode;
  /** One URL per line. */
  readonly relayUrls: string;
  /** Empty keeps the token the host has. */
  readonly relayToken: string;
  readonly removeRelayToken: boolean;
  /** Empty lets the host pick a port. */
  readonly udpPort: string;
  readonly admission: IrohAdmission;
}

export const irohRouteForm = (status: IrohRouteStatus): IrohRouteForm => ({
  relayMode: status.relayMode,
  relayUrls: status.relayUrls.join("\n"),
  relayToken: "",
  removeRelayToken: false,
  udpPort: status.udpPort === null ? "" : String(status.udpPort),
  admission: status.admission,
});

export const IROH_RELAY_MODES = ["public", "custom", "disabled"] as const;
export const IROH_ADMISSIONS = ["anyone", "approved"] as const;

export const IROH_RELAY_LABELS: Record<IrohRelayMode, string> = {
  public: msg("iroh's public relays"),
  custom: msg("My own relays"),
  disabled: msg("No relay, direct only"),
};
export const IROH_ADMISSION_LABELS: Record<IrohAdmission, string> = {
  anyone: msg("Any device, then sign-in"),
  approved: msg("Approved devices only"),
};
export const IROH_RELAY_HELP: Record<IrohRelayMode, string> = {
  public: msg(
    "Relays help devices find each other and carry traffic when no direct path works. They cannot read it, but see addresses, times, and amounts. The public ones are rate-limited.",
  ),
  custom: msg("Devices get these addresses and the token when they connect or scan the code."),
  disabled: msg(
    "Works only where devices can reach this environment's network address, such as with a forwarded UDP port.",
  ),
};
export const IROH_PORT_HELP = msg(
  "Set one to forward it on your router, so devices connect directly more often.",
);
export const IROH_ADMISSION_HELP = msg(
  "Devices always sign in. With approval, a new device is turned away once and then listed here for you to approve.",
);

/** What iroh is doing on the host, in one line. */
export function irohStatusLine(status: IrohRouteStatus, resolve: M): string {
  switch (status.state) {
    case "off":
      return resolve(
        msg(
          "Reach this environment from the desktop and mobile apps, encrypted end to end, with no VPN or domain.",
        ),
      );
    case "starting":
      return resolve(msg("Starting iroh…"));
    case "live":
      return resolve(
        msg`Live · ID ${{ id: shortIrohId(status.endpointId ?? "") }} · ${{ relays: resolve(IROH_RELAY_LABELS[status.relayMode]) }}`,
      );
    case "failed":
      return status.detail ?? resolve(msg("iroh is not running."));
  }
}

const isInput = Schema.is(IrohRouteConfigureInput);

/** What to send for a form, or the message for what is wrong with it. */
export function irohRouteInput(
  form: IrohRouteForm,
  enabled: boolean,
): { readonly input: IrohRouteConfigureInput } | { readonly problem: string } {
  const port = form.udpPort.trim();
  const udpPort = port === "" ? null : /^\d+$/.test(port) ? Number(port) : Number.NaN;
  if (udpPort !== null && !(udpPort >= 1 && udpPort <= 65_535)) {
    return { problem: msg("Enter a UDP port from 1 to 65535, or leave it empty.") };
  }
  const urls = form.relayUrls.split(/\s+/).filter((url) => url !== "");
  const token = form.relayToken.trim();
  const input = {
    enabled,
    relays:
      form.relayMode === "custom"
        ? {
            mode: "custom" as const,
            urls,
            ...(token !== ""
              ? { token: Redacted.make(token) }
              : form.removeRelayToken
                ? { token: null }
                : {}),
          }
        : { mode: form.relayMode },
    udpPort,
    admission: form.admission,
  };
  return isInput(input)
    ? { input }
    : { problem: msg("Enter at least one relay URL that starts with https://.") };
}

/** Who is dialing, short enough to compare against what the other device shows. */
export const shortIrohId = (endpointId: string) => endpointId.slice(0, 10);
