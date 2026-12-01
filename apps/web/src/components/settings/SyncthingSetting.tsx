import { useGT } from "gt-react";

import {
  updateClientSettings,
  useClientSettings,
  useClientSettingsHydrated,
} from "../../hooks/useSettings";
import { Switch } from "../ui/switch";
import { SettingsRow } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";

export function SyncthingSetting() {
  const gt = useGT();
  const setting = useSearchableSetting()("syncthing");
  const enabled = useClientSettings((settings) => settings.syncthingEnabled);
  const hydrated = useClientSettingsHydrated();

  return (
    <SettingsRow
      {...setting}
      description={gt("Open local copies of Git-ignored files from existing Syncthing shares.")}
      control={
        <Switch
          aria-label={setting.title}
          checked={enabled}
          disabled={!hydrated}
          onCheckedChange={(syncthingEnabled) => void updateClientSettings({ syncthingEnabled })}
        />
      }
    />
  );
}
