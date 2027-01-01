import { useGT } from "gt-react";
import { ChevronRightIcon } from "lucide-react";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";

import { Button } from "../ui/button";

export function LearnCourseMessages({ children }: { children: ReactNode }) {
  const gt = useGT();
  const host = useRef<HTMLDivElement>(null);
  const [count, setCount] = useState(0);
  const [index, setIndex] = useState(0);
  const current = Math.min(index, Math.max(0, count - 1));
  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- banners decide independently when they have a message, including after async checks
  useLayoutEffect(() => {
    const root = host.current;
    if (!root) return;
    const sync = () => {
      const items = Array.from(root.children);
      setCount(items.length);
      items.forEach((item, i) => {
        if (item instanceof HTMLElement) item.hidden = i !== Math.min(current, items.length - 1);
      });
    };
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(root, { childList: true });
    return () => observer.disconnect();
  }, [current]);
  return (
    <div className="learn-home-panel absolute top-[max(48px,3rem)] left-1/2 z-10 max-h-[50dvh] w-[min(36rem,95%)] -translate-x-1/2 overflow-auto max-[889px]:top-[max(92px,6rem)] [&:has(>div:only-child:empty)]:hidden">
      {count > 1 && (
        <div className="flex items-center justify-end gap-1 px-2 text-xs">
          {gt`${{ number: current + 1 }} of ${{ count }}`}
          <Button
            variant="ghost-muted"
            size="icon-xs"
            aria-label={gt`Next message`}
            onClick={() => setIndex((current + 1) % count)}
          >
            <ChevronRightIcon />
          </Button>
        </div>
      )}
      <div ref={host} className="[&>[hidden]]:hidden!">
        {children}
      </div>
    </div>
  );
}
