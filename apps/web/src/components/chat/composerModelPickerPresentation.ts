import { createContext, use } from "react";

/**
 * How a composer inside this tree opens its model picker: the desktop popover, or a full-surface
 * sheet for hosts too small for it, such as the floating tutor. Kept apart from the sheet so a
 * host can provide it without loading the chat.
 */
export type ComposerModelPickerPresentation =
  | { readonly mode: "popover" }
  | { readonly mode: "sheet"; readonly portalContainer: HTMLElement | null };

export const ComposerModelPickerSheetContext = createContext<ComposerModelPickerPresentation>({
  mode: "popover",
});

export function useComposerModelPickerPresentation(): ComposerModelPickerPresentation {
  return use(ComposerModelPickerSheetContext);
}
