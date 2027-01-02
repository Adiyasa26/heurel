import { useDeferredValue, useEffect, useRef, useState, type ReactNode, type Ref } from "react";
import { SidebarThreadUndoNotice } from "../sidebar/SidebarThreadUndoNotice";
import { isElectron } from "~/env";
import { useStableCallback } from "~/hooks/useStableCallback";
import { isEditableFocused } from "~/lib/editableFocus";
import { isAppModalPage } from "../sidebar/mainAppLocation";
import { useRouter } from "@tanstack/react-router";
import type { LearnHomeTab } from "./useLearnHomeLists";

export function LearnShell({
  left,
  middle,
  middleRef,
  corner,
  panelOpen = false,
  children,
}: {
  readonly left: ReactNode;
  readonly middle?: ReactNode;
  readonly middleRef?: Ref<HTMLDivElement>;
  readonly corner: ReactNode;
  readonly panelOpen?: boolean;
  readonly children?: ReactNode;
}) {
  return (
    <div data-slot="learn-home" className="relative isolate flex min-h-0 flex-1 overflow-clip">
      <div
        className="learn-shell"
        data-desktop={isElectron || undefined}
        data-panel-open={panelOpen || undefined}
      >
        {isElectron && (
          <div className="drag-region pointer-events-auto absolute inset-x-0 top-0 h-(--workspace-topbar-height)" />
        )}
        <div data-home-cover="" className="learn-left">
          {left}
        </div>
        <div ref={middleRef} data-home-cover="" className="learn-middle">
          {middle}
        </div>
        <div data-home-cover="" className="learn-corner">
          {corner}
        </div>
      </div>
      <div className="learn-home-panel pointer-events-auto absolute bottom-3 left-1/2 z-30 -translate-x-1/2 px-2 py-1 empty:hidden [-webkit-app-region:no-drag]">
        <SidebarThreadUndoNotice placement="topbar" />
      </div>
      {children}
    </div>
  );
}

const sessionKey = "heurel:learn:panel";
function readPanel() {
  try {
    return sessionStorage.getItem(sessionKey) === "open";
  } catch {
    return false;
  }
}

/** `page` says what is on screen: another course or draft ends a search and closes an open list. */
export function useLearnPanel(page: string | null) {
  const router = useRouter();
  const [open, setOpen] = useState(readPanel);
  const [text, setQuery] = useState("");
  const query = useDeferredValue(text);
  const [tab, setTab] = useState<LearnHomeTab | null>(null);
  const [idea, setIdea] = useState<string | null>(null);
  const [isLinking, setLinking] = useState(false);
  const [isSearching, setSearching] = useState(false);
  const [shown, setShown] = useState(page);
  const origin = useRef<HTMLElement | null>(null);
  const trigger = useRef<HTMLElement | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const show = () => {
    if (open) return;
    origin.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setOpen(true);
    try {
      sessionStorage.setItem(sessionKey, "open");
    } catch {
      /* Storage can be disabled. */
    }
  };
  const choose = (next: LearnHomeTab | null) => {
    if (next) {
      trigger.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
      show();
      setQuery("");
    } else trigger.current?.focus();
    setTab(next);
    setIdea(null);
    setLinking(false);
  };
  const linkLessons = () => {
    choose("ideas");
    setLinking(true);
  };
  const clear = () => {
    setQuery("");
    setTab(null);
    setIdea(null);
    setLinking(false);
    setSearching(false);
  };
  if (shown !== page) {
    setShown(page);
    clear();
  }
  const toggle = useStableCallback(() => {
    if (!open) {
      show();
      if (document.activeElement === document.body) input.current?.focus();
      return;
    }
    clear();
    setOpen(false);
    try {
      sessionStorage.removeItem(sessionKey);
    } catch {
      /* Storage can be disabled. */
    }
    const previous = origin.current;
    // A course's title takes the search field's place again, so the field cannot keep the focus.
    const field = page === null ? input.current : null;
    const back =
      previous?.isConnected &&
      previous !== document.body &&
      (previous !== input.current || previous === field)
        ? previous
        : (field ??
          document.querySelector<HTMLElement>('button[aria-controls="learn-panel-body"]'));
    back?.focus({ preventScroll: true });
  });
  const escape = useStableCallback((event: KeyboardEvent) => {
    if (
      !open ||
      event.key !== "Escape" ||
      event.defaultPrevented ||
      event.isComposing ||
      isAppModalPage(router.state.location.pathname)
    )
      return;
    if (
      event.target instanceof Element &&
      event.target !== document.body &&
      !event.target.closest('[data-slot="learn-home"],.learn-shell')
    )
      return;
    // The right sidebar, the terminal and what the learner types into go first, unless this panel has the focus.
    if (
      !(event.target instanceof Element && event.target.closest(".learn-left")) &&
      (isEditableFocused(event.target) ||
        (event.target instanceof Element && event.target.closest("[data-learn-note-edit]")) ||
        // An open card takes no Escape from the top bars.
        (!(event.target instanceof Element && event.target.closest(".learn-shell")) &&
          document.querySelector("[data-passage-open]")) ||
        document.querySelector('[data-testid="learn-threads-sidebar"]'))
    )
      return;
    if (
      document.querySelector(
        '[role="dialog"]:not(#learn-panel-body),[role="alertdialog"],[role="menu"],[data-lifted=true]',
      )
    )
      return;
    event.preventDefault();
    if (text) {
      setQuery("");
      input.current?.focus();
    } else if (tab) choose(null);
    else toggle();
  });
  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- the shortcut, native menu and palette toggle the mounted panel
  useEffect(() => {
    window.addEventListener("heurel:toggle-learn-panel", toggle);
    window.addEventListener("keydown", escape, true);
    return () => {
      window.removeEventListener("heurel:toggle-learn-panel", toggle);
      window.removeEventListener("keydown", escape, true);
    };
  }, [toggle, escape]);
  return {
    open,
    text,
    query: text ? query : "",
    tab,
    idea,
    setIdea,
    choose,
    isLinking,
    linkLessons,
    isSearching,
    setSearching,
    toggle,
    show,
    input,
    search: (text: string) => {
      show();
      setQuery(text);
    },
  };
}
export type LearnPanelState = ReturnType<typeof useLearnPanel>;
