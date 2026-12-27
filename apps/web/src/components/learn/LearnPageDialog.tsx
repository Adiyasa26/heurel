import { learnPageRecoveries } from "@heurel/client-runtime/learn-topic-text";
import type { LearnMaterialProblem } from "@heurel/contracts/learn";
import { parsePageAddress } from "@heurel/shared/pageAddress";
import { T, useGT, Var } from "gt-react";
import { useId, useRef, useState } from "react";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Textarea } from "../ui/textarea";
import { learnMaterialProblem } from "./learnMaterialProblem";

type PageEntry =
  | { paste?: false; address?: string; add: (url: URL) => void }
  | { paste: true; site: string; add: (file: File) => void };

export function LearnPageDialog(props: PageEntry & { close: () => void }) {
  const gt = useGT();
  const field = useId();
  const hint = useId();
  const [value, setValue] = useState(props.paste ? "" : (props.address ?? ""));
  const [invalid, setInvalid] = useState(false);
  const address = useRef<HTMLInputElement>(null);
  const text = useRef<HTMLTextAreaElement>(null);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) props.close();
      }}
    >
      <DialogPopup
        initialFocus={() => (props.paste ? text.current : address.current)}
        showCloseButton={false}
      >
        <form
          className="flex min-h-0 flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            event.stopPropagation();
            if (props.paste) {
              if (!value.trim()) return;
              const name = gt`${{ site: props.site }} (pasted).txt`;
              props.add(new File([value], name, { type: "text/plain" }));
            } else {
              const url = parsePageAddress(value);
              if (!url) {
                setInvalid(true);
                address.current?.focus();
                return;
              }
              props.add(url);
            }
            props.close();
          }}
        >
          <DialogHeader>
            <DialogTitle>{props.paste ? gt`Paste the text` : gt`Add a web page`}</DialogTitle>
          </DialogHeader>
          <DialogPanel>
            <div className="grid gap-2 text-sm">
              <label htmlFor={field} className="wrap-anywhere font-medium">
                {props.paste ? (
                  <T>
                    Text from{" "}
                    <bdi dir="ltr">
                      <Var>{props.site}</Var>
                    </bdi>
                  </T>
                ) : (
                  gt`Page address`
                )}
              </label>
              {props.paste ? (
                <Textarea
                  rows={8}
                  id={field}
                  ref={text}
                  value={value}
                  onChange={(event) => setValue(event.target.value)}
                />
              ) : (
                <>
                  <Input
                    id={field}
                    ref={address}
                    dir="ltr"
                    inputMode="url"
                    autoComplete="off"
                    spellCheck={false}
                    aria-invalid={invalid}
                    aria-describedby={hint}
                    value={value}
                    onChange={(event) => {
                      setInvalid(false);
                      setValue(event.target.value);
                    }}
                  />
                  <p
                    id={hint}
                    className={invalid ? "text-destructive" : "text-muted-foreground"}
                    role={invalid ? "alert" : undefined}
                  >
                    {invalid
                      ? learnMaterialProblem(gt, "bad-address")
                      : gt`Heurel can read public pages.`}
                  </p>
                </>
              )}
            </div>
          </DialogPanel>
          <DialogFooter variant="bare">
            <Button variant="outline" type="button" onClick={props.close}>
              <T>Cancel</T>
            </Button>
            <Button type="submit" disabled={props.paste && !value.trim()}>
              {props.paste ? gt`Add text` : gt`Add page`}
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}

export function LearnMaterialFailure({
  page,
  problem,
  replace,
  remove,
  disabled,
  first,
  error,
  announce,
  dismiss,
}: {
  first: boolean;
  error: string | undefined;
  announce?: boolean;
  dismiss?: boolean;
  page: { site: string; url: string } | undefined;
  problem: LearnMaterialProblem | undefined;
  replace: (input: URL | File) => void;
  remove: () => void;
  disabled?: boolean;
}) {
  const gt = useGT();
  const file = useRef<HTMLInputElement>(null);
  const [dialog, setDialog] = useState<"edit" | "paste" | null>(null);
  const actions = page ? learnPageRecoveries(problem) : [];
  const close = () => setDialog(null);
  return (
    <details open={first} className="space-y-1.5 py-1">
      <summary className="cursor-pointer wrap-anywhere">
        {page && (
          <>
            <bdi dir="ltr" className="font-medium">
              {page.site}
            </bdi>{" "}
            ·{" "}
          </>
        )}
        <span role={announce ? "alert" : undefined} className="text-destructive">
          {error}
        </span>
      </summary>
      <div className="flex flex-wrap items-center gap-1">
        {page &&
          actions.map((action) => (
            <Button
              key={action}
              size="xs"
              variant="outline"
              disabled={disabled}
              onClick={() => {
                if (action === "retry") replace(new URL(page.url));
                else if (action === "file") file.current?.click();
                else setDialog(action);
              }}
            >
              {action === "retry"
                ? gt`Try again`
                : action === "file"
                  ? gt`Add a file`
                  : action === "edit"
                    ? gt`Edit address`
                    : gt`Paste the text`}
            </Button>
          ))}
        {actions.includes("file") && (
          <input
            type="file"
            aria-label={gt`Add a file`}
            hidden
            ref={file}
            onChange={(event) => {
              const selected = event.currentTarget.files?.[0];
              if (selected) replace(selected);
              event.currentTarget.value = "";
            }}
          />
        )}
        <Button size="xs" variant="ghost-muted" disabled={disabled} onClick={remove}>
          {dismiss ? <T>Dismiss</T> : <T>Remove</T>}
        </Button>
        {problem === "needs-browser" && (
          <a
            href="https://github.com/Adiyasa26/heurel/blob/master/docs/user/learn-material.md"
            target="_blank"
            rel="noopener noreferrer"
            className="text-muted-foreground underline underline-offset-2 hover:text-foreground"
          >
            <T>Learn more</T>
          </a>
        )}
        {page && dialog === "edit" && (
          <LearnPageDialog address={page.url} add={replace} close={close} />
        )}
        {page && dialog === "paste" && (
          <LearnPageDialog paste site={page.site} add={replace} close={close} />
        )}
      </div>
    </details>
  );
}
