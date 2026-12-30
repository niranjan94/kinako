import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { AuthStandardClientScopes, AuthTerminalOperateScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useGT } from "gt-react";
import { useState } from "react";

import { authEnvironment } from "~/state/auth";
import { desktopCloudflareErrorMessage } from "~/state/desktopCloudflare";
import { useEnvironmentSessionScopes } from "~/state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { QRCodeSvg } from "../ui/qr-code";

// A phone needs the standard permissions, but not a shell on the host.
const PHONE_SCOPES = AuthStandardClientScopes.filter((scope) => scope !== AuthTerminalOperateScope);

interface PhonePairing {
  readonly url: string | null;
  readonly error: string | null;
}

/** Shows a QR code that pairs a phone; each opening mints one single-use code on the host. */
export function useAddToPhone(environmentId: EnvironmentId, label: string) {
  const createPairingLink = useAtomCommand(authEnvironment.createPairingCredential, {
    reportFailure: false,
  });
  const grantedScopes = useEnvironmentSessionScopes(environmentId);
  const [pairing, setPairing] = useState<PhonePairing | null>(null);

  const addToPhone = async (pairingUrl: (credential: string) => string) => {
    setPairing({ url: null, error: null });
    const result = await createPairingLink({
      environmentId,
      input: {
        // oxlint-disable-next-line t3code/no-untranslated-copy -- credential label stored on the host, not UI copy
        label: "Phone",
        scopes: PHONE_SCOPES.filter((scope) => grantedScopes?.includes(scope) ?? false),
      },
    });
    setPairing(
      result._tag === "Failure"
        ? { url: null, error: desktopCloudflareErrorMessage(squashAtomCommandFailure(result)) }
        : { url: pairingUrl(result.value.credential), error: null },
    );
  };

  return {
    addToPhone,
    dialog: pairing ? (
      <AddToPhoneDialog label={label} pairing={pairing} onOpenChange={() => setPairing(null)} />
    ) : null,
  };
}

function AddToPhoneDialog({
  label,
  pairing,
  onOpenChange,
}: {
  readonly label: string;
  readonly pairing: { readonly url: string | null; readonly error: string | null };
  readonly onOpenChange: (open: boolean) => void;
}) {
  const gt = useGT();
  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogPopup className="max-w-sm">
        <DialogHeader>
          <DialogTitle>{gt`Add ${{ label }} to a phone`}</DialogTitle>
          <DialogDescription>
            {gt`Scan with the mobile app. The code works once, for five minutes, and does not grant terminal control.`}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="flex flex-col items-center gap-3">
            {pairing.url ? (
              <QRCodeSvg value={pairing.url} size={196} level="M" title={gt`Pairing QR code`} />
            ) : pairing.error ? (
              <p className="text-xs text-destructive">{pairing.error}</p>
            ) : (
              <p className="text-xs text-muted-foreground">{gt`Creating a pairing code…`}</p>
            )}
          </div>
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}
