import { createFileRoute } from "@tanstack/react-router";

import { VoiceAgentsSettingsPanel } from "../components/settings/VoiceAgentsSettingsPanel";

export const Route = createFileRoute("/_chat/settings/voice-agents")({
  component: VoiceAgentsSettingsPanel,
});
