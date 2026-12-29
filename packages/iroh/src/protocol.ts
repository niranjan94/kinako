export type IrohRelays =
  | { readonly mode: "public" }
  | { readonly mode: "custom"; readonly urls: ReadonlyArray<string>; readonly token?: string }
  | { readonly mode: "disabled" };

export interface IrohWorkerConfig {
  /** Base64, 32 bytes. The endpoint ID devices dial, or are admitted by, is its public key. */
  readonly secretKey: string;
  /** Absent when this process only dials. */
  readonly serve?: {
    readonly relays: IrohRelays;
    /** Fixed so a router can forward it; any free port when absent. */
    readonly udpPort?: number;
    /** The Unix socket or named pipe each stream is handed to. */
    readonly socketPath: string;
    /** Endpoint IDs that may connect; null admits any. */
    readonly admitted: ReadonlyArray<string> | null;
  };
  /** Binds only this address, for tests that must stay on the machine. */
  readonly bindHost?: string;
}

export type IrohWorkerRequest =
  | { readonly type: "start"; readonly config: IrohWorkerConfig }
  | { readonly type: "admit"; readonly admitted: ReadonlyArray<string> | null }
  | { readonly type: "dial"; readonly id: number; readonly url: string }
  | { readonly type: "network-changed" };

export type IrohWorkerEvent =
  /** `address` is null when this process only dials. */
  | { readonly type: "ready"; readonly endpointId: string; readonly address: string | null }
  | { readonly type: "refused"; readonly endpointId: string }
  | { readonly type: "dialed"; readonly id: number; readonly origin: string }
  | { readonly type: "dial-failed"; readonly id: number; readonly message: string }
  | { readonly type: "failed"; readonly message: string };
