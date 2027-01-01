import {
  securityEngagementDirError,
  type SecurityEngagementDirErrorReason,
} from "@t3tools/client-runtime/state/security-engagement";
import { msg } from "gt-i18n";

import type { MessageResolver } from "../../i18n/messages.ts";
import { alert, prompt } from "../../ui/uikit.ts";

export const securityEngagementTitle = (m: MessageResolver): string =>
  m(msg({ context: "security engagement thread setting" })`Security engagement`);

const securityDirErrorMessage = (
  reason: SecurityEngagementDirErrorReason,
  m: MessageResolver,
): string => {
  switch (reason) {
    case "blank":
      return m(msg("Enter a directory inside the project for this engagement."));
    case "absolute":
      return m(msg("Use a path relative to the project, not an absolute path."));
    case "escapes":
      return m(msg("The directory must stay inside the project."));
  }
};

/**
 * Prompts for a valid engagement directory, re-alerting on an invalid one. Resolves the trimmed
 * directory, or undefined when the user cancelled or entered an invalid path.
 */
export async function promptForEngagementDir(
  m: MessageResolver,
  initial: string,
): Promise<string | undefined> {
  const entered = await prompt({
    title: securityEngagementTitle(m),
    message: m(msg("Enter a directory inside the project for this engagement.")),
    placeholder: "engagements/acme/2027-audit",
    initialValue: initial,
    confirmText: m(msg({ context: "confirm security engagement directory" })`Save`),
  });
  if (entered === undefined) return undefined;
  const trimmed = entered.trim();
  const reason = securityEngagementDirError(trimmed);
  if (reason !== undefined) {
    alert(m(msg("Invalid directory")), securityDirErrorMessage(reason, m));
    return undefined;
  }
  return trimmed;
}
