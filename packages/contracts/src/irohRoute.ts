import * as Schema from "effect/Schema";

import { IsoDateTime, PortSchema, TrimmedNonEmptyString } from "./baseSchemas.ts";

export const IrohEndpointId = Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/u));
export type IrohEndpointId = typeof IrohEndpointId.Type;

const IrohRelayUrls = Schema.NonEmptyArray(
  TrimmedNonEmptyString.check(Schema.isPattern(/^https:\/\/[^/\s]+\/?$/u)),
);

export const IrohRelayMode = Schema.Literals(["public", "custom", "disabled"]);
export type IrohRelayMode = typeof IrohRelayMode.Type;

/** `approved` turns away devices the user has not approved before they can send a request. */
export const IrohAdmission = Schema.Literals(["anyone", "approved"]);
export type IrohAdmission = typeof IrohAdmission.Type;

export const IrohDevice = Schema.Struct({
  endpointId: IrohEndpointId,
  label: TrimmedNonEmptyString,
});
export type IrohDevice = typeof IrohDevice.Type;

export const IrohRouteConfigureInput = Schema.Struct({
  enabled: Schema.Boolean,
  relays: Schema.Union([
    Schema.Struct({ mode: Schema.Literals(["public", "disabled"]) }),
    Schema.Struct({
      mode: Schema.Literal("custom"),
      urls: IrohRelayUrls,
      /** Absent keeps the stored token; null removes it. */
      token: Schema.optionalKey(Schema.NullOr(Schema.RedactedFromValue(TrimmedNonEmptyString))),
    }),
  ]),
  /** Null picks any free port. */
  udpPort: Schema.NullOr(PortSchema),
  admission: IrohAdmission,
});
export type IrohRouteConfigureInput = typeof IrohRouteConfigureInput.Type;

export const IrohRouteSetDeviceInput = Schema.Struct({
  endpointId: IrohEndpointId,
  /** Null withdraws the approval and closes the device's connections. */
  label: Schema.NullOr(TrimmedNonEmptyString),
});
export type IrohRouteSetDeviceInput = typeof IrohRouteSetDeviceInput.Type;

export const IrohRouteState = Schema.Literals(["off", "starting", "live", "failed"]);
export type IrohRouteState = typeof IrohRouteState.Type;

export const IrohRouteStatus = Schema.Struct({
  state: IrohRouteState,
  endpointId: Schema.NullOr(IrohEndpointId),
  detail: Schema.NullOr(Schema.String),
  relayMode: IrohRelayMode,
  relayUrls: Schema.Array(Schema.String),
  hasRelayToken: Schema.Boolean,
  udpPort: Schema.NullOr(PortSchema),
  admission: IrohAdmission,
  devices: Schema.Array(IrohDevice),
  /** Devices turned away since the host started, newest first. */
  refused: Schema.Array(Schema.Struct({ endpointId: IrohEndpointId, at: IsoDateTime })),
});
export type IrohRouteStatus = typeof IrohRouteStatus.Type;

export class IrohRouteError extends Schema.TaggedError<IrohRouteError>()("IrohRouteError", {
  reason: Schema.Literals(["storage", "managed_by_policy"]),
  message: Schema.String,
  cause: Schema.optionalKey(Schema.Defect()),
}) {}
