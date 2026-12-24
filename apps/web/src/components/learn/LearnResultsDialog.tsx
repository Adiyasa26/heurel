import { LEARN_START_FROM_ZERO, type LearnResultsList } from "@heurel/contracts/learn";
import { T, useGT } from "gt-react";

import type { LearnCallResult } from "~/rpc/learn";

import { Button } from "../ui/button";
import { Dialog, DialogFooter, DialogHeader, DialogPopup, DialogTitle } from "../ui/dialog";
import { Spinner } from "../ui/spinner";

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

export function LearnResultsDialog(props: LearnResultsDialogProps) {
  const { choosing, error, list, onChoose, onClose, onReload } = props;
  const gt = useGT();
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>{gt`Which results do you want to use?`}</DialogTitle>
        </DialogHeader>
        {error}
        {list === null ? (
          <Spinner size="sm" />
        ) : list.ok ? (
          list.data.choices.map((choice) => (
            <Button key={choice.id} disabled={choosing} onClick={() => onChoose(choice.id)}>
              {choice.title}
            </Button>
          ))
        ) : (
          <Button onClick={onReload}>{list.message}</Button>
        )}
        <DialogFooter>
          <Button disabled={choosing} onClick={() => onChoose(LEARN_START_FROM_ZERO)}>
            <T>Start from zero</T>
          </Button>
          <Button onClick={onClose}>
            <T>Not now</T>
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
