import type { EnvironmentId } from "@heurel/contracts/baseSchemas";
import { useGT } from "gt-react";
import { useState } from "react";

import { useEnvironments } from "../../state/environments";
import { ReaderDetails, ReaderExplanation, useWebPageReader } from "../learn/WebPageReader";
import { Button } from "../ui/button";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { SettingsRow, SettingsSection } from "./settingsLayout";
import { settingsScopeEnvironmentLabel } from "./settingsScopeAxis";
import { useSearchableSetting } from "./settingsSearch";

const source = "https://github.com/firecrawl/firecrawl";
const revision = "7c16513e6ada9df5d9a6cfa6a1a1cfda3c841f9d";

function ReaderRow({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const reader = useWebPageReader(environmentId);
  const labels = {
    install: gt`Install`,
    "try-again": gt`Try again`,
    cancel: gt`Cancel`,
    remove: reader.failedAction === "remove" ? gt`Try again` : gt`Remove`,
    "stop-using": gt`Stop using`,
  };
  return (
    <SettingsRow
      title={gt`Firecrawl Local`}
      description={<ReaderExplanation computer={reader.computer} />}
      status={
        <div className="space-y-2">
          <ReaderDetails reader={reader} />
          <div className="flex flex-wrap gap-3 underline underline-offset-2">
            <a
              href={`${source}/tree/${revision}/apps/local`}
              target="_blank"
              rel="noopener noreferrer"
            >{gt`Source code`}</a>
            <a
              href={`${source}/blob/${revision}/LICENSE`}
              target="_blank"
              rel="noopener noreferrer"
            >{gt`License`}</a>
          </div>
        </div>
      }
      control={
        reader.writable &&
        reader.view?.actions.map((action) =>
          action === "switch" ? (
            <Switch
              key={action}
              aria-label={gt`Firecrawl Local`}
              checked={reader.status?.enabled}
              disabled={reader.busy}
              onCheckedChange={() => void reader.run(action)}
            />
          ) : (
            <Button
              key={action}
              size="sm"
              variant="outline"
              disabled={reader.busy}
              onClick={() => void reader.run(action)}
            >
              {labels[action]}
            </Button>
          ),
        )
      }
    />
  );
}

export function WebPageReaderSettings() {
  const gt = useGT();
  const searchable = useSearchableSetting();
  const { environments } = useEnvironments();
  const computers = environments.filter(
    (item) =>
      item.connection.phase === "connected" &&
      item.serverConfig?.environment.capabilities?.webPageReader === true,
  );
  const [selected, setSelected] = useState<string | null>(null);
  const current = computers.find((item) => item.environmentId === selected) ?? computers[0];
  if (!current) return null;
  return (
    <SettingsSection
      {...searchable("learn-web-pages")}
      headerAction={
        computers.length > 1 && (
          <Select value={current.environmentId} onValueChange={setSelected}>
            <SelectTrigger size="sm" aria-label={gt`Computer`}>
              <SelectValue>{settingsScopeEnvironmentLabel(current, computers)}</SelectValue>
            </SelectTrigger>
            <SelectPopup>
              {computers.map((item) => (
                <SelectItem key={item.environmentId} value={item.environmentId}>
                  {settingsScopeEnvironmentLabel(item, computers)}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        )
      }
    >
      <ReaderRow key={current.environmentId} environmentId={current.environmentId} />
    </SettingsSection>
  );
}
