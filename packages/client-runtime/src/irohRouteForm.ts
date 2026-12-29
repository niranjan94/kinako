import {
  IrohRouteConfigureInput,
  type IrohAdmission,
  type IrohRelayMode,
  type IrohRouteStatus,
} from "@t3tools/contracts/irohRoute";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { msg } from "gt-i18n";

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
