import { NAVIGATION_ENTRY_LABELS } from "@heurel/client-runtime/navigation-entries";
import { T, useGT, useMessages, Var } from "gt-react";
import { ChartNoAxesColumnIcon, ChevronDownIcon } from "lucide-react";
import { useHiddenNavigationEntries } from "../../hooks/useHiddenNavigationEntries";
import { Button } from "../ui/button";
import { Menu, MenuCheckboxItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { SettingResetButton, SettingsRow } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";

/** Pull requests and issues have no page on web; the shared list still serves mobile. */
const SIDEBAR_ENTRIES = ["usage"] as const;

const NAVIGATION_ENTRY_ICONS = {
  usage: ChartNoAxesColumnIcon,
} as const;

export function SidebarNavigationSettings() {
  const gt = useGT();
  const m = useMessages();
  const setting = useSearchableSetting();
  const [hidden, setHidden] = useHiddenNavigationEntries();
  const visibleCount = SIDEBAR_ENTRIES.filter((entry) => !hidden.includes(entry)).length;
  return (
    <SettingsRow
      {...setting("navigation-entries")}
      devicePreference
      description={
        <T>
          Choose which links appear in the sidebar. Settings always stays visible. Saved on this
          device.
        </T>
      }
      resetAction={
        hidden.length > 0 ? (
          <SettingResetButton
            ariaLabel={gt`Show all navigation entries`}
            onClick={() => setHidden([])}
          />
        ) : null
      }
      control={
        <Menu>
          <MenuTrigger
            render={
              <Button
                variant="outline"
                size="sm"
                className="w-full justify-between sm:w-44"
                aria-label={gt`Navigation entries: ${{ enabled: visibleCount }} of ${{ total: SIDEBAR_ENTRIES.length }} on`}
              />
            }
          >
            <T>
              <Var>{visibleCount}</Var> of <Var>{SIDEBAR_ENTRIES.length}</Var> on
            </T>
            <ChevronDownIcon aria-hidden />
          </MenuTrigger>
          <MenuPopup align="end">
            {SIDEBAR_ENTRIES.map((entry) => {
              const Icon = NAVIGATION_ENTRY_ICONS[entry];
              const label = m(NAVIGATION_ENTRY_LABELS[entry]);
              return (
                <MenuCheckboxItem
                  key={entry}
                  indicatorPlacement="end"
                  checked={!hidden.includes(entry)}
                  onCheckedChange={(checked) =>
                    setHidden((current) =>
                      checked ? current.filter((value) => value !== entry) : [...current, entry],
                    )
                  }
                >
                  <span className="flex items-center gap-2">
                    <Icon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
                    <span>{label}</span>
                  </span>
                </MenuCheckboxItem>
              );
            })}
          </MenuPopup>
        </Menu>
      }
    />
  );
}
