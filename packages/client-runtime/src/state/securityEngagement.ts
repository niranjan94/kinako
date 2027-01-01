export type SecurityEngagementDirErrorReason = "blank" | "absolute" | "escapes";

/**
 * Browser/RN-safe mirror of the server's `engagementDirShapeError` (no node:path): the engagement
 * directory is project relative, so an absolute path or a `..` escape is rejected. The server
 * re-validates on dispatch and at box build, so this only drives an inline reason in the UI.
 */
export const securityEngagementDirError = (
  engagementDir: string,
): SecurityEngagementDirErrorReason | undefined => {
  const trimmed = engagementDir.trim();
  if (trimmed.length === 0) return "blank";
  if (trimmed.startsWith("/") || trimmed.startsWith("\\") || /^[A-Za-z]:[\\/]/.test(trimmed))
    return "absolute";
  // Count path depth so an interior `..` that stays inside the root (a/../b) is fine, but one that
  // climbs above it (../x, a/../../x) escapes, matching the server's normalize-based check.
  let depth = 0;
  for (const segment of trimmed.split(/[\\/]+/)) {
    if (segment === "" || segment === ".") continue;
    if (segment === "..") {
      depth -= 1;
      if (depth < 0) return "escapes";
    } else {
      depth += 1;
    }
  }
  // Depth 0 (`.`, `a/..`) resolves to the project root itself; the box needs a strict subdirectory.
  if (depth === 0) return "escapes";
  return undefined;
};

export type SecurityEngagementLaunchBlock =
  | "unsupported-provider"
  | "server-outdated"
  | "invalid-dir";

/**
 * Why a new thread holding an engagement cannot be launched, or undefined when it is safe to send.
 * Used by every client's send path so an engagement never silently launches unsandboxed: the
 * selected provider must sandbox native execution, the server must apply `securityMode` at create,
 * and the directory must be well-shaped.
 */
export const securityEngagementLaunchBlock = (input: {
  readonly securityMode: { readonly engagementDir: string } | null | undefined;
  readonly providerSupportsSecurityMode: boolean;
  readonly serverSupportsEngagementCreate: boolean;
}): SecurityEngagementLaunchBlock | undefined => {
  if (input.securityMode == null) return undefined;
  if (!input.providerSupportsSecurityMode) return "unsupported-provider";
  if (!input.serverSupportsEngagementCreate) return "server-outdated";
  if (securityEngagementDirError(input.securityMode.engagementDir) !== undefined)
    return "invalid-dir";
  return undefined;
};
