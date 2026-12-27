import { renderLearnSourceLink } from "./LearnSourceLink";
import { buildLearnSelectionAnchor } from "@heurel/client-runtime/learn-selection";
import type { EnvironmentId } from "@heurel/contracts/baseSchemas";
import type {
  LearnNodeDocument,
  LearnPatchOp,
  LearnPatchRecord,
  LearnSelectionAnchor,
  LearnZoomLevel,
} from "@heurel/contracts/learn";
import { slugifyLearnName } from "@heurel/shared/learnTree";
import { T, useGT, Var } from "gt-react";
import {
  BookmarkIcon,
  ChevronRightIcon,
  CrosshairIcon,
  MessageCircleQuestionMarkIcon,
  MessageSquarePlusIcon,
  BotIcon,
  XIcon,
} from "lucide-react";
import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
} from "react";
import { createPortal } from "react-dom";

import ChatMarkdown from "~/components/ChatMarkdown";
import { Alert, AlertAction, AlertDescription, AlertTitle } from "~/components/ui/alert";
import { Button } from "~/components/ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "~/components/ui/collapsible";
import { Input } from "~/components/ui/input";
import { Popover, PopoverPopup } from "~/components/ui/popover";
import { usePortalContainer } from "~/components/ui/portal-container";
import { Textarea } from "~/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "~/components/ui/toggle-group";
import {
  createAssistantTextSelector,
  resolveAssistantCitationRange,
} from "~/lib/assistantTextSelection";
import { useOwnerWindow } from "~/lib/ownerWindow";
import {
  isSelectionRectVisible,
  observeSelectionActions,
  resolveSelectionToolbarMaxWidth,
  resolveSelectionToolbarPosition,
} from "~/lib/selectionActions";
import { cn } from "~/lib/utils";
import { mathWrapperOf } from "@heurel/shared/markdownClipboard";

import { parseLearnNodeHref } from "./learnPane.logic";

const LEARN_SOURCE_ATTRIBUTE = "data-learn-material-source";
const LEARN_SOURCE_SELECTOR = `[${LEARN_SOURCE_ATTRIBUTE}]`;
const DRAFT_HIGHLIGHT_NAME = "heurel-learn-anchor-draft";
const PENDING_HIGHLIGHT_NAME = "heurel-learn-anchor-pending";
const ACTIVE_HIGHLIGHT_NAME = "heurel-learn-anchor-active";

const CONTROL_SELECTOR = "button, input, textarea, select, [role=button], [contenteditable]";
const EXCLUDED_SELECTOR = `${CONTROL_SELECTOR}, [hidden], [aria-hidden=true], script, style, template, noscript, svg, [data-learn-interactive-html], iframe, .chat-markdown-codeblock-header, [data-markdown-alert-label]`;
const BLOCK_SELECTOR =
  "address, article, aside, blockquote, dd, div, dl, dt, figcaption, figure, footer, h1, h2, h3, h4, h5, h6, header, hr, li, main, nav, ol, p, pre, section, table, td, th, tr, ul";

type TextChunk = { readonly node: Text | Element; readonly start: number; readonly end: number };

interface CapturedLearnSelection {
  readonly source: HTMLElement;
  readonly range: Range;
  readonly anchor: LearnSelectionAnchor;
  /** False when the passage was not found in the Markdown, so it can be explained but not edited. */
  readonly editable: boolean;
  readonly placement: Pick<
    Parameters<typeof resolveSelectionToolbarPosition>[0],
    "bounds" | "selection" | "anchorLeft"
  >;
}

type ProposalMode = "ai" | "answer" | "rewrite" | "insert" | "split";

function excludedAncestor(node: Node): Element | null {
  const element = node.nodeType === 1 ? (node as Element) : node.parentElement;
  return element?.closest(EXCLUDED_SELECTOR) ?? null;
}

function isUnselectable(text: Text): boolean {
  const element = mathWrapperOf(text.parentElement) ?? text.parentElement;
  const view = element?.ownerDocument?.defaultView;
  return !!element && !!view && view.getComputedStyle(element).userSelect === "none";
}

function selectedTextBoundary(range: Range, node: Node, last: boolean): Text | null {
  if (!range.intersectsNode(node)) return null;
  if (node.nodeType === 3) {
    const text = node as Text;
    const start = node === range.startContainer ? range.startOffset : 0;
    const end = node === range.endContainer ? range.endOffset : text.length;
    return start < end && !isUnselectable(text) ? text : null;
  }
  for (
    let child = last ? node.lastChild : node.firstChild;
    child !== null;
    child = last ? child.previousSibling : child.nextSibling
  ) {
    const boundary = selectedTextBoundary(range, child, last);
    if (boundary !== null) return boundary;
  }
  return null;
}

function readMaterialSourceText(root: HTMLElement) {
  const parts: string[] = [];
  const chunks: TextChunk[] = [];
  let length = 0;
  let separator = false;

  const append = (node: Text | Element, text: string) => {
    if (separator && length > 0) {
      parts.push("\n");
      length += 1;
    }
    separator = false;
    chunks.push({ node, start: length, end: length + text.length });
    parts.push(text);
    length += text.length;
  };

  const visit = (node: Node) => {
    if (node.nodeType === 3) {
      const text = node as Text;
      if (text.length > 0) append(text, text.data);
      return;
    }
    if (node.nodeType !== 1) return;
    const element = node as Element;
    const sourceLabel = element.getAttribute("data-learn-source-label");
    if (sourceLabel !== null) {
      append(element, sourceLabel);
      return;
    }
    if (element.matches(EXCLUDED_SELECTOR)) return;
    const block = element.matches(BLOCK_SELECTOR);
    if (block || element.tagName === "BR") separator = true;
    if (element.matches("[data-markdown-math]")) {
      append(element, element.getAttribute("data-markdown-copy")?.trim() ?? "");
    } else {
      for (const child of element.childNodes) visit(child);
    }
    if (block) separator = true;
  };

  visit(root);
  return { text: parts.join(""), chunks };
}

function resolveHeadingPath(source: HTMLElement, range: Range): string | undefined {
  const headings = Array.from(source.querySelectorAll<HTMLElement>("h1, h2, h3, h4, h5, h6"));
  const trail: Array<{ readonly level: number; readonly text: string }> = [];
  for (const heading of headings) {
    const pos = heading.compareDocumentPosition(range.startContainer);
    const isBeforeOrContains =
      heading === range.startContainer ||
      (pos & Node.DOCUMENT_POSITION_FOLLOWING) !== 0 ||
      (pos & Node.DOCUMENT_POSITION_CONTAINED_BY) !== 0;
    if (!isBeforeOrContains) break;
    const level = Number.parseInt(heading.tagName.slice(1), 10);
    const text = readMaterialSourceText(heading).text.trim();
    if (!text) continue;
    while (trail.length > 0 && (trail.at(-1)?.level ?? 0) >= level) trail.pop();
    trail.push({ level, text });
  }
  return trail.length > 0 ? trail.map((item) => item.text).join(" > ") : undefined;
}

function captureLearnSelection(
  viewport: HTMLElement,
  selection: Selection | null,
  material: string,
): {
  readonly source: HTMLElement;
  readonly range: Range;
  readonly anchor: LearnSelectionAnchor;
  readonly editable: boolean;
} | null {
  if (selection === null || selection.isCollapsed || selection.rangeCount !== 1) return null;
  const range = selection.getRangeAt(0).cloneRange();
  const first = selectedTextBoundary(range, range.commonAncestorContainer, false);
  const last = selectedTextBoundary(range, range.commonAncestorContainer, true);
  if (first === null || last === null) return null;
  const source = first.parentElement?.closest<HTMLElement>(LEARN_SOURCE_SELECTOR);
  if (!source || !viewport.contains(source)) return null;

  const startFormula = mathWrapperOf(first.parentElement);
  const endFormula = mathWrapperOf(last.parentElement);
  if (startFormula) range.setStartBefore(startFormula);
  else range.setStart(first, first === range.startContainer ? range.startOffset : 0);
  if (endFormula) range.setEndAfter(endFormula);
  else range.setEnd(last, last === range.endContainer ? range.endOffset : last.length);

  if (
    range.collapsed ||
    !source.contains(range.startContainer) ||
    !source.contains(range.endContainer) ||
    excludedAncestor(range.startContainer) !== null ||
    excludedAncestor(range.endContainer) !== null
  ) {
    return null;
  }

  const stream = readMaterialSourceText(source);
  let rawStart: number | null = null;
  let rawEnd = 0;
  for (const chunk of stream.chunks) {
    if (!range.intersectsNode(chunk.node)) continue;
    const start = range.startContainer === chunk.node ? range.startOffset : 0;
    const end = range.endContainer === chunk.node ? range.endOffset : chunk.end - chunk.start;
    if (start === end) continue;
    rawStart ??= chunk.start + start;
    rawEnd = chunk.start + end;
  }
  if (rawStart === null) return null;

  const selector = createAssistantTextSelector(stream.text, rawStart, rawEnd);
  if (selector === null) return null;
  const headingPath = resolveHeadingPath(source, range);
  const placed = buildLearnSelectionAnchor(material, {
    text: stream.text,
    start: rawStart,
    end: rawEnd,
    headingPath,
  });
  const anchor = placed ?? {
    ...selector,
    ...(headingPath ? { headingPath: headingPath.slice(0, 512) } : {}),
  };
  return { source, range, anchor, editable: placed !== null };
}

function setNamedHighlights(name: string, ranges: ReadonlyArray<Range>): () => void {
  const registry = typeof CSS !== "undefined" ? CSS.highlights : undefined;
  if (!registry || typeof Highlight === "undefined") return () => undefined;
  if (ranges.length === 0) {
    registry.delete(name);
    return () => undefined;
  }
  const highlight = new Highlight(...ranges);
  registry.set(name, highlight);
  return () => {
    if (registry.get(name) === highlight) {
      registry.delete(name);
    }
  };
}

interface LearnMaterialCanvasProps {
  readonly node: LearnNodeDocument;
  readonly zoomLevel?: LearnZoomLevel;
  /** Whether an author-written sheet starts expanded above the material. */
  readonly defaultSheetOpen?: boolean;
  readonly cwd: string;
  readonly environmentId: EnvironmentId | null;
  readonly canProposePatch: boolean;
  readonly reanchoringPatch: LearnPatchRecord | null;
  readonly submittingProposal: boolean;
  readonly onCancelReanchor: () => void;
  readonly onSelectNode: (slug: string) => void;
  readonly onProposePatch: (input: {
    readonly op: LearnPatchOp;
    readonly anchor: LearnSelectionAnchor;
    readonly summary: string;
  }) => Promise<boolean>;
  readonly onReanchorPatch: (patchId: string, anchor: LearnSelectionAnchor) => Promise<boolean>;
  readonly onOpenWorkspaceFile?: ((relativePath: string, line?: number) => void) | undefined;
  readonly onRewriteSelection?:
    | ((anchor: LearnSelectionAnchor, instruction: string) => void)
    | undefined;
  readonly onAskTutor?: ((anchor: LearnSelectionAnchor) => void) | undefined;
  /** Sets the material as an editorial article: a reading measure with breakout figures. */
  readonly editorial?: boolean;
}

export function LearnMaterialCanvas({
  node,
  zoomLevel = "material",
  defaultSheetOpen = false,
  cwd,
  environmentId,
  canProposePatch,
  reanchoringPatch,
  submittingProposal,
  onCancelReanchor,
  onSelectNode,
  onProposePatch,
  onReanchorPatch,
  onOpenWorkspaceFile,
  onAskTutor,
  onRewriteSelection,
  editorial = false,
}: LearnMaterialCanvasProps) {
  const gt = useGT();
  const view = useOwnerWindow();
  const portalContainer = usePortalContainer();
  const [viewport, setViewport] = useState<HTMLDivElement | null>(null);
  const sourceRef = useRef<HTMLDivElement>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);
  const actionsRef = useRef<ReturnType<typeof observeSelectionActions> | null>(null);

  const [selection, setSelection] = useState<CapturedLearnSelection | null>(null);
  const [activeDraft, setActiveDraft] = useState<{
    readonly source: HTMLElement;
    readonly range: Range;
    readonly anchor: LearnSelectionAnchor;
  } | null>(null);

  const [proposalMode, setProposalMode] = useState<ProposalMode>("answer");
  const [bodyText, setBodyText] = useState("");
  const [insertPosition, setInsertPosition] = useState<"before" | "after">("after");
  const [splitTitle, setSplitTitle] = useState("");
  const [summaryText, setSummaryText] = useState("");

  const selectionEnabled = zoomLevel === "material";
  const displayedMarkdown = node.zoomContent[zoomLevel];
  const quickReference =
    selectionEnabled && (node.hasSheet ?? false) && node.zoomContent.sheet.trim().length > 0
      ? node.zoomContent.sheet
      : null;

  // Clear selection/draft when switching node or zoom level.
  const scopeKey = `${node.courseId}:${node.slug}:${zoomLevel}`;
  const [prevScopeKey, setPrevScopeKey] = useState(scopeKey);
  if (prevScopeKey !== scopeKey) {
    setPrevScopeKey(scopeKey);
    setSelection(null);
    setActiveDraft(null);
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

  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- subscribes to DOM text selection inside the rendered material viewport
  useEffect(() => {
    if (!viewport || !selectionEnabled) return;
    const clear = () => setSelection(null);
    const update = () => {
      const captured = captureLearnSelection(
        viewport,
        view.getSelection(),
        node.zoomContent.material,
      );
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
        source: captured.source,
        range: captured.range,
        anchor: captured.anchor,
        editable: captured.editable,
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
  }, [view, viewport, selectionEnabled, node.zoomContent.material]);

  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- registers CSS Custom Highlight ranges for anchored overlay patches
  useEffect(() => {
    const source = sourceRef.current;
    if (!source || !selectionEnabled || displayedMarkdown.length === 0) {
      setNamedHighlights(PENDING_HIGHLIGHT_NAME, []);
      setNamedHighlights(ACTIVE_HIGHLIGHT_NAME, []);
      return;
    }
    const resolveRanges = (patches: ReadonlyArray<LearnPatchRecord>) =>
      patches.flatMap((patch) => {
        if (!patch.anchor) return [];
        const range = resolveAssistantCitationRange(source, patch.anchor);
        return range ? [range] : [];
      });
    const disposePending = setNamedHighlights(
      PENDING_HIGHLIGHT_NAME,
      resolveRanges(node.pendingProposals),
    );
    const disposeActive = setNamedHighlights(
      ACTIVE_HIGHLIGHT_NAME,
      resolveRanges(node.activePatches),
    );
    return () => {
      disposePending();
      disposeActive();
    };
  }, [selectionEnabled, node.pendingProposals, node.activePatches, displayedMarkdown]);

  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- highlights the active inline composer anchor with CSS.highlights
  useEffect(() => {
    if (!activeDraft) return;
    return setNamedHighlights(DRAFT_HIGHLIGHT_NAME, [activeDraft.range]);
  }, [activeDraft]);

  const dismissToolbar = () => {
    actionsRef.current?.cancel();
    setSelection(null);
  };

  const openInlineComposer = (mode: ProposalMode) => {
    if (!selection) return;
    if (reanchoringPatch !== null) {
      const targetAnchor = selection.anchor;
      view.getSelection()?.removeAllRanges();
      dismissToolbar();
      void onReanchorPatch(reanchoringPatch.id, targetAnchor);
      return;
    }
    const draft = {
      source: selection.source,
      range: selection.range,
      anchor: selection.anchor,
    };
    view.getSelection()?.removeAllRanges();
    dismissToolbar();
    setProposalMode(mode);
    setBodyText(mode === "rewrite" ? draft.anchor.text.trim() : "");
    setInsertPosition("after");
    setSplitTitle("");
    setSummaryText("");
    setActiveDraft(draft);
  };

  const askTutor = () => {
    if (!selection || !onAskTutor) return;
    const { anchor } = selection;
    view.getSelection()?.removeAllRanges();
    dismissToolbar();
    onAskTutor(anchor);
  };

  const closeComposer = () => {
    setActiveDraft(null);
    setBodyText("");
    setSplitTitle("");
    setSummaryText("");
  };

  const handleModeChange = (values: string[]) => {
    const next = values[0] as ProposalMode | undefined;
    if (!next || next === proposalMode) return;
    setProposalMode(next);
    setBodyText(next === "rewrite" && activeDraft ? activeDraft.anchor.text.trim() : "");
  };

  const derivedSplitSlug = slugifyLearnName(splitTitle || bodyText.slice(0, 48));

  const canSubmit = (() => {
    if (!activeDraft || !canProposePatch || submittingProposal) return false;
    const trimmedBody = bodyText.trim();
    if (
      trimmedBody.length === 0 ||
      (proposalMode === "rewrite" && trimmedBody === activeDraft.anchor.text.trim())
    )
      return false;
    if (proposalMode === "split") {
      return splitTitle.trim().length > 0 && derivedSplitSlug.length > 0;
    }
    return true;
  })();

  const submitProposal = async () => {
    if (!activeDraft || !canSubmit) return;
    const trimmedBody = bodyText.trim();
    let op: LearnPatchOp;
    let defaultSummary: string;
    switch (proposalMode) {
      case "ai":
        onRewriteSelection?.(activeDraft.anchor, trimmedBody);
        closeComposer();
        return;
      case "answer":
        op = { op: "answer", explanation: trimmedBody };
        defaultSummary = gt`Add note on selected passage`;
        break;
      case "rewrite":
        op = { op: "rewrite", replacement: trimmedBody };
        defaultSummary = gt`Rewrite selected passage`;
        break;
      case "insert":
        op = { op: "insert", markdown: trimmedBody, position: insertPosition };
        defaultSummary =
          insertPosition === "before"
            ? gt`Insert note before passage`
            : gt`Insert note after passage`;
        break;
      case "split":
        op = {
          op: "split",
          childSlug: derivedSplitSlug,
          childTitle: splitTitle.trim(),
          childMaterial: trimmedBody,
        };
        defaultSummary = gt`Split into ${{ title: splitTitle.trim() }}`;
        break;
    }

    const ok = await onProposePatch({
      op,
      anchor: activeDraft.anchor,
      summary: summaryText.trim() || defaultSummary,
    });
    if (ok) {
      closeComposer();
    }
  };

  const handleLinkClickCapture = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
      return;
    }
    const target = event.target instanceof Element ? event.target : null;
    const anchor = target?.closest<HTMLAnchorElement>("a[href]");
    const slug = parseLearnNodeHref(anchor?.getAttribute("href"));
    if (slug !== null) {
      event.preventDefault();
      event.stopPropagation();
      onSelectNode(slug);
    }
  };

  const popupAnchor = activeDraft
    ? {
        contextElement: activeDraft.source,
        getBoundingClientRect: () => {
          const rects = activeDraft.range.getClientRects();
          const rect = rects.item(rects.length - 1) ?? activeDraft.range.getBoundingClientRect();
          const bounds = activeDraft.source.getBoundingClientRect();
          const left = Math.min(Math.max(rect.left, bounds.left), bounds.right);
          const right = Math.max(Math.min(rect.right, bounds.right), left);
          return new DOMRect(left, rect.top, right - left, rect.height);
        },
      }
    : undefined;

  const quickReferenceCard =
    quickReference === null ? null : (
      <div
        data-testid="learn-quick-reference"
        className="mx-auto w-full max-w-(--learn-measure) rounded-xl border border-border/80 bg-card/60"
      >
        <Collapsible
          // Each module starts at the depth's default, however the last one was left.
          key={`${node.courseId}:${node.slug}`}
          // An article's cheat sheet follows its explanation, folded away.
          defaultOpen={defaultSheetOpen && !editorial}
        >
          <CollapsibleTrigger className="group/quick-ref flex w-full items-center gap-2 rounded-xl px-3.5 py-2.5 text-left text-sm font-medium text-foreground outline-none hover:bg-control-hover focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset">
            <BookmarkIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1 truncate">
              <T>Quick reference</T>
            </span>
            <ChevronRightIcon
              aria-hidden="true"
              className="size-4 shrink-0 text-muted-foreground transition-transform group-data-panel-open/quick-ref:rotate-90"
            />
          </CollapsibleTrigger>
          <CollapsiblePanel animate={false}>
            <div className="border-t border-border/70 px-4 pt-3 pb-3.5">
              <ChatMarkdown
                renderFragmentLink={renderLearnSourceLink}
                text={quickReference}
                cwd={cwd}
                environmentId={environmentId ?? undefined}
                onOpenWorkspaceFile={onOpenWorkspaceFile}
                allowInteractiveHtml
                className="learn-lesson-markdown"
              />
            </div>
          </CollapsiblePanel>
        </Collapsible>
      </div>
    );

  return (
    <div
      ref={setViewport}
      className="relative flex flex-col gap-3"
      onClickCapture={handleLinkClickCapture}
    >
      {reanchoringPatch !== null ? (
        <Alert variant="info" className="mx-auto w-full max-w-(--learn-measure)">
          <CrosshairIcon />
          <AlertTitle>
            <T>
              Re-anchoring: <Var>{reanchoringPatch.summary}</Var>
            </T>
          </AlertTitle>
          <AlertDescription>
            {selectionEnabled ? (
              <T>Highlight the updated passage in Material below to re-attach this patch.</T>
            ) : (
              <T>Switch to Material zoom to select a passage for re-anchoring.</T>
            )}
          </AlertDescription>
          <AlertAction>
            <Button size="xs" variant="outline" onClick={onCancelReanchor}>
              <XIcon />
              <T>Cancel</T>
            </Button>
          </AlertAction>
        </Alert>
      ) : null}

      {editorial ? null : quickReferenceCard}

      <div ref={sourceRef} {...{ [LEARN_SOURCE_ATTRIBUTE]: node.slug }} className="min-w-0">
        {zoomLevel === "cue" ? (
          <div className="rounded-xl border border-border/80 bg-card/60 p-4">
            <div className="mb-1.5 text-2xs font-semibold tracking-wide text-muted-foreground uppercase">
              <T>Cue</T>
            </div>
            <ChatMarkdown
              renderFragmentLink={renderLearnSourceLink}
              text={displayedMarkdown}
              cwd={cwd}
              environmentId={environmentId ?? undefined}
              onOpenWorkspaceFile={onOpenWorkspaceFile}
              allowInteractiveHtml
              className="text-base leading-relaxed font-medium"
            />
          </div>
        ) : (
          <ChatMarkdown
            renderFragmentLink={renderLearnSourceLink}
            text={displayedMarkdown}
            cwd={cwd}
            environmentId={environmentId ?? undefined}
            onOpenWorkspaceFile={onOpenWorkspaceFile}
            allowInteractiveHtml
            className={cn("learn-lesson-markdown", editorial && "learn-article-markdown")}
          />
        )}
      </div>

      {editorial ? quickReferenceCard : null}

      {selection !== null && activeDraft === null
        ? createPortal(
            <div
              ref={toolbarRef}
              role="toolbar"
              aria-label={gt`Selection actions`}
              className="fixed z-50 flex flex-wrap gap-0.5 rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-lg"
              onPointerDown={(event) => event.preventDefault()}
              onKeyDown={(event) => {
                event.stopPropagation();
                if (event.key === "Escape" && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  dismissToolbar();
                }
              }}
            >
              {reanchoringPatch !== null ? (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={!canProposePatch || !selection.editable}
                  aria-label={gt`Re-anchor patch to selected text`}
                  onClick={() => openInlineComposer("answer")}
                >
                  <CrosshairIcon aria-hidden="true" />
                  <T>Re-anchor here</T>
                </Button>
              ) : (
                <>
                  {onAskTutor ? (
                    <Button type="button" size="sm" variant="ghost" onClick={askTutor}>
                      <MessageCircleQuestionMarkIcon aria-hidden="true" />
                      <T>Explain this</T>
                    </Button>
                  ) : null}
                  {onRewriteSelection ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={!canProposePatch || !selection.editable}
                      onClick={() => openInlineComposer("ai")}
                    >
                      <BotIcon aria-hidden="true" />
                      <T>Rewrite with AI</T>
                    </Button>
                  ) : null}
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={!canProposePatch || !selection.editable}
                    onClick={() => openInlineComposer("rewrite")}
                  >
                    <MessageSquarePlusIcon aria-hidden="true" />
                    <T>Edit text directly</T>
                  </Button>
                </>
              )}
            </div>,
            portalContainer ?? view.document.body,
          )
        : null}

      {activeDraft !== null ? (
        <Popover
          open
          onOpenChange={(open) => {
            if (!open) closeComposer();
          }}
        >
          <PopoverPopup
            side="bottom"
            align="start"
            anchor={popupAnchor}
            aria-label={
              proposalMode === "ai" ? gt`Rewrite with AI` : gt`Propose inline overlay patch`
            }
            width="lg"
            padding="compact"
            onPointerDown={(event) => event.stopPropagation()}
          >
            <div
              className="flex flex-col gap-2.5"
              onKeyDown={(event) => {
                event.stopPropagation();
                if (event.key === "Escape" && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  closeComposer();
                }
              }}
            >
              <div className="flex items-center justify-between gap-2">
                {proposalMode === "ai" ? (
                  <strong>
                    <T>Rewrite with AI</T>
                  </strong>
                ) : (
                  <ToggleGroup
                    value={[proposalMode]}
                    onValueChange={handleModeChange}
                    aria-label={gt`Proposal type`}
                  >
                    <ToggleGroupItem value="answer">
                      <T>Ask / Note</T>
                    </ToggleGroupItem>
                    <ToggleGroupItem value="rewrite">
                      <T>Edit text directly</T>
                    </ToggleGroupItem>
                    <ToggleGroupItem value="insert">
                      <T>Insert</T>
                    </ToggleGroupItem>
                    <ToggleGroupItem value="split">
                      <T>Split</T>
                    </ToggleGroupItem>
                  </ToggleGroup>
                )}
              </div>

              <blockquote className="line-clamp-2 border-l-2 border-primary/40 pl-2 text-xs text-muted-foreground">
                “{activeDraft.anchor.text}”
              </blockquote>

              {proposalMode === "insert" ? (
                <div className="flex items-center gap-2">
                  <span className="text-xs text-muted-foreground">
                    <T>Position</T>
                  </span>
                  <ToggleGroup
                    value={[insertPosition]}
                    onValueChange={(values) => {
                      const next = values[0];
                      if (next === "before" || next === "after") setInsertPosition(next);
                    }}
                  >
                    <ToggleGroupItem value="after">
                      <T>After</T>
                    </ToggleGroupItem>
                    <ToggleGroupItem value="before">
                      <T>Before</T>
                    </ToggleGroupItem>
                  </ToggleGroup>
                </div>
              ) : null}

              {proposalMode === "split" ? (
                <div className="flex flex-col gap-1">
                  <Input
                    size="compact"
                    aria-label={gt`Child node title`}
                    placeholder={gt`Child node title (e.g. Exhaustiveness checks)`}
                    value={splitTitle}
                    onChange={(event) => setSplitTitle(event.currentTarget.value)}
                  />
                  {derivedSplitSlug ? (
                    <span className="font-mono text-2xs text-muted-foreground">
                      #learn/{derivedSplitSlug}
                    </span>
                  ) : null}
                </div>
              ) : null}

              <Textarea
                size="sm"
                rows={3}
                aria-label={proposalMode === "ai" ? gt`Rewrite instructions` : gt`Proposal content`}
                placeholder={
                  proposalMode === "ai"
                    ? gt`Make this clearer with a concrete example`
                    : proposalMode === "answer"
                      ? gt`Write an explanation, clarification, or answer for this passage...`
                      : proposalMode === "rewrite"
                        ? gt`Write the clearer replacement wording...`
                        : proposalMode === "insert"
                          ? gt`Write markdown to insert beside this passage...`
                          : gt`Write the child node material...`
                }
                value={bodyText}
                onChange={(event) => setBodyText(event.currentTarget.value)}
              />

              {proposalMode !== "ai" ? (
                <Input
                  size="compact"
                  aria-label={gt`Proposal summary`}
                  placeholder={gt`Short summary (optional)`}
                  value={summaryText}
                  onChange={(event) => setSummaryText(event.currentTarget.value)}
                />
              ) : null}

              <div className="flex items-center justify-end gap-1.5">
                <Button size="xs" variant="outline" onClick={closeComposer}>
                  <T>Cancel</T>
                </Button>
                <Button
                  size="xs"
                  variant="default"
                  disabled={!canSubmit}
                  onClick={() => void submitProposal()}
                >
                  {proposalMode === "ai" ? <T>Rewrite with AI</T> : <T>Propose</T>}
                </Button>
              </div>
            </div>
          </PopoverPopup>
        </Popover>
      ) : null}
    </div>
  );
}
