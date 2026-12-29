import * as Base64Url from "effect/encoding/Base64Url";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

/** What a dialer needs beyond the endpoint ID when public discovery cannot find the host. */
const IrohHints = Schema.Struct({
  relays: Schema.optionalKey(Schema.Array(Schema.String)),
  relayToken: Schema.optionalKey(Schema.String),
  addresses: Schema.optionalKey(Schema.Array(Schema.String)),
});
export type IrohHints = typeof IrohHints.Type;

export interface IrohAddress {
  readonly endpointId: string;
  readonly hints: IrohHints;
}

const IrohHintsJson = Schema.fromJsonString(IrohHints);
const encodeHints = Schema.encodeSync(IrohHintsJson);
const decodeHints = Schema.decodeUnknownOption(IrohHintsJson);
const IROH_URL = /^iroh:\/\/(?:([\w-]+)@)?([0-9a-f]{64})(?=[/?]|$)/u;

/**
 * `iroh://<endpoint id>`, with any hints ahead of the ID so a path can be appended to the address
 * as to any other base URL.
 */
export function formatIrohAddress({ endpointId, hints }: IrohAddress): string {
  return Object.keys(hints).length === 0
    ? `iroh://${endpointId}`
    : `iroh://${Base64Url.encode(encodeHints(hints))}@${endpointId}`;
}

/** The address a URL starts with and what follows it, or null when it is not an iroh URL. */
export function splitIrohUrl(
  url: string,
): { readonly address: IrohAddress; readonly rest: string } | null {
  const match = IROH_URL.exec(url);
  if (match === null) return null;
  const [prefix, encoded, endpointId] = match;
  const rest = url.slice(prefix.length);
  if (encoded === undefined) return { address: { endpointId: endpointId!, hints: {} }, rest };
  const hints = Result.getSuccess(Base64Url.decodeString(encoded)).pipe(
    Option.flatMap(decodeHints),
  );
  return Option.isNone(hints)
    ? null
    : { address: { endpointId: endpointId!, hints: hints.value }, rest };
}

/** Names the host alone, so an address whose hints changed is still the same one. */
export const irohHostKey = (url: string): string | null => {
  const split = splitIrohUrl(url);
  return split === null ? null : `iroh://${split.address.endpointId}`;
};

export const isIrohUrl = (url: string) => url.startsWith("iroh:");

/** The address and pairing code of a pairing link for an iroh address, or null for other links. */
export function splitIrohPairingUrl(
  url: string,
): { readonly host: string; readonly code: string } | null {
  const split = splitIrohUrl(url.trim());
  if (split === null) return null;
  const fragment = new URLSearchParams(split.rest.split("#")[1] ?? "");
  return { host: formatIrohAddress(split.address), code: fragment.get("token")?.trim() ?? "" };
}

/** An address as shown to people and agents: an iroh one can hold a relay token in its hints. */
export function shownAddress(url: string): string {
  const split = splitIrohUrl(url);
  return split === null ? url : `iroh://${split.address.endpointId.slice(0, 10)}…`;
}
