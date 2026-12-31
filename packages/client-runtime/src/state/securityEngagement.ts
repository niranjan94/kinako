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
  if (trimmed.split(/[\\/]+/).some((segment) => segment === "..")) return "escapes";
  return undefined;
};
