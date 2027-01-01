import {
  DndContext,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  closestCenter,
  useSensor,
  useSensors,
  type UniqueIdentifier,
} from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
} from "@dnd-kit/sortable";
import { useGT } from "gt-react";
import { PinIcon } from "lucide-react";
import {
  createContext,
  use,
  type ComponentProps,
  type ReactNode,
  type KeyboardEvent,
  type MouseEvent,
} from "react";
import type { ContextMenuSource } from "@heurel/contracts/ipc";

export interface ShelfItem {
  id: string;
  seed: string;
  title: string;
  pinned: boolean;
  book: ReactNode;
  options: ReactNode;
  menu: (position: { x: number; y: number }, source: ContextMenuSource) => void;
}

const DragButton = createContext<ComponentProps<"button"> | undefined>(undefined);
export function useVolumeDrag() {
  return use(DragButton);
}

export function LearnShelfDrag({
  items,
  disabled,
  onArrange,
  children,
}: {
  items: readonly ShelfItem[];
  disabled: boolean;
  onArrange: (keys: string[]) => void;
  children: ReactNode;
}) {
  const gt = useGT();
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 240, tolerance: 6 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
      keyboardCodes: { start: ["Space"], cancel: ["Escape"], end: ["Space", "Enter", "Tab"] },
    }),
  );
  const ids = items.map((item) => item.id);
  const index = (id: UniqueIdentifier) => ids.indexOf(String(id));
  const target = (from: UniqueIdentifier, to: UniqueIdentifier | undefined) => {
    const start = index(from);
    const end = to === undefined ? -1 : index(to);
    return end >= 0 && items[start]?.pinned === items[end]?.pinned ? end : start;
  };
  const describe = (from: UniqueIdentifier, to: UniqueIdentifier | undefined) => {
    const title = items[index(from)]?.title;
    return gt`${{ title }}, position ${{ position: target(from, to) + 1 }} of ${{ count: items.length }}.`;
  };
  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      accessibility={{
        screenReaderInstructions: {
          draggable: gt`Press Space to pick up. Use the arrow keys to move within the pinned or unpinned group, Space to drop, or Escape to cancel.`,
        },
        announcements: {
          onDragStart: ({ active }) => gt`Picked up ${{ title: items[index(active.id)]?.title }}.`,
          onDragOver: ({ active, over }) => describe(active.id, over?.id),
          onDragEnd: ({ active, over }) =>
            gt`Dropped ${{ position: describe(active.id, over?.id) }}`,
          onDragCancel: () => gt`Reordering cancelled.`,
        },
      }}
      onDragEnd={({ active, over }) => {
        const from = index(active.id),
          to = target(active.id, over?.id);
        if (disabled || from === to || from < 0) return;
        onArrange(Array.from(new Set(arrayMove([...items], from, to).map((item) => item.seed))));
      }}
    >
      <SortableContext items={ids} disabled={disabled || items.length < 2}>
        {children}
      </SortableContext>
    </DndContext>
  );
}

export function SortableVolume({
  item,
  width,
  compact = false,
  row = false,
}: {
  item: ShelfItem;
  width?: number | undefined;
  compact?: boolean;
  row?: boolean;
}) {
  const {
    setNodeRef,
    setActivatorNodeRef,
    attributes,
    listeners,
    transform,
    transition,
    isDragging,
    isSorting,
  } = useSortable({
    id: item.id,
    data: { pinned: item.pinned },
    transition: { duration: 230, easing: "cubic-bezier(.19,.8,.26,1)" },
  });
  const keyboardMenu = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
      event.preventDefault();
      event.stopPropagation();
      const rect = event.currentTarget.getBoundingClientRect();
      item.menu({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }, "keyboard");
    }
    if (isSorting && event.key.startsWith("Arrow")) event.preventDefault();
  };
  const contextMenu = (event: MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    if (!isSorting) item.menu({ x: event.clientX, y: event.clientY }, "mouse");
  };
  return (
    <div
      ref={setNodeRef}
      data-compact={compact || undefined}
      className={row ? "learn-course-row" : "learn-shelf-volume max-w-full"}
      data-lifted={isDragging || undefined}
      data-shifted={(!isDragging && isSorting && !!(transform?.x || transform?.y)) || undefined}
      onKeyDown={keyboardMenu}
      onContextMenu={contextMenu}
      style={{
        width,
        transform: transform ? `translate3d(${transform.x}px,${transform.y}px,0)` : undefined,
        transition: row
          ? transition
          : transition
            ? transition + ", rotate 210ms ease-out, translate 260ms cubic-bezier(.27,1.6,.4,1)"
            : undefined,
      }}
    >
      <DragButton
        value={listeners ? { ...attributes, ...listeners, ref: setActivatorNodeRef } : undefined}
      >
        {item.book}
      </DragButton>
      {item.pinned && (
        <PinIcon
          className={row ? "size-3 shrink-0 text-muted-foreground" : "learn-volume-pin"}
          aria-hidden="true"
        />
      )}
      <div className={row ? "learn-row-options" : "learn-volume-options"}>{item.options}</div>
    </div>
  );
}
