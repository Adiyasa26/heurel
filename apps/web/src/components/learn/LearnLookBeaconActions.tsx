import type { DesktopLearnShowBeaconInput } from "@heurel/contracts/ipc";
import { T } from "gt-react";
import { LocateFixedIcon } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";

import { Button } from "~/components/ui/button";
import { desktopLearnOverlay, hasDesktopLearnBeacon } from "~/lib/desktopLearnOverlay";

import { LearnLookActionsContext, type LearnLookTarget } from "./LearnLookCard";

// A pointer fires its beacon by itself once, not again each time its card remounts.
const autoFiredBeacons = new Set<string>();

function beaconRequest(target: LearnLookTarget): DesktopLearnShowBeaconInput | null {
  if (target.imageSize === null) return null;
  return {
    box: [...target.resolved.box],
    imageWidth: target.imageSize.width,
    imageHeight: target.imageSize.height,
  };
}

/**
 * Only a pointer that just arrived, with an exact box at rung 3 or higher, earns a beacon nobody
 * asked for; scrollback stays quiet.
 */
function shouldAutoFireLearnBeacon(target: LearnLookTarget): boolean {
  return target.arrivedLive && target.resolved.precision === "exact" && target.look.rung >= 3;
}

function LearnShowMeWhere({
  target,
  autoFire,
}: {
  readonly target: LearnLookTarget;
  readonly autoFire: boolean;
}) {
  const [missed, setMissed] = useState(false);
  const request = beaconRequest(target);
  const autoKey =
    autoFire && request !== null && shouldAutoFireLearnBeacon(target)
      ? JSON.stringify([target.look.attachmentId, target.look.label, request])
      : null;

  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- flashes the desktop beacon, an outside window, once per exact pointer
  useEffect(() => {
    if (autoKey === null || request === null || autoFiredBeacons.has(autoKey)) return;
    autoFiredBeacons.add(autoKey);
    void desktopLearnOverlay.showBeacon(request);
  }, [autoKey, request]);

  return (
    <>
      <Button
        size="xs"
        variant="outline"
        disabled={request === null}
        onClick={async () => {
          if (request === null) return;
          const result = await desktopLearnOverlay.showBeacon(request);
          setMissed(!result.shown);
        }}
      >
        <LocateFixedIcon />
        <T>Show me where</T>
      </Button>
      {missed ? (
        <span className="text-xs text-muted-foreground">
          <T>Bring the window into view, then try again.</T>
        </span>
      ) : null}
    </>
  );
}

function renderAutoFireBeaconActions(target: LearnLookTarget): ReactNode {
  return <LearnShowMeWhere target={target} autoFire />;
}

function renderManualBeaconActions(target: LearnLookTarget): ReactNode {
  return <LearnShowMeWhere target={target} autoFire={false} />;
}

/**
 * Mounts "Show me where" on the `learn-look` cards below it, where the desktop host can flash a
 * beacon on the target window. `autoFire` lets an exact pointer at rung 3+ flash it by itself.
 */
export function LearnLookBeaconActions({
  autoFire,
  children,
}: {
  readonly autoFire: boolean;
  readonly children: ReactNode;
}) {
  if (!hasDesktopLearnBeacon()) return children;
  return (
    <LearnLookActionsContext
      value={autoFire ? renderAutoFireBeaconActions : renderManualBeaconActions}
    >
      {children}
    </LearnLookActionsContext>
  );
}
