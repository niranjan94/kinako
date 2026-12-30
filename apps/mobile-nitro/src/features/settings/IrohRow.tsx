import { useAtomValue } from "@effect/atom-react";
import type { AccessEnvironment } from "@t3tools/client-runtime/access-matrix";
import { irohStatusLine } from "@t3tools/client-runtime/iroh-route-form";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { IrohRouteStatus } from "@t3tools/contracts/irohRoute";
import { msg } from "gt-i18n";
import { type StackNavigationProp, useNavigation } from "nitro-ui-navigation";

import { useMessages } from "../../i18n/messages.ts";
import type { SettingsRoutes } from "../../routes.ts";
import { irohRouteEnvironment } from "../../state/irohRoute.ts";
import { Icon } from "../../ui/Icon.tsx";
import { useTheme } from "../../ui/theme.ts";
import { MatrixListRow } from "./EnvironmentMatrix.tsx";

export function useIrohStatus(environmentId: EnvironmentId): IrohRouteStatus | null {
  const result = useAtomValue(irohRouteEnvironment.status({ environmentId, input: {} }));
  // Hosts from before iroh fail the subscription, so they show nothing.
  return result._tag === "Success" ? result.value : null;
}

/** Opens iroh's page for one environment. */
export function IrohRow(props: {
  readonly environment: AccessEnvironment;
  /** Names the environment, when several are listed. */
  readonly named: boolean;
}) {
  const m = useMessages();
  const theme = useTheme();
  const navigation = useNavigation<StackNavigationProp<SettingsRoutes>>();
  const { environmentId, label } = props.environment;
  const status = useIrohStatus(environmentId);
  if (status === null) return null;
  return (
    <MatrixListRow
      leading={<Icon name="checkmark.shield" size={22} color={theme.icon} />}
      title={props.named ? m(msg`iroh · ${{ environment: label }}`) : "iroh"}
      note={{ tone: "muted", text: irohStatusLine(status, m) }}
      oneLine
      chevron
      onPress={() => navigation.push("Iroh", { environmentId })}
    />
  );
}
