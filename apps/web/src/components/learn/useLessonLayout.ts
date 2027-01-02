import { useLayoutEffect, useState, type RefObject } from "react";
import { observeResize } from "~/lib/observeResize";
import { isEditableFocused } from "~/lib/editableFocus";

export function lessonSidebarOverlays(windowWidth: number, sidebar: number, pane: number) {
  return sidebar > 0 && (windowWidth < 1220 || (pane > 0 && windowWidth - sidebar - pane < 520));
}

export function lessonLayout(
  windowWidth: number,
  sidebar: number,
  pane: number,
  corner: number,
  rem: number,
  maxWidth: number,
) {
  const overlay = lessonSidebarOverlays(windowWidth, sidebar, pane);
  const docked = sidebar > 0 && !overlay;
  const available = windowWidth - pane - (docked ? sidebar : 0);
  const small = windowWidth < 768;
  const end = docked || pane > 0 ? available - 20 : available - corner - 10;
  let width = Math.min(maxWidth, available - 326);
  let left = Math.max(Math.round((available - width) / 2), 310);
  const measure = () => Math.min(36 * rem, width - 40);
  if (left + (width + measure()) / 2 > end) width = Math.floor(end + 20 - left);
  // Step-by-step pages fill their whole width, and need 784 px for two columns.
  const fills = maxWidth > 704;
  const centered = small || width < (fills ? 784 : 520);
  if (centered) {
    const gutter = small ? 0 : pane ? Math.min(40, Math.max(0, available - 520)) : 40;
    width = Math.max(0, Math.min(maxWidth, available - gutter));
    left = Math.round((available - width) / 2);
  }
  const hideLeft = centered && left + (fills ? 20 : (width - measure()) / 2) < 306;
  const hideCorner =
    centered && !sidebar && left + (width + measure()) / 2 > available + pane - corner - 6;
  return {
    overlay,
    left,
    width,
    hideLeft,
    hideCorner,
    rail: !pane && !small && !overlay && available >= left + width + 312,
  };
}

// Keep the same word in place across a reflow, even inside a long paragraph.
function readingLine(page: HTMLElement, viewport: HTMLElement) {
  if (!viewport.scrollTop) return;
  const box = page.getBoundingClientRect();
  const y = viewport.getBoundingClientRect().top + Math.min(160, viewport.clientHeight / 3);
  const caret = page.ownerDocument.caretPositionFromPoint?.(box.left + box.width / 2, y);
  if (!caret || !page.contains(caret.offsetNode)) return;
  const range = page.ownerDocument.createRange();
  range.setStart(caret.offsetNode, caret.offset);
  const before = range.getBoundingClientRect().top;
  return () => {
    viewport.scrollTop += range.getBoundingClientRect().top - before;
  };
}

export function useLessonLayout(
  ref: RefObject<HTMLDivElement | null>,
  sidebarOpen: boolean,
  overlay: boolean,
  maxWidth: number,
  onPaneWidth?: (width: number) => void,
) {
  const [rail, setRail] = useState(false);
  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- flex panes resize independently of React, and the floating controls follow the scroll direction
  useLayoutEffect(() => {
    const page = ref.current;
    const viewport = page?.closest<HTMLElement>('[data-slot="scroll-area-viewport"]');
    const reader = page?.closest<HTMLElement>('[data-slot="learn-reader"]');
    if (!page || !viewport || !reader) return;
    const shell = reader
      .closest('[data-slot="learn-home"]')
      ?.querySelector<HTMLElement>(".learn-shell");
    const corner = shell?.querySelector<HTMLElement>(".learn-corner");
    const row = reader.parentElement!;
    const view = page.ownerDocument.defaultView!;
    let last = viewport.scrollTop;
    const update = () => {
      const available = reader.clientWidth;
      if (!available) return;
      const pane = Math.max(0, row.clientWidth - available);
      onPaneWidth?.(pane);
      const sidebar = sidebarOpen ? Math.max(0, view.innerWidth - row.clientWidth) : 0;
      const w = available + pane + sidebar;
      // The open tutor replaces Ask Tutor. Keep the width of the closed corner for each label size.
      const compact = w < 1184;
      const slot = compact ? "lessonCompactCorner" : "lessonCorner";
      if (shell && corner && !sidebarOpen) shell.dataset[slot] = String(corner.offsetWidth);
      const rem = parseFloat(view.getComputedStyle(page.ownerDocument.documentElement).fontSize);
      const closedCorner =
        Number(shell?.dataset[slot]) || (corner?.offsetWidth ?? 0) + (compact ? 4 : 4.75 * rem);
      const plan = lessonLayout(w, sidebar, pane, closedCorner, rem, maxWidth);
      const top =
        plan.hideLeft || plan.hideCorner ? (corner?.offsetHeight ?? 40) + (w < 768 ? 10 : 14) : 24;
      if (page.style.width !== plan.width + "px" || page.style.paddingTop !== top + "px") {
        const restore = readingLine(page, viewport);
        page.style.width = plan.width + "px";
        page.style.paddingTop = top + "px";
        restore?.();
        last = viewport.scrollTop;
      }
      page.style.marginLeft = plan.left + "px";
      shell?.toggleAttribute("data-hide-left", plan.hideLeft);
      shell?.toggleAttribute("data-hide-corner", !sidebarOpen && plan.hideCorner);
      setRail(plan.rail && !overlay);
    };
    update();
    const stop = observeResize([reader, row, ...(corner ? [corner] : [])], update);
    const controller = new AbortController();
    const { signal } = controller;
    const reveal = () => shell?.removeAttribute("data-reading");
    viewport.addEventListener(
      "scroll",
      () => {
        const top = viewport.scrollTop;
        if (top < last || top < 8) reveal();
        else if (top > last) shell?.setAttribute("data-reading", "");
        last = top;
      },
      { passive: true, signal },
    );
    view.addEventListener(
      "pointermove",
      (e) => {
        if (e.clientY < 10) reveal();
      },
      { signal, passive: true },
    );
    view.addEventListener(
      "keydown",
      (event) => {
        if (
          isEditableFocused(event.target) ||
          event.isComposing ||
          ["ArrowDown", "PageDown", "End"].includes(event.key) ||
          (event.key === " " && !event.shiftKey)
        )
          return;
        reveal();
      },
      { signal, capture: true },
    );
    return () => {
      stop();
      controller.abort();
      reveal();
      shell?.removeAttribute("data-hide-left");
      shell?.removeAttribute("data-hide-corner");
    };
  }, [ref, sidebarOpen, overlay, maxWidth, onPaneWidth]);
  return rail;
}
