import { Text, View } from "nitro-ui-renderer";

import { ActivityIndicator } from "../../ui/ActivityIndicator.tsx";
import { useTheme } from "../../ui/theme.ts";

export function failureMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message.length > 0 ? error.message : fallback;
}

export function LoadingMessage(props: { readonly label: string }) {
  const theme = useTheme();
  return (
    <View layout={{ alignItems: "center", gap: 12, paddingTop: 64, paddingBottom: 64 }}>
      <ActivityIndicator />
      <Text fontSize={14} color={theme.muted}>
        {props.label}
      </Text>
    </View>
  );
}
