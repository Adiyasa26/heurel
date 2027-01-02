import { useGT } from "gt-react";
import { ChevronDownIcon, ChevronRightIcon, ChevronUpIcon } from "lucide-react";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";

import { Button } from "../ui/button";

export function LearnCourseMessages({
  children,
  lesson,
}: {
  children: ReactNode;
  lesson?: boolean;
}) {
  const gt = useGT();
  const host = useRef<HTMLDivElement>(null);
  const [count, setCount] = useState(0);
  const [index, setIndex] = useState(0);
  const [folded, setFolded] = useState(false);
  const current = Math.min(index, Math.max(0, count - 1));
  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- banners decide independently when they have a message, including after async checks
  useLayoutEffect(() => {
    const root = host.current;
    if (!root) return;
    const sync = (records: ReadonlyArray<MutationRecord> = []) => {
      const items = Array.from(root.children);
      setCount(items.length);
      setIndex((at) => Math.min(at, Math.max(0, items.length - 1)));
      if (items.length === 0) setFolded(false);
      items.forEach((item, i) => {
        if (item instanceof HTMLElement) item.hidden = i !== Math.min(current, items.length - 1);
      });
      // An error must not wait behind another message.
      const added = records.flatMap((record) => Array.from(record.addedNodes));
      const alert = items.findIndex(
        (item) => added.includes(item) && item.getAttribute("role") === "alert",
      );
      if (alert < 0) return;
      setIndex(alert);
      setFolded(false);
    };
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(root, { childList: true });
    return () => observer.disconnect();
  }, [current]);
  return (
    <div
      className={`learn-home-panel absolute ${lesson ? "bottom-4" : "top-[max(48px,3rem)] max-[889px]:top-[max(92px,6rem)]"} left-1/2 z-10 max-h-[50dvh] w-[min(36rem,95%)] -translate-x-1/2 overflow-auto data-folded:w-auto [&:has(>div:only-child:empty)]:hidden`}
      data-folded={folded || undefined}
    >
      {count > 0 && (
        <div className="flex items-center justify-end gap-1 px-2 text-xs">
          {folded
            ? gt`Messages: ${{ count }}`
            : count > 1 && gt`${{ number: current + 1 }} of ${{ count }}`}
          {!folded && count > 1 && (
            <Button
              variant="ghost-muted"
              size="icon-xs"
              aria-label={gt`Next message`}
              onClick={() => setIndex((current + 1) % count)}
            >
              <ChevronRightIcon className="rtl:rotate-180" />
            </Button>
          )}
          <Button
            variant="ghost-muted"
            size="icon-xs"
            aria-expanded={!folded}
            aria-label={folded ? gt`Show messages` : gt`Hide messages`}
            onClick={() => setFolded(!folded)}
          >
            {folded ? <ChevronDownIcon /> : <ChevronUpIcon />}
          </Button>
        </div>
      )}
      <div ref={host} hidden={folded} className="[&>[hidden]]:hidden!">
        {children}
      </div>
    </div>
  );
}
