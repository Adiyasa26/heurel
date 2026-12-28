import { useGT } from "gt-react";
import { useHiddenNavigationEntries } from "../../hooks/useHiddenNavigationEntries";
import { Switch } from "../ui/switch";
import { SettingResetButton, SettingsRow } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";

export function SidebarNavigationSettings() {
  const gt = useGT();
  const setting = useSearchableSetting()("navigation-entries");
  const [hidden, setHidden] = useHiddenNavigationEntries();
  const visible = !hidden.includes("usage");
  const showUsage = (show: boolean) =>
    setHidden((current) =>
      show
        ? current.filter((entry) => entry !== "usage")
        : current.includes("usage")
          ? current
          : [...current, "usage"],
    );
  return (
    <SettingsRow
      {...setting}
      devicePreference
      resetAction={
        visible ? null : (
          <SettingResetButton
            ariaLabel={gt`Reset Usage visibility to default`}
            onClick={() => showUsage(true)}
          />
        )
      }
      control={<Switch checked={visible} onCheckedChange={showUsage} aria-label={setting.title} />}
    />
  );
}
