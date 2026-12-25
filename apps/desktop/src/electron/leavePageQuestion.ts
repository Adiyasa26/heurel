import * as Effect from "effect/Effect";

import type * as Electron from "electron";
import { msg } from "gt-i18n";

import { m } from "../i18n/messages.ts";
import * as ElectronDialog from "./ElectronDialog.ts";

/**
 * Asks whether to leave a page whose `beforeunload` blocks it. Electron drops the unload unless
 * `will-prevent-unload` prevents the default before it returns, so the box is synchronous.
 */
export const askToLeavePage = Effect.fn("desktop.electron.askToLeavePage")(
  function* (window: Electron.BrowserWindow | undefined, platform: NodeJS.Platform) {
    const electronDialog = yield* ElectronDialog.ElectronDialog;
    const response = yield* electronDialog.showMessageBoxSync(
      {
        type: "question",
        buttons: [
          m(msg({ context: "button, leaves a page with unsaved changes" })`Leave`),
          m(msg({ context: "button, stays on a page with unsaved changes" })`Stay`),
        ],
        defaultId: 0,
        cancelId: 1,
        message: m(msg("Leave this page?")),
        detail: m(msg("Changes you made may not be saved.")),
      },
      // A box owned by the window took no mouse input on Windows.
      platform === "win32" ? undefined : window,
    );
    return response === 0;
  },
  Effect.orElseSucceed(() => false),
);
