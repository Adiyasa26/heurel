import { T, useGT } from "gt-react";
import {
  ActivityIcon,
  FilesIcon,
  FolderOpenIcon,
  GlobeIcon,
  GraduationCapIcon,
  LayersIcon,
  ListChecksIcon,
  MessagesSquareIcon,
  PlusIcon,
  SquareTerminalIcon,
} from "lucide-react";
import { useEffect, useEffectEvent, useState } from "react";
import { Button } from "~/components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuShortcut, MenuTrigger } from "~/components/ui/menu";
import type { LearnSurface } from "~/learnStudioStore";
import { isEditableFocused } from "~/lib/editableFocus";
import { surfaceShortcutKey } from "~/lib/surfaceShortcutKey";

export function useLearnSurfaces() {
  const gt = useGT();
  return {
    tutor: { title: gt`Tutor chat`, icon: GraduationCapIcon, key: "C" },
    list: { title: gt`Conversations`, icon: MessagesSquareIcon, key: "O" },
    cards: { title: gt`Your cards`, icon: LayersIcon, key: "R" },
    material: { title: gt`Your material`, icon: FolderOpenIcon, key: "M" },
    files: { title: gt`Files`, icon: FilesIcon, key: "F" },
    browser: { title: gt`Browser`, icon: GlobeIcon, key: "B" },
    terminal: { title: gt`Terminal`, icon: SquareTerminalIcon, key: "T" },
    planning: { title: gt`Course planning`, icon: ListChecksIcon, key: "P" },
    activity: { title: gt`Creation activity`, icon: ActivityIcon, key: "A" },
  };
}

export type LearnAction = LearnSurface | "terminal" | "tutor";
export function LearnSurfacePicker({
  actions,
  choose,
  menu = false,
}: {
  actions: readonly (ReturnType<typeof useLearnSurfaces>[LearnAction] & {
    id: LearnAction;
    disabled: boolean;
  })[];
  choose: (id: LearnAction) => void;
  menu?: boolean;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const keyDown = useEffectEvent((event: KeyboardEvent) => {
    if (
      event.defaultPrevented ||
      event.metaKey ||
      event.ctrlKey ||
      event.altKey ||
      event.isComposing ||
      isEditableFocused(event.target)
    )
      return;
    if (
      !menu &&
      (document.querySelector(
        "[role=menu],[role=alertdialog],[role=dialog]:not(#learn-panel-body)",
      ) ||
        // The map, the lesson and the left panel have letters of their own.
        (event.target instanceof Element &&
          event.target !== document.body &&
          !event.target.closest('[data-testid="learn-threads-sidebar"],[data-right-panel-toggle]')))
    )
      return;
    const action = actions.find((item) => item.key.toLowerCase() === surfaceShortcutKey(event));
    if (!action || action.disabled) return;
    event.preventDefault();
    event.stopPropagation();
    setOpen(false);
    choose(action.id);
  });
  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- bind surface letters while the picker is visible
  useEffect(() => {
    if (menu && !open) return;
    const listener = (event: KeyboardEvent) => keyDown(event);
    window.addEventListener("keydown", listener, true);
    return () => window.removeEventListener("keydown", listener, true);
  }, [menu, open]);
  if (menu)
    return (
      <Menu open={open} onOpenChange={setOpen}>
        <MenuTrigger
          render={
            <Button
              size="icon-xs"
              variant="ghost-muted"
              aria-label={gt`Add panel surface`}
              data-learn-add-surface=""
              className="shrink-0 [-webkit-app-region:no-drag]"
            />
          }
        >
          <PlusIcon />
        </MenuTrigger>
        <MenuPopup align="start" className="w-54">
          {actions.map(({ id, icon: Icon, title, key, disabled }) => (
            <MenuItem key={id} disabled={disabled} onClick={() => choose(id)}>
              <Icon />
              {title}
              <MenuShortcut>{key}</MenuShortcut>
            </MenuItem>
          ))}
        </MenuPopup>
      </Menu>
    );
  return (
    <div className="grid min-h-0 flex-1 place-items-center overflow-auto scrollbar-gutter-both p-6">
      <div className="w-full max-w-80">
        <h2 className="mb-3 text-center text-sm font-medium">
          <T>Open a surface</T>
        </h2>
        {actions.map(({ id, icon: Icon, title, key, disabled }) => (
          <button
            key={id}
            type="button"
            disabled={disabled}
            aria-keyshortcuts={key}
            onClick={() => choose(id)}
            className="mt-0.5 flex min-h-8 w-full cursor-pointer items-center gap-2.5 rounded-sm px-2.5 text-start text-sm enabled:hover:bg-control-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:cursor-default disabled:text-muted-foreground disabled:opacity-60"
          >
            <Icon className="size-4 shrink-0 text-muted-foreground" />
            <span className="flex-1">{title}</span>
            <kbd className="grid size-5 place-items-center rounded-xs bg-foreground/7 font-sans text-xs font-medium text-muted-foreground">
              {key}
            </kbd>
          </button>
        ))}
      </div>
    </div>
  );
}
