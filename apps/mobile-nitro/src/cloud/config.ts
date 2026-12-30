/** `null`: Kinako has no T3 Connect account service, so every Connect entry point stays hidden. */
export const CLERK_PUBLISHABLE_KEY: string | null = null;
export const CLERK_RELAY_JWT_TEMPLATE = "t3-relay";
/** Never contacted while Connect is off; the shared relay client needs a valid URL to build. */
export const RELAY_URL = "http://relay.invalid";

export function hasCloudPublicConfig(): boolean {
  return CLERK_PUBLISHABLE_KEY !== null;
}
