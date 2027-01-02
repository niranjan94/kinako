import type {
  PhoneCallError,
  PhoneCallOutcome,
  PhoneCallTranscriptTurn,
  VoiceAgent,
  VoiceAgentVariableValue,
  VoiceProviderOptions,
} from "@t3tools/contracts/phoneCalls";
import type * as Effect from "effect/Effect";

export interface VoiceProviderAccess {
  readonly apiKey: string;
}

export type ProviderCallState =
  | { readonly state: "ringing" | "talking" }
  | {
      readonly state: "ended";
      readonly outcome: PhoneCallOutcome;
      /** False while the provider may still add to the fields below. */
      readonly complete: boolean;
      readonly durationSeconds?: number;
      readonly problem?: string;
      readonly transcript: ReadonlyArray<PhoneCallTranscriptTurn>;
      readonly decision: string;
      readonly instructions: string;
      readonly callBackInMinutes?: number;
    };

/** Everything Kinako asks of a voice provider. Add a provider by implementing this. */
export interface VoiceProvider {
  readonly createAgent: (
    access: VoiceProviderAccess,
    agent: VoiceAgent,
  ) => Effect.Effect<string, PhoneCallError>;
  /** Makes `agent` what the provider's copy says and does, and returns once calls use it. */
  readonly publishAgent: (
    access: VoiceProviderAccess,
    providerAgentId: string,
    agent: VoiceAgent,
  ) => Effect.Effect<void, PhoneCallError>;
  readonly removeAgent: (
    access: VoiceProviderAccess,
    providerAgentId: string,
  ) => Effect.Effect<void, PhoneCallError>;
  readonly startCall: (
    access: VoiceProviderAccess,
    input: {
      readonly providerAgentId: string;
      readonly phoneNumber: string;
      readonly fromNumber: string;
      readonly variables: Readonly<Record<string, VoiceAgentVariableValue>>;
    },
  ) => Effect.Effect<string, PhoneCallError>;
  readonly readCall: (
    access: VoiceProviderAccess,
    providerCallId: string,
  ) => Effect.Effect<ProviderCallState, PhoneCallError>;
  readonly cancelCall: (
    access: VoiceProviderAccess,
    providerCallId: string,
  ) => Effect.Effect<void, PhoneCallError>;
  readonly options: (
    access: VoiceProviderAccess,
  ) => Effect.Effect<VoiceProviderOptions, PhoneCallError>;
}
