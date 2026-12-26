export const HOST_CONTEXT_CHANGED_METHOD = "ui/notifications/host-context-changed";
export const OPEN_LINK_METHOD = "ui/open-link";
export const SIZE_CHANGED_METHOD = "ui/notifications/size-changed";
// Custom bridge forwards app shortcuts because focused frames otherwise capture them.
export const SHORTCUTS_METHOD = "heurel/notifications/shortcuts";
export const KEY_DOWN_METHOD = "heurel/notifications/keydown";
export const OPEN_IMAGE_METHOD = "heurel/notifications/open-image";

export const THEME_FRAGMENT_KEY = "heurel-theme";

export const CONTAIN_SCROLL_FRAGMENT_KEY = "heurel-contain-scroll";

export const INERT_LINKS_FRAGMENT_KEY = "heurel-inert-links";

export const FILE_PREVIEW_SCROLL_METHOD = "heurel/notifications/file-preview-scroll";
export const FILE_PREVIEW_RESTORE_SCROLL_METHOD = "heurel/file-preview/restore-scroll";
export const FILE_PREVIEW_SCROLL_RESTORED_METHOD =
  "heurel/notifications/file-preview-scroll-restored";
export const SELECTION_METHOD = "heurel/notifications/selection";
