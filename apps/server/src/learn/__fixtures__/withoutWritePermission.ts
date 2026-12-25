// oxlint-disable effecttsgo/node-builtin-import -- permissions of a real folder
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";

import * as HostProcess from "@heurel/shared/HostProcess";
import * as Effect from "effect/Effect";

const EVERYONE = "*S-1-1-0";

/** Runs `use` while nobody may create a file in `folder`. */
export const withoutWritePermission = <A, E, R>(folder: string, use: Effect.Effect<A, E, R>) => {
  const setWritable = Effect.fnUntraced(function* (writable: boolean) {
    if ((yield* HostProcess.Platform) !== "win32") {
      return NodeFS.chmodSync(folder, writable ? 0o755 : 0o555);
    }
    const change = writable ? ["/remove:d", EVERYONE] : ["/deny", `${EVERYONE}:(WD,AD)`];
    NodeChildProcess.execFileSync("icacls", [folder, ...change], { stdio: "ignore" });
  });
  return Effect.acquireUseRelease(
    setWritable(false),
    () => use,
    () => setWritable(true),
  );
};
