import { createFileRoute } from "@tanstack/react-router";

import { LearnSettingsPanel } from "../components/settings/LearnSettings";

function SettingsLearnRoute() {
  return <LearnSettingsPanel />;
}

export const Route = createFileRoute("/_chat/settings/learn")({
  component: SettingsLearnRoute,
});
