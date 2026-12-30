import type { LearnMaterial, LearnMaterialList } from "@heurel/contracts/learn";
import type { EnvironmentId } from "@heurel/contracts/baseSchemas";
import {
  parseLearnFileHref,
  resolveLearnFileSource,
} from "@heurel/client-runtime/learn-topic-text";
import { T, useGT } from "gt-react";
import { createContext, use, useRef, useState } from "react";
import { Button } from "../ui/button";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "../ui/popover";

export const LearnSources = createContext<{
  environmentId: EnvironmentId | null;
  courseUid: string | undefined;
  list: LearnMaterialList | undefined;
  show: (sourceId: string) => void;
  openFile: (item: LearnMaterial, page?: number) => void;
} | null>(null);

export const LEARN_LINK_CLASS =
  "cursor-pointer rounded-xs text-start wrap-anywhere text-primary underline decoration-current/40 underline-offset-2 select-none hover:decoration-current focus-visible:outline-2 focus-visible:outline-ring";

export function renderLearnSourceLink(href: string, label: string) {
  const sourceId = parseLearnFileHref(href);
  if (!sourceId) return href.startsWith("#learn-file/") ? <span>{label}</span> : null;
  return <SourceLink sourceId={sourceId} label={label} />;
}

function SourceLink({ sourceId, label }: { sourceId: string; label: string }) {
  const gt = useGT();
  const sources = use(LearnSources);
  const showingRow = useRef(false);
  const [open, setOpen] = useState(false);
  const source = resolveLearnFileSource(sourceId, label, sources?.list);
  if (!source.item || !sources) {
    const text =
      source.state === "removed"
        ? gt`File ${{ number: source.number }} (removed)`
        : source.state === "unknown"
          ? source.number
            ? gt`File ${{ number: source.number }} (not on this computer)`
            : gt`File not on this computer`
          : label;
    return (
      <span data-learn-source-label={label} data-markdown-copy={label}>
        {text}
      </span>
    );
  }
  const { item, page } = source;
  const pageLabel = page ? gt`page ${{ page }}` : null;
  const name = (
    <>
      <bdi>{item.name}</bdi>
      {item.page && (
        <>
          {" "}
          · <bdi dir="ltr">{item.page.site}</bdi>
        </>
      )}
      {pageLabel && `, ${pageLabel}`}
    </>
  );
  if (item.kind === "file" && !item.missing)
    return (
      <button
        type="button"
        data-learn-source-label={label}
        data-markdown-copy={label}
        className={LEARN_LINK_CLASS}
        onClick={() => sources.openFile(item, page ? Number(page) : undefined)}
      >
        {name}
      </button>
    );
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (next) showingRow.current = false;
        setOpen(next);
      }}
    >
      <PopoverTrigger
        data-learn-source-label={label}
        data-markdown-copy={label}
        render={<button type="button" className={LEARN_LINK_CLASS} />}
      >
        {name}
      </PopoverTrigger>
      <PopoverPopup padding="compact" width="sm" finalFocus={() => !showingRow.current}>
        <div className="flex flex-col items-start gap-1.5 py-1">
          <PopoverTitle>
            <bdi className="wrap-anywhere">{item.name}</bdi>
          </PopoverTitle>
          {pageLabel && <p className="text-xs text-muted-foreground">{pageLabel}</p>}
          {item.missing && (
            <p className="text-xs text-destructive">
              <T>File is missing</T>
            </p>
          )}
          <Button
            variant="outline"
            size="xs"
            onClick={() => {
              showingRow.current = true;
              setOpen(false);
              sources.show(sourceId);
            }}
          >
            <T>Show in your material</T>
          </Button>
        </div>
      </PopoverPopup>
    </Popover>
  );
}
