import { filePreviewKind } from "@heurel/shared/filePreview";
import { T, useGT } from "gt-react";
import { lazy, Suspense, use, useRef, useState } from "react";
import { useFormattingLocale } from "~/i18n/I18nProvider";
import { InlineButton } from "../ui/button";
import { useProjectFileQuery } from "../files/projectFilesQueryState";
import { AttachmentFilePreview } from "../files/AttachmentFilePreview";
import { Spinner } from "../ui/spinner";
import { Dialog, DialogPopup, DialogTitle } from "../ui/dialog";
import type { LearnOpenFile } from "./learnPane.logic";
import { LearnSources } from "./LearnSourceLink";

const SourcePreview = lazy(() => import("../files/ReadOnlySourcePreview"));

function WorkspaceSource({
  file,
  source,
}: {
  file: LearnOpenFile;
  source: Extract<LearnOpenFile["source"], { kind: "workspace" }>;
}) {
  const { data, error, refresh } = useProjectFileQuery(file.environmentId, source.cwd, source.path);
  if (error)
    return (
      <div role="alert" className="p-4 text-sm">
        {error}{" "}
        <InlineButton onClick={refresh}>
          <T>Try again</T>
        </InlineButton>
      </div>
    );
  const loading = (
    <div className="grid flex-1 place-items-center">
      <Spinner size="sm" />
    </div>
  );
  if (!data) return loading;
  return (
    <Suspense fallback={loading}>
      {data.truncated && (
        <p className="p-2 text-xs text-muted-foreground">
          <T>Showing the start of this file.</T>
        </p>
      )}
      <SourcePreview name={file.name} text={data.contents} />
    </Suspense>
  );
}

/** A course's own file or one sent in the tutor chat. A web page shows as source and never runs. */
export function LearnFileView({ file, onClose }: { file: LearnOpenFile; onClose?: () => void }) {
  const gt = useGT();
  const sources = use(LearnSources);
  const { environmentId, source, page } = file;
  const locale = useFormattingLocale();
  const [actions, setActions] = useState<HTMLDivElement | null>(null);
  if (
    source.kind === "workspace" &&
    ["text", "markdown", "html", "mermaid"].includes(filePreviewKind(file))
  )
    return <WorkspaceSource file={file} source={source} />;
  return (
    <>
      {page && (
        <div className="flex shrink-0 flex-col gap-1 border-b bg-background px-3 py-2 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-1">
            {sources && source.kind === "material" && (
              <InlineButton tone="muted" onClick={() => sources.show(source.sourceId)}>
                <T>Your material</T>
              </InlineButton>
            )}
            <div ref={setActions} className="ms-auto flex items-center gap-1" />
          </div>
          <bdi dir="auto" className="line-clamp-2 text-start text-sm font-medium wrap-anywhere">
            {file.name}
          </bdi>
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-muted-foreground">
            <bdi dir="ltr" className="wrap-anywhere">
              {page.site}
            </bdi>
            <span>{gt`Read on ${{ date: new Date(page.readAt).toLocaleDateString(locale, { dateStyle: "long" }) }}`}</span>
            {page.url && (
              <a
                className="text-foreground underline underline-offset-2"
                href={page.url}
                target="_blank"
                rel="noopener noreferrer"
              >
                <T>Open website</T>
              </a>
            )}
          </div>
        </div>
      )}
      <AttachmentFilePreview
        key={file.key}
        actionsTarget={page ? actions : undefined}
        name={file.name}
        mimeType={file.mimeType}
        sizeBytes={file.sizeBytes}
        asset={
          source.kind === "material"
            ? {
                environmentId,
                resource:
                  source.owner._tag === "Course"
                    ? {
                        _tag: "learn-material",
                        courseUid: source.owner.courseUid,
                        sourceId: source.sourceId,
                      }
                    : {
                        _tag: "learn-draft-material",
                        draftId: source.owner.draftId,
                        sourceId: source.sourceId,
                      },
              }
            : source.kind === "workspace"
              ? {
                  environmentId,
                  resource: { _tag: "draft-workspace-file", cwd: source.cwd, path: source.path },
                }
              : { environmentId, attachmentId: source.attachmentId }
        }
        {...(source.kind === "material"
          ? {
              origin: gt`Your material`,
              onOpenOrigin: sources ? () => sources.show(source.sourceId) : undefined,
            }
          : {})}
        sourceOnly={filePreviewKind(file) === "html"}
        plainText={file.page?.type === "html"}
        pdfReveal={file.reveal}
        {...(onClose ? { onClose } : {})}
      />
    </>
  );
}

export function LearnFileDialog({ file, onClose }: { file: LearnOpenFile; onClose: () => void }) {
  const popup = useRef<HTMLDivElement>(null);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogPopup
        ref={popup}
        // On a button its tooltip would open, and take the first Escape.
        initialFocus={popup}
        className="h-[min(85vh,52rem)] max-w-4xl overflow-hidden"
        showCloseButton={false}
      >
        <DialogTitle className="sr-only">{file.name}</DialogTitle>
        <LearnFileView file={file} onClose={onClose} />
      </DialogPopup>
    </Dialog>
  );
}
