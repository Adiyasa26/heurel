import { cliReleaseRepository } from "@heurel/shared/cliRelease";
import { T } from "gt-react";
import { cn } from "~/lib/utils";

import { CommandBlock } from "./CommandBlock";

/**
 * Setup steps for another computer: install `heurel`, then run `command`. Both installers are shown
 * because the browser showing this is often not the computer being set up. The installers download a
 * release, so a build without a release source shows only `command`.
 */
export function InstallHeurelCommands({
  command,
  className,
}: {
  readonly command: string;
  readonly className?: string;
}) {
  if (cliReleaseRepository() === undefined) {
    return (
      <div className={cn("space-y-2", className)}>
        <CommandBlock command={command} />
      </div>
    );
  }
  return (
    <div className={cn("space-y-2", className)}>
      <p className="text-xs text-muted-foreground">macOS, Linux</p>
      <CommandBlock command="curl -fsSL https://raw.githubusercontent.com/Adiyasa26/heurel/master/scripts/install.sh | sh" />
      <p className="text-xs text-muted-foreground">Windows (PowerShell)</p>
      <CommandBlock command="irm https://raw.githubusercontent.com/Adiyasa26/heurel/master/scripts/install.ps1 | iex" />
      <p className="text-xs text-muted-foreground">
        <T>Then</T>
      </p>
      <CommandBlock command={command} />
      <p className="text-xs text-muted-foreground">
        <T>
          Skip the install if you already have <code className="font-mono">heurel</code>. If{" "}
          <code className="font-mono">heurel</code> is not found after installing, add the folder
          the installer names to your PATH.
        </T>
      </p>
    </div>
  );
}
