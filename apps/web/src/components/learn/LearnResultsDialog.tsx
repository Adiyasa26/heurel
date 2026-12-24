import { LEARN_START_FROM_ZERO, type LearnResultsList } from "@heurel/contracts/learn";
import { part, plural, T, useGT, Var } from "gt-react";
import { HourglassIcon } from "lucide-react";
import { useId, useState, type ReactNode } from "react";

import { useClientSettings } from "~/hooks/useSettings";
import type { LearnCallResult } from "~/rpc/learn";
import { formatDateTimeTimestamp } from "~/timestampFormat";

import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Radio, RadioGroup } from "../ui/radio-group";

export interface LearnResultsDialogProps {
  /** Null while the sets are being read. */
  readonly list: LearnCallResult<LearnResultsList> | null;
  /** The choice is being applied. */
  readonly choosing: boolean;
  /** Why the last choice did not work. The list may be a new one. */
  readonly error: string | null;
  /** With the `id` of a choice, or `LEARN_START_FROM_ZERO`. */
  readonly onChoose: (choiceId: string) => void;
  readonly onReload: () => void;
  /** "Not now": nothing changes, and the lessons stay readable. */
  readonly onClose: () => void;
}

function ResultOption({ value, children }: { value: string; children: ReactNode }) {
  const labelId = useId();
  return (
    <label className="flex cursor-pointer items-start gap-3 rounded-xl border px-3.5 py-3 text-sm hover:bg-control-hover has-data-checked:border-primary/60 has-data-checked:bg-primary/5 has-data-disabled:cursor-default has-focus-visible:ring-2 has-focus-visible:ring-inset has-focus-visible:ring-ring">
      <span className="flex h-5 items-center">
        <Radio value={value} aria-labelledby={labelId} />
      </span>
      <span id={labelId} className="flex min-w-0 flex-1 flex-col gap-1 wrap-anywhere">
        {children}
      </span>
    </label>
  );
}

export function LearnResultsDialog(props: LearnResultsDialogProps) {
  const { choosing, error, list, onChoose, onClose, onReload } = props;
  const gt = useGT();
  const titleId = useId();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const [selected, setSelected] = useState<string | null>(null);
  const results = list?.ok ? list.data : null;
  const choiceId =
    results &&
    (selected === LEARN_START_FROM_ZERO || results.choices.some((choice) => choice.id === selected))
      ? selected
      : null;
  const title =
    results?.issue === "other-results"
      ? gt`We found other results for this course. Which ones do you want to use?`
      : results?.issue === "results-missing"
        ? gt`We cannot find your latest results. Which ones do you want to use?`
        : gt`Which results do you want to use?`;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !choosing) onClose();
      }}
    >
      <DialogPopup
        showCloseButton={false}
        className="max-h-[min(40rem,calc(100dvh-4rem))] max-w-xl"
      >
        <DialogHeader>
          <DialogTitle id={titleId}>{title}</DialogTitle>
          <DialogDescription>
            <T>You can change this later in the course menu.</T>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          {list === null ? (
            <p
              role="status"
              className="grid min-h-48 place-items-center text-sm text-muted-foreground"
            >
              <T>Loading results…</T>
            </p>
          ) : !list.ok ? (
            <div className="flex min-h-48 flex-col items-center justify-center gap-3 text-center text-sm wrap-anywhere">
              <p role="alert">{list.message}</p>
              <Button variant="outline" onClick={onReload}>
                <T>Try again</T>
              </Button>
            </div>
          ) : (
            <RadioGroup
              aria-labelledby={titleId}
              disabled={choosing}
              value={choiceId}
              onValueChange={setSelected}
            >
              {list.data.choices.map(
                ({
                  id,
                  title,
                  savedAt,
                  lastLessonTitle,
                  finishedLessons,
                  totalLessons,
                  source,
                  fromOtherFolder,
                }) => (
                  <ResultOption key={id} value={id}>
                    <span className="flex flex-wrap justify-between gap-x-3 gap-y-0.5 font-medium tabular-nums">
                      {savedAt && (
                        <time dateTime={savedAt}>
                          {formatDateTimeTimestamp(savedAt, timestampFormat)}
                        </time>
                      )}
                      <span>
                        {gt`${plural({ totalLessons }, { one: part`${{ finishedLessons }} of ${{ totalLessons }} lesson finished`, other: part`${{ finishedLessons }} of ${{ totalLessons }} lessons finished` })}`}
                      </span>
                    </span>
                    <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-muted-foreground">
                      <bdi>{title}</bdi>
                      {source === "here" && (
                        <Badge size="micro" variant="secondary">
                          <T>In this course now</T>
                        </Badge>
                      )}
                      {fromOtherFolder && (
                        <Badge size="micro" variant="secondary">
                          <T>From another folder</T>
                        </Badge>
                      )}
                    </span>
                    {lastLessonTitle && (
                      <span className="text-muted-foreground">
                        <T>
                          Last lesson:{" "}
                          <bdi>
                            <Var>{lastLessonTitle}</Var>
                          </bdi>
                        </T>
                      </span>
                    )}
                  </ResultOption>
                ),
              )}
              <ResultOption value={LEARN_START_FROM_ZERO}>
                <span className="font-medium">
                  <T>Start from zero</T>
                </span>
                <span className="text-muted-foreground">
                  <T>Your other results are kept.</T>
                </span>
              </ResultOption>
            </RadioGroup>
          )}
        </DialogPanel>
        {error && (
          <p role="alert" className="max-h-[20dvh] overflow-y-auto px-6 pb-3 text-sm wrap-anywhere">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button variant="outline" disabled={choosing} onClick={onClose}>
            <T>Not now</T>
          </Button>
          <Button
            disabled={choosing || choiceId === null}
            aria-busy={choosing}
            onClick={() => {
              if (choiceId !== null) onChoose(choiceId);
            }}
          >
            {choosing && <HourglassIcon aria-hidden="true" />}
            <T>Use these results</T>
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
