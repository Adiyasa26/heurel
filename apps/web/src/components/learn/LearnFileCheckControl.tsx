import type { EnvironmentId } from "@t3tools/contracts";
import type { LearnNodeDocument } from "@t3tools/contracts/learn";
import { T, useGT } from "gt-react";
import { FileUpIcon } from "lucide-react";
import { useEffect, useRef, useState, type ChangeEvent } from "react";

import { Button } from "~/components/ui/button";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { Spinner } from "~/components/ui/spinner";
import { type BoundFileHandle, fileHandlePicker } from "~/lib/browserCapabilities";
import { discardLearnCheckUpload, uploadLearnCheckFile } from "~/lib/learnCheckUpload";
import { cn } from "~/lib/utils";
import type { LearnCallResult } from "~/rpc/learn";

import {
  learnFileBindingKey,
  learnFileBindings,
  learnFileCheckAccept,
  type LearnFileCheckOutcome,
  pickReadableLearnFile,
  runLearnFileCheck,
} from "./learnFileCheck.logic";
import { hasLearnFileCheck } from "./learnHandsOn.logic";

export interface LearnFileCheckControlProps {
  readonly environmentId: EnvironmentId | null;
  readonly node: LearnNodeDocument;
  /** Grades the uploaded copy as this node's check. */
  readonly check: (attachmentId: string) => Promise<LearnCallResult<LearnNodeDocument>>;
  readonly onChecked?: ((node: LearnNodeDocument) => void) | undefined;
  readonly disabled?: boolean | undefined;
  readonly className?: string | undefined;
}

/**
 * Checks a saved copy of a file-check node's file from this device, for a server that cannot see
 * the learner's disk. Chromium keeps the chosen file bound and re-reads it on every check.
 */
export function LearnFileCheckControl(props: LearnFileCheckControlProps) {
  if (!hasLearnFileCheck(props.node) || props.environmentId === null) return null;
  return <FileCheckControl {...props} environmentId={props.environmentId} />;
}

function FileCheckControl({
  environmentId,
  node,
  check,
  onChecked,
  disabled = false,
  className,
}: LearnFileCheckControlProps & { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const inputRef = useRef<HTMLInputElement>(null);
  const bindingKey = learnFileBindingKey({
    environmentId,
    courseId: node.courseId,
    nodeSlug: node.slug,
  });
  const [bound, setBound] = useState<BoundFileHandle | undefined>(() =>
    learnFileBindings.get(bindingKey),
  );
  const [boundKey, setBoundKey] = useState(bindingKey);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const busy = busyKey === bindingKey;
  const [message, setMessage] = useState<string | null>(null);
  const shownKey = useRef<string | null>(bindingKey);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- an upload outlives the step it started on; its result must not land on another step or after unmount
  useEffect(() => {
    shownKey.current = bindingKey;
    return () => {
      shownKey.current = null;
    };
  }, [bindingKey]);
  if (boundKey !== bindingKey) {
    setBoundKey(bindingKey);
    setBound(learnFileBindings.get(bindingKey));
    setMessage(null);
  }
  const checkPath = node.fileCheck?.path ?? "";

  const bind = (handle: BoundFileHandle | undefined) => {
    if (handle) learnFileBindings.set(bindingKey, handle);
    else learnFileBindings.forget(bindingKey);
    setBound(handle);
  };

  const checkFile = async (file: File, key: string) => {
    setMessage(null);
    const outcome = await runLearnFileCheck({
      file,
      upload: (selected) => uploadLearnCheckFile(environmentId, selected),
      check,
      discard: (attachmentId) => discardLearnCheckUpload(environmentId, attachmentId),
      previousRanAt: node.lastCheck?.ranAt,
    }).catch((error: unknown): LearnFileCheckOutcome => ({
      status: "failed",
      message: error instanceof Error ? error.message : gt("The file could not be read."),
    }));
    if (shownKey.current !== key) return;
    switch (outcome.status) {
      case "checked":
        onChecked?.(outcome.node);
        return;
      case "too-large":
        setMessage(gt("Files over 16 MB cannot be checked."));
        return;
      case "server-outdated":
        setMessage(gt("Update the server to check uploaded files."));
        return;
      case "failed":
        setMessage(outcome.message);
        return;
    }
  };

  const pickAndCheck = async (current: BoundFileHandle | undefined) => {
    const picker = fileHandlePicker();
    if (!picker) {
      inputRef.current?.click();
      return;
    }
    const key = bindingKey;
    setBusyKey(key);
    const picked = await pickReadableLearnFile({
      picker,
      checkPath,
      current,
      onStaleHandle: () => bind(undefined),
      fallbackMessage: gt("The file could not be read."),
    });
    if (shownKey.current === key) {
      if (picked.status === "ready") {
        bind(picked.handle);
        await checkFile(picked.file, key);
      } else if (picked.status === "error") {
        setMessage(picked.message);
      }
    }
    setBusyKey((busy) => (busy === key ? null : busy));
  };

  const onInputChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    // Cleared so choosing the same, since edited, file again still fires a change.
    input.value = "";
    if (!file) return;
    const key = bindingKey;
    setBusyKey(key);
    await checkFile(file, key);
    setBusyKey((busy) => (busy === key ? null : busy));
  };

  return (
    <div className={cn("flex min-w-0 flex-col gap-1", className)}>
      <div className="flex flex-wrap items-center gap-1.5">
        <SharedTooltipTrigger
          label={
            bound
              ? gt("Check the saved {name} again", { name: bound.name })
              : gt("Upload a saved copy of {path} to check it", { path: checkPath })
          }
          render={
            <Button
              size="xs"
              variant="outline"
              disabled={disabled || busy}
              onClick={() => void pickAndCheck(bound)}
            />
          }
        >
          {busy ? <Spinner size="xs" /> : <FileUpIcon />}
          {bound ? (
            <span className="max-w-40 truncate">{gt("Check {name}", { name: bound.name })}</span>
          ) : (
            <T>Check a file…</T>
          )}
        </SharedTooltipTrigger>
        {bound ? (
          <Button
            size="xs"
            variant="link"
            disabled={disabled || busy}
            onClick={() => {
              bind(undefined);
              void pickAndCheck(undefined);
            }}
          >
            <T>Change file</T>
          </Button>
        ) : null}
      </div>
      {message ? (
        <p role="status" className="text-xs text-destructive">
          {message}
        </p>
      ) : null}
      <input
        ref={inputRef}
        type="file"
        hidden
        aria-label={gt("File to check")}
        accept={learnFileCheckAccept(checkPath)}
        onChange={(event) => void onInputChange(event)}
      />
    </div>
  );
}
