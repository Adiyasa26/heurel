import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useStableCallback } from "~/hooks/useStableCallback";
import { useGT } from "gt-react";
import { Popover, PopoverPopup } from "~/components/ui/popover";
import { useMediaQuery } from "~/hooks/useMediaQuery";
import { observeResize } from "~/lib/observeResize";

// Highlights leave Markdown and text selection intact. Each gets a keyboard target at its first line.
export function LearnPassageControls({
  root,
  ranges,
  activeId,
  onActivate,
  inline,
  renderCard,
}: {
  readonly root: HTMLElement | null;
  readonly ranges: ReadonlyMap<string, Range>;
  readonly activeId: string | null;
  readonly onActivate: (id: string | null) => void;
  readonly inline: boolean;
  readonly renderCard: (id: string, close: () => void) => ReactNode;
}) {
  const gt = useGT();
  const small = useMediaQuery("(max-width: 767px)");
  const [hover, setHover] = useState<string | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const keys = useRef<HTMLDivElement>(null);
  const opener = useRef<{ readonly id: string; readonly key: HTMLElement } | null>(null);
  const pinned = activeId !== null && ranges.has(activeId);
  const id = pinned ? activeId : hover;
  const range = id === null ? undefined : ranges.get(id);
  const close = () => {
    setHover(null);
    onActivate(null);
    opener.current?.key.focus({ preventScroll: true });
    opener.current = null;
  };
  const closeCard = useStableCallback(close);
  const cancel = () => {
    window.clearTimeout(timer.current);
    timer.current = undefined;
  };
  const leave = () => {
    cancel();
    timer.current = window.setTimeout(() => setHover(null), 220);
  };
  const hit = useEffectEvent((event: MouseEvent) => {
    if (
      !(event.target instanceof Element) ||
      event.target.closest("a,button,input,textarea,[role=button]")
    )
      return;
    const clicking = event.type === "click";
    if (!clicking && (inline || small || pinned)) return;
    if (root?.ownerDocument.getSelection()?.isCollapsed === false) return;
    const found = [...ranges].findLast(([, r]) =>
      Array.from(r.getClientRects()).some(
        (rect) =>
          event.clientX >= rect.left &&
          event.clientX <= rect.right &&
          event.clientY >= rect.top &&
          event.clientY <= rect.bottom,
      ),
    );
    if (!found) {
      if (clicking && inline && pinned) close();
      if (hover && timer.current === undefined) leave();
      return;
    }
    cancel();
    if (clicking) {
      opener.current = null;
      setHover(null);
      onActivate(found[0]);
    } else setHover(found[0]);
  });
  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- a keyboard-opened margin card lives in another DOM subtree
  useLayoutEffect(() => {
    if (opener.current?.id !== activeId) opener.current = null;
    if (!inline || !activeId || !opener.current || !root) return;
    const reader = root.closest('[data-slot="learn-reader"]');
    const card = reader?.querySelector<HTMLElement>(
      `[data-learn-note-card="${CSS.escape(activeId)}"],[data-learn-proposal-id="${CSS.escape(activeId)}"]`,
    );
    const target = card?.hasAttribute("data-learn-proposal-id")
      ? card
      : card?.querySelector<HTMLElement>("button:enabled");
    target?.focus({ preventScroll: true });
  }, [activeId, inline, root]);
  const escape = useEffectEvent((event: KeyboardEvent) => {
    if (event.altKey || event.metaKey || event.ctrlKey || event.shiftKey || event.isComposing)
      return;
    if (
      event.target instanceof Element &&
      event.target.closest(
        ".learn-shell,[data-testid=learn-threads-sidebar],[data-learn-note-edit]",
      )
    )
      return;
    if (
      event.key !== "Escape" ||
      !id ||
      event.defaultPrevented ||
      small ||
      event.target instanceof HTMLTextAreaElement
    )
      return;
    if (
      inline &&
      event.target instanceof Element &&
      event.target.closest('[role="dialog"],[role="menu"],[role="alertdialog"]')
    )
      return;
    event.preventDefault();
    event.stopPropagation();
    close();
  });
  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- CSS highlights have no DOM node on which to listen for pointer events
  useEffect(() => {
    if (!root || !ranges.size) return;
    const controller = new AbortController();
    const { signal } = controller;
    const view = root.ownerDocument.defaultView!;
    let frame = 0;
    let latest: MouseEvent;
    const stop = () => {
      view.cancelAnimationFrame(frame);
      frame = 0;
    };
    root.addEventListener(
      "click",
      (event) => {
        stop();
        hit(event);
      },
      { signal },
    );
    root.addEventListener(
      "mousemove",
      (event) => {
        latest = event;
        if (!frame)
          frame = view.requestAnimationFrame(() => {
            frame = 0;
            hit(latest);
          });
      },
      { signal },
    );
    root.addEventListener(
      "mouseleave",
      () => {
        stop();
        leave();
      },
      { signal },
    );
    root.ownerDocument.addEventListener("keydown", escape, { signal, capture: true });
    return () => {
      controller.abort();
      stop();
      cancel();
    };
  }, [root, ranges.size, leave, cancel]);
  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- place focus rings over the reflowed Markdown without intercepting selection
  useLayoutEffect(() => {
    const host = keys.current;
    if (!host || !root || !ranges.size) return;
    const place = () => {
      const origin = host.getBoundingClientRect();
      const positions = Array.from(
        host.querySelectorAll<HTMLElement>("[data-passage-key]"),
        (key) => ({
          key,
          rect: ranges.get(key.dataset.passageKey!)?.getClientRects()[0],
        }),
      );
      for (const { key, rect } of positions) {
        key.hidden = !rect;
        if (!rect) continue;
        key.style.left = rect.left - origin.left + "px";
        key.style.top = rect.top - origin.top + "px";
        key.style.width = rect.width + "px";
        key.style.height = rect.height + "px";
      }
    };
    place();
    return observeResize(root, place);
  }, [ranges, root]);
  return (
    <>
      <div
        data-passage-open={id && !small ? "" : undefined}
        ref={keys}
        className="pointer-events-none absolute inset-0"
      >
        {[...ranges].map(([key, passage]) => (
          <button
            type="button"
            className="absolute rounded-sm focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            key={key}
            data-passage-key={key}
            aria-label={gt`Open card for ${{ passage: passage.toString().slice(0, 100) }}`}
            onClick={(event) => {
              opener.current = { id: key, key: event.currentTarget };
              onActivate(key);
            }}
          />
        ))}
      </div>
      {!inline && !small && root && range && id && (
        <Popover
          open
          onOpenChange={(open) => {
            if (!open) close();
          }}
        >
          <PopoverPopup
            padding="none"
            width="md"
            initialFocus={() =>
              pinned &&
              (root.ownerDocument.querySelector<HTMLElement>(
                `[data-slot="popover-popup"] [data-learn-proposal-id="${CSS.escape(id)}"]`,
              ) ??
                true)
            }
            finalFocus={false}
            anchor={{
              contextElement: root,
              getBoundingClientRect: () => range.getBoundingClientRect(),
            }}
            onMouseEnter={cancel}
            onMouseLeave={leave}
            onPointerDown={() => onActivate(id)}
            onFocus={() => onActivate(id)}
          >
            {renderCard(id, closeCard)}
          </PopoverPopup>
        </Popover>
      )}
    </>
  );
}
