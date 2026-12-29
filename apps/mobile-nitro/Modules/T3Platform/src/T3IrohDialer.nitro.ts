import { Android, iOS, type HybridObject } from "nitro-core";

export * from "#nitro/T3IrohDialer";

/** Reaches iroh hosts through loopback ports. */
@iOS({ language: "swift", implementation: { className: "HybridT3IrohDialer" } })
@Android({ language: "kotlin", implementation: { className: "HybridT3IrohDialer" } })
export declare class T3IrohDialer extends HybridObject {
  public constructor();

  /** The loopback port that reaches a host. `secretKey` is base64. */
  dial(
    secretKey: string,
    endpointId: string,
    relayUrls: string[],
    relayToken: string | undefined,
    addresses: string[],
  ): Promise<number>;
  /** Makes iroh find its paths again after a network change or a suspension. */
  networkChanged(): void;
}
