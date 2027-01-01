import { AuthOrchestrationOperateScope } from "@heurel/contracts/auth";
import { T } from "gt-react";
import { openCommandPalette } from "~/commandPaletteBus";
import { useEnvironmentScope } from "~/state/session";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import type { useLearnLibrary } from "./useLearnLibrary";

/** What to do about a course whose folder is not where it was. */
export function LearnReconnectDialog({
  studio,
  folder,
  onClose,
}: {
  readonly studio: Pick<ReturnType<typeof useLearnLibrary>, "environmentId" | "refresh">;
  readonly folder: string;
  readonly onClose: () => void;
}) {
  const canAddProject = useEnvironmentScope(studio.environmentId, AuthOrchestrationOperateScope);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>
            <T>Reconnect course folder</T>
          </DialogTitle>
          <DialogDescription>
            {canAddProject ? (
              <T>
                Put the folder back on the computer that hosts this course. If it has moved, add it
                from its new place.
              </T>
            ) : (
              <T>Put the folder back on the computer that hosts this course.</T>
            )}
          </DialogDescription>
        </DialogHeader>
        <p dir="ltr" className="px-5 text-sm wrap-anywhere select-text">
          {folder}
        </p>
        <DialogFooter>
          {canAddProject && (
            <Button
              variant="outline"
              onClick={() => {
                onClose();
                openCommandPalette({ open: "add-project" });
              }}
            >
              <T>Add moved folder</T>
            </Button>
          )}
          <Button
            onClick={() => {
              studio.refresh();
              onClose();
            }}
          >
            <T>Check again</T>
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
