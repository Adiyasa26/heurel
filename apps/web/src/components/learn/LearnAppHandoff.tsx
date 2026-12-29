import type { LearnNodeDocument } from "@heurel/contracts/learn";
import { resolveLearnAppHandoff } from "@heurel/shared/learnApps";
import { resolveLearnPracticeUrl } from "@heurel/shared/learnPracticeUrl";
import { T, useGT, Var } from "gt-react";
import {
  BookOpenIcon,
  DownloadIcon,
  ExternalLinkIcon,
  FolderOpenIcon,
  GlobeIcon,
} from "lucide-react";

import { Button } from "~/components/ui/button";
import { isElectron } from "~/env";
import { readLocalApi } from "~/localApi";
import { FigmaWorkspaceMap } from "./LearnFigmaHandoff";

import {
  hasLearnFileCheck,
  isLearnObservationCheck,
  hasLearnVisualPredicates,
} from "./learnHandsOn.logic";

function openOfficialPage(url: string) {
  const api = readLocalApi();
  if (api) {
    void api.shell.openExternal(url);
    return;
  }
  window.open(url, "_blank", "noopener,noreferrer");
}

/**
 * Opens the lesson's app on the vendor's own pages, browser first where the app runs there, and
 * says plainly what will count as evidence and what to do when the app can't be reached.
 */
export function LearnAppHandoff({
  node,
  targetApp,
  introduction = false,
  onPracticeHere,
}: {
  readonly node: LearnNodeDocument;
  readonly targetApp: string | undefined;
  readonly introduction?: boolean;
  readonly onPracticeHere?: ((url: string) => void) | undefined;
}) {
  const gt = useGT();
  const handoff = resolveLearnAppHandoff({ appId: node.target?.appId, appName: targetApp });
  const practiceUrl = resolveLearnPracticeUrl({
    practiceUrl: node.practiceUrl,
    target: node.target,
    targetApp,
  });
  if (handoff === undefined) {
    if (practiceUrl === undefined) return null;
    return (
      <div
        data-testid="learn-app-handoff"
        className="flex flex-wrap items-center gap-2 rounded-lg border border-border px-3 py-2.5"
      >
        {onPracticeHere ? (
          <Button
            size="xs"
            data-testid="learn-practice-here"
            onClick={() => onPracticeHere(practiceUrl)}
          >
            <GlobeIcon />
            <T>Practice here</T>
          </Button>
        ) : null}
        <Button
          size="xs"
          variant={onPracticeHere ? "outline" : "default"}
          data-testid="learn-app-handoff-web"
          onClick={() => openOfficialPage(practiceUrl)}
        >
          <ExternalLinkIcon />
          <T>Open in browser</T>
        </Button>
      </div>
    );
  }
  const app = handoff.fingerprint.displayName;
  const assignedSheet = /\.(?:csv|xlsx?|xlsm|ods)$/i.test(node.exercisePath ?? "");
  const browserFirst = handoff.webNewFileUrl !== undefined;
  const fileExport =
    hasLearnFileCheck(node) && handoff.gradableExports.length > 0
      ? handoff.gradableExports[0]
      : undefined;
  const observed = isLearnObservationCheck(node);
  const windowCheck = observed && hasLearnVisualPredicates(node);
  const tutorJudged = observed && !windowCheck;
  const firstStep = (node.prerequisites?.length ?? 0) === 0;
  const isFigma = handoff.appId === "figma";

  return (
    <div
      data-testid="learn-app-handoff"
      data-app={handoff.appId}
      className="flex flex-col gap-2 rounded-lg border border-border px-3 py-2.5"
    >
      {firstStep && isFigma ? (
        <p className="text-sm">
          <T>Sign in or create a free account. In Drafts, create a new Figma Design file.</T>
        </p>
      ) : null}
      {firstStep && isFigma ? (
        <details className="text-sm">
          <summary className="cursor-pointer py-1 font-medium">
            <T>Explore the Figma workspace</T>
          </summary>
          <FigmaWorkspaceMap />
        </details>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        {practiceUrl && onPracticeHere && !assignedSheet ? (
          <Button
            size="xs"
            variant={isFigma || browserFirst ? "outline" : "default"}
            data-testid="learn-practice-here"
            onClick={() => onPracticeHere(practiceUrl)}
          >
            <GlobeIcon />
            <T>Practice here</T>
          </Button>
        ) : null}
        {handoff.webNewFileUrl && !assignedSheet ? (
          <Button
            size="xs"
            data-testid="learn-app-handoff-web"
            onClick={() => openOfficialPage(handoff.webNewFileUrl!)}
          >
            <ExternalLinkIcon />
            {gt`New ${{ app }} file in browser`}
          </Button>
        ) : null}
        {handoff.webFilesUrl ? (
          <Button
            size="xs"
            variant="outline"
            onClick={() => openOfficialPage(handoff.webFilesUrl!)}
          >
            <FolderOpenIcon />
            <T>Your files</T>
          </Button>
        ) : null}
        {handoff.desktopDownloadUrl ? (
          <Button
            size="xs"
            variant={browserFirst ? "outline" : "default"}
            data-testid="learn-app-handoff-desktop"
            onClick={() => openOfficialPage(handoff.desktopDownloadUrl!)}
          >
            <DownloadIcon />
            {gt`Get ${{ app }} desktop`}
          </Button>
        ) : null}
        <Button size="xs" variant="ghost-muted" onClick={() => openOfficialPage(handoff.docsUrl)}>
          <BookOpenIcon />
          {gt({ context: "the app vendor's documentation" })`Official help`}
        </Button>
      </div>
      {!introduction ? (
        <p data-testid="learn-app-handoff-evidence" className="text-xs text-muted-foreground">
          {fileExport ? (
            <T>
              Counts when a check grades your saved file. In the browser, download it as{" "}
              <code>
                .<Var>{fileExport}</Var>
              </code>{" "}
              and use Check file.
            </T>
          ) : windowCheck ? (
            <T>
              Counts when the check reads <Var>{app}</Var>'s window on this computer through the
              Heurel desktop app. If it can't, the tutor judges a snap, which shows as tutor-judged.
            </T>
          ) : tutorJudged ? (
            <T>
              You choose a window to snap and the tutor judges it. That shows as tutor-judged, never
              as unaided mastery.
            </T>
          ) : !node.hasCheck ? (
            <T>Nothing here records progress: practice freely.</T>
          ) : (
            <T>Counts only when the lesson's check passes; opening the app records nothing.</T>
          )}
        </p>
      ) : null}
      {!introduction ? (
        <p data-testid="learn-app-handoff-fallback" className="text-xs text-muted-foreground">
          {!isElectron && (windowCheck || tutorJudged) ? (
            <T>
              Window checks and snaps need the Heurel desktop app. Here, follow the steps in{" "}
              <Var>{app}</Var> and ask the tutor when stuck.
            </T>
          ) : browserFirst && handoff.desktopDownloadUrl ? (
            <T>
              The browser and desktop app work alike, and Hands-On recognizes a <Var>{app}</Var> tab
              as well as the app.
            </T>
          ) : browserFirst ? (
            <T>Can't sign in? Read along and ask the tutor; nothing counts until a check passes.</T>
          ) : (
            <T>
              <Var>{app}</Var> runs on your computer only. Without it, read along and ask the tutor;
              nothing counts until a check passes.
            </T>
          )}
        </p>
      ) : null}
    </div>
  );
}
