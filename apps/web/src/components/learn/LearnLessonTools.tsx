import type { EnvironmentId } from "@heurel/contracts/baseSchemas";
import { PROVIDER_SEND_TURN_MAX_IMAGE_BYTES } from "@heurel/contracts/chatAttachment";
import type { LearnNodeDocument } from "@heurel/contracts/learn";
import { resolveLearnNodeKind } from "@heurel/shared/learnTree";
import { T, useGT } from "gt-react";
import { CameraIcon, ImagePlusIcon } from "lucide-react";
import { useRef, useState } from "react";

import type { ComposerImageAttachment } from "~/composerDraftStore";
import { Button } from "~/components/ui/button";
import { canSnapWindow } from "~/lib/browserCapabilities";
import { randomUUID } from "~/lib/utils";

import { LearnAppHandoff } from "./LearnAppHandoff";
import { uploadLearnSnapImage } from "./learnSeedSnap.logic";
import { LEARN_SNAP_PROMPTS } from "./learnTutor.logic";
import { snapBrowserWindow } from "./learnWindowSnap";
import type { LearnTutorController } from "./useLearnTutor";

const loadImageCompression = () => import("~/lib/imageCompression");

interface LessonToolsProps {
  readonly inReader?: boolean;
  readonly node: LearnNodeDocument;
  readonly courseTargetApp: string | undefined;
  readonly environmentId: EnvironmentId | null;
  readonly tutor: LearnTutorController;
  readonly onOpenTutor: () => void;
  readonly onPracticeHere?: ((url: string) => void) | undefined;
  readonly readLearnContext:
    | (() => Parameters<LearnTutorController["sendToTutor"]>[0]["learnContext"])
    | undefined;
}

export function LearnLessonTools(props: LessonToolsProps) {
  const { node, courseTargetApp, environmentId, tutor, onPracticeHere } = props;
  const kind = resolveLearnNodeKind(node);
  if (kind === "quiz" || node.status === "locked") return null;
  const app = node.targetApp ?? courseTargetApp;
  const first = (node.prerequisites?.length ?? 0) === 0;
  const offerHelp =
    tutor.canUseTutor && node.target?.surface !== "concept" && (app || node.target?.appId);
  const showHandoff =
    kind === "hands-on"
      ? !props.inReader && (node.practiceUrl !== undefined || node.target?.surface !== "concept")
      : node.practiceUrl !== undefined || (node.target?.surface !== "concept" && first);
  return (
    <div className="mx-auto flex w-full max-w-(--learn-measure) flex-col gap-2 empty:hidden">
      {showHandoff ? (
        <LearnAppHandoff
          node={node}
          targetApp={app}
          introduction={kind !== "hands-on"}
          onPracticeHere={onPracticeHere}
        />
      ) : null}
      {offerHelp && environmentId !== null ? (
        <ScreenHelp {...props} environmentId={environmentId} />
      ) : null}
    </div>
  );
}

function ScreenHelp({
  node,
  environmentId,
  tutor,
  onOpenTutor,
  readLearnContext,
}: LessonToolsProps & { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const picker = useRef<HTMLInputElement>(null);
  const [image, setImage] = useState<ComposerImageAttachment | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const prepareScreenshot = async (file?: File) => {
    setBusy(true);
    setError(null);
    try {
      if (!file) {
        const snap = await snapBrowserWindow();
        if (snap.kind === "cancelled") return;
        if (snap.kind !== "captured") {
          setError(
            snap.kind === "error" ? snap.message : gt`This browser cannot capture a window here.`,
          );
          return;
        }
        file = snap.file;
      }
      const { prepareImageForAttachment, readFileAsDataUrl } = await loadImageCompression();
      const prepared = await prepareImageForAttachment(file, PROVIDER_SEND_TURN_MAX_IMAGE_BYTES);
      if (!prepared.ok) {
        setError(gt`Choose a smaller screenshot in PNG or JPEG format.`);
        return;
      }
      const source = prepared.file;
      const previewUrl = await readFileAsDataUrl(source);
      setImage({
        type: "image",
        id: randomUUID(),
        name: source.name,
        mimeType: source.type,
        sizeBytes: source.size,
        file: source,
        previewUrl,
      });
    } catch {
      setError(gt`Could not read the screenshot. Try another image.`);
    }
  };

  const selectImage = (file?: File) => prepareScreenshot(file).finally(() => setBusy(false));
  const send = async () => {
    if (!image) return;
    setBusy(true);
    setError(null);
    const attachments = await uploadLearnSnapImage(environmentId, image).catch(() => null);
    const sent = attachments?.length
      ? await tutor
          .sendToTutor({
            attachments,
            prompt: LEARN_SNAP_PROMPTS.nudge,
            titleSeed: node.title,
            learnContext: readLearnContext?.() ?? null,
          })
          .catch(() => null)
      : null;
    setBusy(false);
    if (sent === null) {
      setError(gt`Could not send the screenshot. Try again.`);
      return;
    }
    setImage(null);
    onOpenTutor();
  };

  return (
    <details className="text-sm">
      <summary className="w-fit cursor-pointer py-1 font-medium">
        <T>My screen looks different</T>
      </summary>
      <div className="grid gap-2 rounded-lg border border-border p-3">
        <p className="text-xs text-muted-foreground">
          <T>Review one screenshot before sending it to your tutor for help with the next step.</T>
        </p>
        <input
          ref={picker}
          hidden
          type="file"
          accept="image/png,image/jpeg,image/webp"
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = "";
            if (file) void selectImage(file);
          }}
        />
        {image ? (
          <img
            className="max-h-64 max-w-full rounded-md object-contain"
            alt={gt`Screenshot preview`}
            src={image.previewUrl}
          />
        ) : null}
        <div className="flex flex-wrap gap-2">
          {image ? (
            <>
              <Button size="sm" disabled={busy || tutor.busy} onClick={() => void send()}>
                <T>Ask tutor</T>
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={() => {
                  setImage(null);
                  setError(null);
                }}
              >
                <T>Remove</T>
              </Button>
            </>
          ) : (
            <>
              {canSnapWindow() ? (
                <Button size="sm" disabled={busy} onClick={() => void selectImage()}>
                  <CameraIcon />
                  <T>Snap window</T>
                </Button>
              ) : null}
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => picker.current?.click()}
              >
                <ImagePlusIcon />
                <T>Choose screenshot</T>
              </Button>
            </>
          )}
        </div>
        {error ? (
          <p role="alert" className="text-xs text-destructive">
            {error}
          </p>
        ) : null}
      </div>
    </details>
  );
}
