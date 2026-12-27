import { filePreviewKind } from "@heurel/shared/filePreview";
import { useGT } from "gt-react";
import { use } from "react";
import { AttachmentFilePreview } from "../files/AttachmentFilePreview";
import { Dialog, DialogPopup, DialogTitle } from "../ui/dialog";
import type { LearnOpenFile } from "./learnPane.logic";
import { LearnSources } from "./LearnSourceLink";

/** A course's own file or one sent in the tutor chat. A web page shows as source and never runs. */
export function LearnFileView({ file, onClose }: { file: LearnOpenFile; onClose?: () => void }) {
  const gt = useGT();
  const sources = use(LearnSources);
  const { environmentId, source } = file;
  return (
    <AttachmentFilePreview
      key={file.key}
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
  );
}

export function LearnFileDialog({ file, onClose }: { file: LearnOpenFile; onClose: () => void }) {
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogPopup
        className="h-[min(85vh,52rem)] max-w-4xl overflow-hidden"
        showCloseButton={false}
      >
        <DialogTitle className="sr-only">{file.name}</DialogTitle>
        <LearnFileView file={file} onClose={onClose} />
      </DialogPopup>
    </Dialog>
  );
}
