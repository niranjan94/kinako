export type SecurityEngagementDirReason = "blank" | "absolute" | "escapes";

/**
 * Pure, path-only check for a project-relative engagement directory, run before the enable command
 * dispatches so a clearly bad path is never persisted. Mirrors the server's engagement-dir shape
 * check: rejects a blank path, an absolute path, or one that normalizes to a parent escape.
 */
export function securityEngagementDirError(
  engagementDir: string,
): SecurityEngagementDirReason | undefined {
  const trimmed = engagementDir.trim();
  if (trimmed === "") return "blank";
  if (trimmed.startsWith("/") || /^[a-zA-Z]:[\\/]/.test(trimmed)) return "absolute";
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
  return undefined;
}
