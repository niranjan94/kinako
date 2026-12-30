import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import type { AccessEnvironment } from "@t3tools/client-runtime/access-matrix";
import { irohStatusLine } from "@t3tools/client-runtime/iroh-route-form";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { IrohRouteStatus } from "@t3tools/contracts/irohRoute";
import { useGT, useMessages } from "gt-react-native";

import { ListRow } from "../../../components/ui/ListRow";
import { irohRouteEnvironment } from "../../../state/irohRoute";
import { pushSettingsPage } from "../settings-navigation";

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
  const gt = useGT();
  const messages = useMessages();
  const navigation = useNavigation();
  const { environmentId, label } = props.environment;
  const status = useIrohStatus(environmentId);
  if (status === null) return null;
  return (
    <ListRow
      icon={{ ios: "lock.shield", android: "lock" }}
      label={props.named ? gt`iroh · ${{ environment: label }}` : "iroh"}
      description={irohStatusLine(status, messages)}
      oneLine
      onPress={() => pushSettingsPage(navigation, "SettingsIroh", { environmentId })}
    />
  );
}
