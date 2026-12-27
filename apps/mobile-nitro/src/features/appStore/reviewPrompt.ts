import { createReviewPrompt, HAS_STORE_LISTING } from "@heurel/client-runtime/app-store";

import { heurelPlatform } from "../../platform/native.ts";
import {
  preferencesLoadedAtom,
  readPreferences,
  savePreferences,
} from "../../state/preferences.ts";
import { appAtomRegistry } from "../../state/registry.ts";

export const reviewPrompt = createReviewPrompt({
  load: () =>
    HAS_STORE_LISTING && appAtomRegistry.get(preferencesLoadedAtom)
      ? readPreferences().reviewPrompt
      : undefined,
  save: (history) => void savePreferences({ reviewPrompt: history }),
  requestReview: () => heurelPlatform().requestReview(),
});
