import type { LearnShownPart } from "@heurel/client-runtime/learn-selection";
import {
  findLearnSimplifyTarget,
  type LearnShownLesson,
  toLearnSourceAnchor,
  toLearnSourceRange,
} from "@heurel/client-runtime/learn-simplified";
import type { LearnSimplifiedQuote } from "@heurel/contracts/learn";
import { Toolbar } from "@base-ui/react/toolbar";
import { useGT } from "gt-react";
import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";

import { Button } from "~/components/ui/button";
import { PortalContainerContext, usePortalContainer } from "~/components/ui/portal-container";
import { useOwnerWindow } from "~/lib/ownerWindow";
import {
  isSelectionRectVisible,
  observeSelectionActions,
  resolveSelectionToolbarMaxWidth,
  resolveSelectionToolbarPosition,
} from "~/lib/selectionActions";

import { captureLearnSelection, type LearnMaterialSelection } from "./learnMaterialSelection";

/** A selection with its anchors in the lesson's own text, also where a simpler text is shown. */
interface LearnLessonSelection extends LearnMaterialSelection {
  /** The simplified words that were selected. */
  readonly simplified?: LearnSimplifiedQuote | undefined;
  /** What "Simpler" would rewrite, or null when it cannot. */
  readonly simplify: ReturnType<typeof findLearnSimplifyTarget>;
}

function toLessonSelection(
  captured: LearnMaterialSelection,
  lesson: LearnShownLesson,
  within: LearnShownPart | undefined,
): LearnLessonSelection {
  if (captured.noteAnchor === null) return { ...captured, simplify: null };
  const { anchor, simplified } = toLearnSourceAnchor(lesson, captured.noteAnchor);
  return {
    ...captured,
    // The tutor explains the words on the page. An edit is for the lesson's own text only.
    ...(simplified === undefined ? {} : { editable: false }),
    ...(captured.editable && simplified === undefined ? { anchor } : {}),
    noteAnchor: anchor,
    simplified,
    simplify: findLearnSimplifyTarget(
      lesson,
      anchor,
      within === undefined ? undefined : toLearnSourceRange(lesson, within),
    ),
  };
}

interface PlacedLearnSelection extends LearnLessonSelection {
  readonly placement: Pick<
    Parameters<typeof resolveSelectionToolbarPosition>[0],
    "bounds" | "selection" | "anchorLeft"
  >;
}

export interface LearnSelectionToolbarState {
  readonly selection: PlacedLearnSelection | null;
  readonly toolbarRef: RefObject<HTMLDivElement | null>;
  /** Hides the actions and leaves the selected text as it is. */
  readonly dismiss: () => void;
}

/** Follows the text selected in the lesson material that `viewport` shows. */
export function useLearnSelectionToolbar({
  enabled,
  lesson,
  partOf,
  scopeKey,
  viewport,
}: {
  readonly viewport: HTMLElement | null;
  readonly enabled: boolean;
  readonly lesson: LearnShownLesson;
  /** The part of the shown text that a source element has, when that is not all of it. */
  readonly partOf?: ((source: HTMLElement) => LearnShownPart | undefined) | undefined;
  /** A selection made under one key is gone under the next. */
  readonly scopeKey: string;
}): LearnSelectionToolbarState {
  const view = useOwnerWindow();
  const toolbarRef = useRef<HTMLDivElement>(null);
  const actionsRef = useRef<ReturnType<typeof observeSelectionActions> | null>(null);
  const [selection, setSelection] = useState<PlacedLearnSelection | null>(null);
  const [prevScopeKey, setPrevScopeKey] = useState(scopeKey);
  if (prevScopeKey !== scopeKey) {
    setPrevScopeKey(scopeKey);
    setSelection(null);
  }

  const handleToolbarTab = useEffectEvent((event: KeyboardEvent) => {
    const toolbar = toolbarRef.current;
    if (
      !toolbar ||
      event.isComposing ||
      event.defaultPrevented ||
      toolbar.contains(event.target as Node) ||
      event.key !== "Tab" ||
      event.shiftKey ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey
    ) {
      return;
    }
    const action = toolbar.querySelector<HTMLButtonElement>("button:enabled");
    if (!action) return;
    event.preventDefault();
    event.stopPropagation();
    action.focus({ preventScroll: true });
  });

  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- measures the toolbar DOM node and places it beside the selection before paint, as the chat's selection actions do
  useLayoutEffect(() => {
    const toolbar = toolbarRef.current;
    if (!toolbar || !selection) return;
    const space = { width: view.innerWidth, height: view.innerHeight };
    toolbar.style.left = "0px";
    toolbar.style.maxWidth = `${resolveSelectionToolbarMaxWidth({ bounds: selection.placement.bounds, viewport: space })}px`;
    const position = resolveSelectionToolbarPosition({
      ...selection.placement,
      size: { width: toolbar.offsetWidth, height: toolbar.offsetHeight },
      viewport: space,
    });
    toolbar.style.left = `${position.x}px`;
    toolbar.style.top = `${position.y}px`;
  });

  const capture = useEffectEvent((within: HTMLElement) => {
    const captured = captureLearnSelection(within, view.getSelection(), lesson.shown, partOf);
    return captured && toLessonSelection(captured, lesson, partOf?.(captured.source));
  });

  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- subscribes to DOM text selection inside the rendered material viewport
  useEffect(() => {
    if (!viewport || !enabled) return;
    const clear = () => setSelection(null);
    const update = () => {
      const captured = capture(viewport);
      if (!captured) {
        clear();
        return;
      }
      const rect = captured.range.getBoundingClientRect();
      const viewportRect = viewport.getBoundingClientRect();
      if (!isSelectionRectVisible(rect, [viewportRect])) {
        clear();
        return;
      }
      setSelection({
        ...captured,
        placement: {
          bounds: viewportRect,
          selection: rect,
          // The article's own edge, so every selection in it shows the actions in one column.
          anchorLeft: captured.source.getBoundingClientRect().left,
        },
      });
    };

    const actions = observeSelectionActions({
      element: viewport,
      getActionElement: () => toolbarRef.current,
      restoreAfterScroll: true,
      onSelection: update,
      onDismiss: clear,
    });
    actionsRef.current = actions;
    view.document.addEventListener("keydown", handleToolbarTab, true);
    view.document.addEventListener("selectionchange", actions.selectionChanged);
    return () => {
      view.document.removeEventListener("keydown", handleToolbarTab, true);
      view.document.removeEventListener("selectionchange", actions.selectionChanged);
      actions.dispose();
      actionsRef.current = null;
    };
  }, [view, viewport, enabled]);

  return {
    selection,
    toolbarRef,
    dismiss: () => {
      actionsRef.current?.cancel();
      setSelection(null);
    },
  };
}

export function LearnSelectionToolbar({
  children,
  toolbar,
}: {
  readonly toolbar: LearnSelectionToolbarState;
  readonly children: ReactNode;
}) {
  const gt = useGT();
  const view = useOwnerWindow();
  const portalContainer = usePortalContainer();
  const [menus, setMenus] = useState<HTMLDivElement | null>(null);
  return createPortal(
    <Toolbar.Root
      ref={toolbar.toolbarRef}
      aria-label={gt`Selection actions`}
      className="fixed z-50 flex flex-wrap items-center gap-0.5 rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-lg"
      // Keeps the text selected. On pointerdown it would also stop the mousedown that opens a menu.
      onMouseDown={(event) => event.preventDefault()}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === "Escape" && !event.nativeEvent.isComposing) {
          event.preventDefault();
          toolbar.dismiss();
        }
      }}
    >
      <PortalContainerContext value={menus ?? undefined}>{children}</PortalContainerContext>
      {/* A press or focus outside the toolbar dismisses it, so its menus open inside it. */}
      <div ref={setMenus} className="contents" />
    </Toolbar.Root>,
    portalContainer ?? view.document.body,
  );
}

export function LearnSelectionAction({ disabled, ...props }: ComponentProps<typeof Button>) {
  return (
    <Toolbar.Button
      disabled={disabled}
      focusableWhenDisabled={false}
      render={<Button type="button" size="sm-touch" variant="ghost" {...props} />}
    />
  );
}
