import * as Schema from "effect/Schema";
import { type PointerEvent, type ReactNode, useId, useRef, useState } from "react";
import { useLocalStorage } from "~/hooks/useLocalStorage";

const PULL_PX = 26;
const PEEK_PX = 27;

/**
 * One drawer of the sidebar's chest, seen from straight above: its contents, then the top edge of
 * its front. Closed, it still reaches past the drawer over it, so a little of what it holds shows.
 */
export function LearnDrawer({
  name,
  label,
  count,
  level,
  activeId,
  searching,
  children,
}: {
  name: string;
  label: string;
  count: number;
  /** 0 for the top drawer. */
  level: number;
  activeId: string | undefined;
  searching: boolean;
  children: ReactNode;
}) {
  const id = useId();
  const [expanded, setExpanded] = useLocalStorage(
    `learn.box.${name}.expanded`,
    true,
    Schema.Boolean,
  );
  // An empty drawer starts closed without changing how the learner left it.
  const [emptyOpen, setEmptyOpen] = useState(false);
  const [closedFor, setClosedFor] = useState<string>();
  const found = searching && count > 0;
  const open =
    found || (count > 0 ? expanded || (!!activeId && activeId !== closedFor) : emptyOpen);
  const toggle = () => {
    if (count > 0) setExpanded(!open);
    else setEmptyOpen(!open);
    setClosedFor(open ? activeId : undefined);
  };

  const well = useRef<HTMLDivElement>(null);
  const contents = useRef<HTMLDivElement>(null);
  const pull = useRef<{ from: number; height: number; max: number; by: number } | null>(null);
  const pulled = useRef(false);
  const grab = (event: PointerEvent<HTMLButtonElement>) => {
    pulled.current = false;
    // On touch the same gesture scrolls the sidebar, so a tap opens the drawer there.
    if (event.pointerType === "touch" || event.button !== 0) return;
    if (!well.current || !contents.current) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    pull.current = {
      from: event.clientY,
      height: well.current.offsetHeight,
      max: contents.current.offsetHeight + 8,
      by: 0,
    };
  };
  const drag = (event: PointerEvent) => {
    const box = well.current;
    const inside = contents.current;
    if (!pull.current || !box || !inside) return;
    pull.current.by = event.clientY - pull.current.from;
    if (!pulled.current && Math.abs(pull.current.by) < 4) return;
    pulled.current = true;
    const { height, max, by } = pull.current;
    const next = Math.max(PEEK_PX, Math.min(max, height + by));
    box.style.transition = "none";
    box.style.height = `${next}px`;
    if (!open) return;
    // Lets go of the scroll position bit by bit, so a long list slides under instead of jumping.
    inside.style.transition = "none";
    inside.style.overflowY = "hidden";
    inside.style.flexShrink = String(Math.min(1, (next - PEEK_PX) / (height - PEEK_PX)));
  };
  const drop = () => {
    const by = pull.current?.by ?? 0;
    pull.current = null;
    if (!pulled.current) return;
    well.current?.removeAttribute("style");
    contents.current?.removeAttribute("style");
    if (open ? by < -PULL_PX : by > PULL_PX) toggle();
  };

  return (
    <section
      className="learn-drawer"
      data-open={open}
      data-level={level}
      aria-labelledby={`${id}-label`}
    >
      <div ref={well} id={id} className="learn-drawer-well" inert={!open}>
        <div ref={contents} className="learn-drawer-contents">
          {children}
        </div>
      </div>
      <h2 className="learn-drawer-front surface-grain">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={id}
          disabled={found}
          onPointerDown={grab}
          onPointerMove={drag}
          onPointerUp={drop}
          onPointerCancel={drop}
          onClick={() => {
            if (!pulled.current) toggle();
            pulled.current = false;
          }}
        >
          <span id={`${id}-label`} className="learn-drawer-label surface-grain">
            {label}
            {count > 0 && <span>{count}</span>}
          </span>
          <span aria-hidden="true" className="learn-drawer-knob" />
        </button>
      </h2>
    </section>
  );
}
