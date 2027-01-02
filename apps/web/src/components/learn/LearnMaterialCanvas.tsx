import { Toolbar } from "@base-ui/react/toolbar";
import { buildLearnShownLesson } from "@heurel/client-runtime/learn-simplified";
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
  BotIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CrosshairIcon,
  MessageSquarePlusIcon,
  PencilIcon,
  XIcon,
} from "lucide-react";
import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";

import { Alert, AlertAction, AlertDescription, AlertTitle } from "~/components/ui/alert";
import { Button } from "~/components/ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "~/components/ui/collapsible";
import { Input } from "~/components/ui/input";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "~/components/ui/menu";
import { Popover, PopoverPopup } from "~/components/ui/popover";
import { Textarea } from "~/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "~/components/ui/toggle-group";
import { resolveAssistantCitationRange } from "~/lib/assistantTextSelection";
import { useOwnerWindow } from "~/lib/ownerWindow";
import { cn } from "~/lib/utils";

import {
  LearnMarginNotes,
  LearnNoteComposer,
  type LearnNoteDraft,
  learnNoteDraftOf,
  LearnReattachBanner,
} from "./LearnMarginNotes";
import { LearnMarkdown } from "./LearnMarkdown";
import { LEARN_SOURCE_ATTRIBUTE, setNamedHighlights } from "./learnMaterialSelection";
import { parseLearnNodeHref } from "./learnPane.logic";
import { LearnSelectionActions } from "./LearnSelectionActions";
import {
  LearnSelectionAction,
  LearnSelectionToolbar,
  useLearnSelectionToolbar,
} from "./LearnSelectionToolbar";
import { renderLearnSimplifiedReference } from "./LearnSimplified";
import type { LearnNotes } from "./useLearnNotes";
import type { LearnSimplifier } from "./useLearnSimplifications";

const DRAFT_HIGHLIGHT_NAME = "heurel-learn-anchor-draft";
const PENDING_HIGHLIGHT_NAME = "heurel-learn-anchor-pending";
const ACTIVE_HIGHLIGHT_NAME = "heurel-learn-anchor-active";

type ProposalMode = "ai" | "answer" | "rewrite" | "insert" | "split";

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
  /** The learner's cards on this lesson, or null where a lesson cannot have any. */
  readonly notes?: LearnNotes | null;
  /** The simpler parts of this lesson, or null where a lesson cannot have any. */
  readonly simplifier?: LearnSimplifier | null;
  /** Whether the page has room for the cards beside the text. */
  readonly hasMargin?: boolean;
  /** The margin, once there is a card to put in it. */
  readonly rail?: HTMLElement | null;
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
  notes = null,
  simplifier = null,
  hasMargin = false,
  rail = null,
}: LearnMaterialCanvasProps) {
  const gt = useGT();
  const view = useOwnerWindow();
  const [viewport, setViewport] = useState<HTMLDivElement | null>(null);
  const sourceRef = useRef<HTMLDivElement>(null);
  const [noteDraft, setNoteDraft] = useState<LearnNoteDraft | null>(null);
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
  const lesson = simplifier?.lesson ?? buildLearnShownLesson(node.zoomContent.material, []);
  const quickReference =
    selectionEnabled && (node.hasSheet ?? false) && node.zoomContent.sheet.trim().length > 0
      ? node.zoomContent.sheet
      : null;

  // Clear selection/draft when switching node or zoom level.
  const scopeKey = `${node.courseId}:${node.slug}:${zoomLevel}`;
  const [prevScopeKey, setPrevScopeKey] = useState(scopeKey);
  if (prevScopeKey !== scopeKey) {
    setPrevScopeKey(scopeKey);
    setActiveDraft(null);
    setNoteDraft(null);
  }
  const toolbar = useLearnSelectionToolbar({
    viewport,
    enabled: selectionEnabled,
    lesson,
    scopeKey,
  });
  const { selection } = toolbar;
  const marginReview = notes?.review !== undefined;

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
    const disposePending = marginReview
      ? undefined
      : setNamedHighlights(PENDING_HIGHLIGHT_NAME, resolveRanges(node.pendingProposals));
    const disposeActive = setNamedHighlights(
      ACTIVE_HIGHLIGHT_NAME,
      resolveRanges(node.activePatches),
    );
    return () => {
      disposePending?.();
      disposeActive();
    };
  }, [
    selectionEnabled,
    marginReview,
    node.pendingProposals,
    node.activePatches,
    displayedMarkdown,
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- A switch of simplified text draws new nodes, which the ranges have to be found in again.
    lesson.marked,
  ]);

  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- highlights the active inline composer anchor with CSS.highlights
  useEffect(() => {
    if (!activeDraft) return;
    return setNamedHighlights(DRAFT_HIGHLIGHT_NAME, [activeDraft.range]);
  }, [activeDraft]);

  const dismissToolbar = toolbar.dismiss;

  const openNote = () => {
    const draft = selection === null ? null : learnNoteDraftOf(selection);
    if (draft === null || notes === null) return;
    view.getSelection()?.removeAllRanges();
    dismissToolbar();
    if (notes.reattachId === null) setNoteDraft(draft);
    else void notes.reattach(notes.reattachId, draft.anchor);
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
              <LearnMarkdown
                glossary={node.glossary}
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

      {notes?.reattachId ? <LearnReattachBanner notes={notes} /> : null}

      {editorial ? null : quickReferenceCard}

      <div ref={sourceRef} {...{ [LEARN_SOURCE_ATTRIBUTE]: node.slug }} className="min-w-0">
        {zoomLevel === "cue" ? (
          <div className="rounded-xl border border-border/80 bg-card/60 p-4">
            <div className="mb-1.5 text-2xs font-semibold tracking-wide text-muted-foreground uppercase">
              <T>Cue</T>
            </div>
            <LearnMarkdown
              text={displayedMarkdown}
              cwd={cwd}
              environmentId={environmentId ?? undefined}
              onOpenWorkspaceFile={onOpenWorkspaceFile}
              allowInteractiveHtml
              className="text-base leading-relaxed font-medium"
            />
          </div>
        ) : (
          <LearnMarkdown
            glossary={node.glossary}
            text={selectionEnabled ? lesson.marked : displayedMarkdown}
            renderReference={
              simplifier === null ? undefined : renderLearnSimplifiedReference(simplifier)
            }
            cwd={cwd}
            environmentId={environmentId ?? undefined}
            onOpenWorkspaceFile={onOpenWorkspaceFile}
            allowInteractiveHtml
            className={cn("learn-lesson-markdown", editorial && "learn-article-markdown")}
          />
        )}
      </div>

      {editorial ? quickReferenceCard : null}

      {notes !== null && selectionEnabled ? (
        <LearnMarginNotes
          root={viewport}
          notes={notes}
          lesson={lesson}
          rail={rail}
          cwd={cwd}
          environmentId={environmentId}
        />
      ) : null}
      {notes !== null && noteDraft !== null ? (
        <LearnNoteComposer
          draft={noteDraft}
          notes={notes}
          hasMargin={hasMargin}
          onClose={() => setNoteDraft(null)}
        />
      ) : null}

      {selection !== null && activeDraft === null && noteDraft === null ? (
        <LearnSelectionToolbar toolbar={toolbar}>
          {notes?.reattachId ? (
            <LearnSelectionAction disabled={selection.noteAnchor === null} onClick={openNote}>
              <CrosshairIcon aria-hidden="true" />
              <T>Attach here</T>
            </LearnSelectionAction>
          ) : reanchoringPatch !== null ? (
            <LearnSelectionAction
              disabled={!canProposePatch || !selection.editable}
              aria-label={gt`Re-anchor patch to selected text`}
              onClick={() => openInlineComposer("answer")}
            >
              <CrosshairIcon aria-hidden="true" />
              <T>Re-anchor here</T>
            </LearnSelectionAction>
          ) : (
            <>
              <LearnSelectionActions
                toolbar={toolbar}
                notes={notes}
                simplifier={simplifier}
                onOpenNote={openNote}
                onAskTutor={onAskTutor ? askTutor : undefined}
              />
              <Toolbar.Separator className="mx-0.5 h-4 w-px shrink-0 bg-border" />
              <LearnEditMenu
                disabled={!canProposePatch || !selection.editable}
                onRewrite={onRewriteSelection ? () => openInlineComposer("ai") : undefined}
                onEditText={() => openInlineComposer("rewrite")}
              />
            </>
          )}
        </LearnSelectionToolbar>
      ) : null}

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

/** Holds its own state, so a toolbar that is dismissed takes an open menu with it. */
function LearnEditMenu({
  disabled,
  onEditText,
  onRewrite,
}: {
  readonly disabled: boolean;
  readonly onRewrite: (() => void) | undefined;
  readonly onEditText: () => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Menu modal={false} open={open} onOpenChange={setOpen}>
      <MenuTrigger disabled={disabled} render={<LearnSelectionAction />}>
        <PencilIcon aria-hidden="true" />
        <T context="verb, opens a menu with ways to change the selected text">Edit</T>
        <ChevronDownIcon aria-hidden="true" />
      </MenuTrigger>
      <MenuPopup
        align="end"
        width="content"
        onKeyDown={(event) => {
          if (event.key !== "Escape") return;
          // Closes the menu and keeps the toolbar with the selected text.
          event.preventDefault();
          event.stopPropagation();
          setOpen(false);
        }}
      >
        {onRewrite ? (
          <MenuItem onClick={onRewrite}>
            <BotIcon aria-hidden="true" />
            <T>Rewrite with AI</T>
          </MenuItem>
        ) : null}
        <MenuItem onClick={onEditText}>
          <MessageSquarePlusIcon aria-hidden="true" />
          <T>Edit text directly</T>
        </MenuItem>
      </MenuPopup>
    </Menu>
  );
}
