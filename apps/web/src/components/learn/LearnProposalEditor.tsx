import type {
  LearnDraftProposal as LearnCourseProposalBlock,
  LearnCourseSize,
} from "@heurel/contracts/learn";
import { T, useGT } from "gt-react";
import {
  ArrowDownIcon,
  ArrowRightIcon,
  ArrowUpIcon,
  BookOpenIcon,
  FlagIcon,
  PlusIcon,
  RouteIcon,
  Trash2Icon,
} from "lucide-react";
import { useId, useState } from "react";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { CheckboxMark } from "~/components/ui/checkbox";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import { ToggleGroup, ToggleGroupItem } from "~/components/ui/toggle-group";
const MAX_TITLE_LENGTH = 120;
const MAX_MODULE_LENGTH = 160;
const MAX_PROPOSAL_MODULES = 12;
const SIZES: ReadonlyArray<LearnCourseSize> = ["quick", "standard", "deep"];

export function LearnPlanSummary({ block }: { block: LearnCourseProposalBlock }) {
  return (
    <div className="grid gap-2 text-sm wrap-anywhere">
      <h3 className="font-semibold">{block.title}</h3>
      <p>{block.proposal.summary}</p>
      <p className="text-muted-foreground">
        {block.proposal.level} · {block.proposal.pace} · {block.proposal.approach}
      </p>
      <ol className="list-decimal space-y-1 ps-5">
        {block.proposal.modules.map((module) => (
          <li key={module}>{module}</li>
        ))}
      </ol>
      <p className="font-medium">{block.proposal.capstone}</p>
      <p className="text-xs text-muted-foreground">
        {block.size === "quick" ? (
          <T>Quick</T>
        ) : block.size === "deep" ? (
          <T>Deep</T>
        ) : (
          <T>Standard</T>
        )}
        {block.includeExercises && <T> · Hands-on exercises</T>}
        {block.staged && <T> · Build in stages</T>}
      </p>
    </div>
  );
}
interface ModuleDraft {
  readonly id: number;
  readonly title: string;
}

export function LearnProposalEditor({
  block,
  busy,
  onSave,
}: {
  block: LearnCourseProposalBlock;
  busy: boolean;
  onSave: (value: LearnCourseProposalBlock) => void;
}) {
  const gt = useGT();

  const titleId = useId();
  const [draftTitle, setDraftTitle] = useState(block.title);
  const [size, setSize] = useState<LearnCourseSize>(block.size);
  const [includeExercises, setIncludeExercises] = useState(block.includeExercises);
  const [staged, setStaged] = useState(block.staged);

  const [moduleDrafts, setModuleDrafts] = useState<ReadonlyArray<ModuleDraft>>(() =>
    block.proposal.modules.map((title, index) => ({ id: index + 1, title })),
  );
  const [nextModuleId, setNextModuleId] = useState(() => block.proposal.modules.length + 1);

  const trimmedTitle = draftTitle.trim();
  const previewModules = moduleDrafts.flatMap((entry) => {
    const title = entry.title.trim();
    return title.length > 0 ? [{ id: entry.id, title }] : [];
  });
  const cleanedModules = previewModules.map((entry) => entry.title);

  function updateModuleTitle(id: number, title: string) {
    setModuleDrafts((current) =>
      current.map((entry) => (entry.id === id ? { ...entry, title } : entry)),
    );
  }

  function moveModule(index: number, delta: -1 | 1) {
    const target = index + delta;
    if (target < 0 || target >= moduleDrafts.length) return;
    setModuleDrafts((current) => {
      const next = [...current];
      const a = next[index];
      const b = next[target];
      if (!a || !b) return current;
      next[index] = b;
      next[target] = a;
      return next;
    });
  }

  function removeModule(id: number) {
    if (moduleDrafts.length <= 1) return;
    setModuleDrafts((current) => current.filter((entry) => entry.id !== id));
  }

  function addModule() {
    if (moduleDrafts.length >= MAX_PROPOSAL_MODULES) return;
    const id = nextModuleId;
    setNextModuleId(id + 1);
    setModuleDrafts((current) => [...current, { id, title: "" }]);
  }

  function save() {
    if (!trimmedTitle || cleanedModules.length === 0) return;
    onSave({
      ...block,
      title: trimmedTitle,
      size,
      includeExercises,
      staged,
      proposal: {
        ...block.proposal,
        modules: cleanedModules,
      },
    });
  }

  return (
    <section
      aria-label={gt`Course proposal`}
      className="my-2 grid min-w-0 gap-4 rounded-xl border border-border/80 bg-card/70 p-4"
    >
      <div className="grid gap-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Badge variant="secondary" size="sm">
            <BookOpenIcon aria-hidden="true" />
            <T>Course proposal</T>
          </Badge>
          <span className="text-xs text-muted-foreground">{block.proposal.pace}</span>
        </div>

        <div className="grid gap-1 pt-1">
          <Label htmlFor={titleId}>
            <T>Course title</T>
          </Label>
          <Input
            id={titleId}
            maxLength={MAX_TITLE_LENGTH}
            value={draftTitle}
            onChange={(event) => setDraftTitle(event.target.value)}
          />
        </div>

        <p className="text-sm text-muted-foreground">{block.proposal.summary}</p>
      </div>

      <div className="flex flex-wrap gap-1.5">
        <Badge variant="outline" size="sm">
          {block.proposal.level}
        </Badge>
        <Badge variant="outline" size="sm">
          {block.proposal.approach}
        </Badge>
        <Badge variant="outline" size="sm">
          <FlagIcon aria-hidden="true" />
          {block.proposal.capstone}
        </Badge>
      </div>

      <div className="grid gap-2 rounded-lg border border-border/70 bg-muted/25 p-3">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
            <RouteIcon aria-hidden="true" className="size-3.5" />
            <T>Learning path</T>
          </span>
        </div>
        <div className="grid gap-2">
          {moduleDrafts.map((entry, index) => (
            <div key={entry.id} className="flex items-center gap-1.5">
              <span className="w-5 text-center text-xs text-muted-foreground tabular-nums">
                {index + 1}
              </span>
              <Input
                value={entry.title}
                maxLength={MAX_MODULE_LENGTH}
                aria-label={gt`Module ${index + 1}`}
                onChange={(event) => updateModuleTitle(entry.id, event.target.value)}
              />
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                aria-label={gt`Move module ${{ number: index + 1 }} up`}
                disabled={index === 0}
                onClick={() => moveModule(index, -1)}
              >
                <ArrowUpIcon />
              </Button>
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                aria-label={gt`Move module ${{ number: index + 1 }} down`}
                disabled={index === moduleDrafts.length - 1}
                onClick={() => moveModule(index, 1)}
              >
                <ArrowDownIcon />
              </Button>
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                aria-label={gt`Remove module ${{ number: index + 1 }}`}
                disabled={moduleDrafts.length <= 1}
                onClick={() => removeModule(entry.id)}
              >
                <Trash2Icon />
              </Button>
            </div>
          ))}
          {moduleDrafts.length < MAX_PROPOSAL_MODULES ? (
            <div>
              <Button type="button" variant="ghost" size="xs" onClick={addModule}>
                <PlusIcon aria-hidden="true" />
                <T>Add module</T>
              </Button>
            </div>
          ) : null}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 text-xs">
        <ToggleGroup
          aria-label={gt`Course depth`}
          value={[size]}
          onValueChange={([next]) => {
            if (next === "quick" || next === "standard" || next === "deep") setSize(next);
          }}
        >
          {SIZES.map((option) => (
            <ToggleGroupItem key={option} value={option} size="sm">
              {option === "quick" ? (
                <T>Quick</T>
              ) : option === "deep" ? (
                <T>Deep</T>
              ) : (
                <T>Standard</T>
              )}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <Button
          type="button"
          size="xs"
          variant={includeExercises ? "secondary" : "outline"}
          aria-pressed={includeExercises}
          onClick={() => setIncludeExercises((value) => !value)}
        >
          <CheckboxMark checked={includeExercises} />
          <T>Hands-on exercises</T>
        </Button>
        <Button
          type="button"
          size="xs"
          variant={staged ? "secondary" : "outline"}
          aria-pressed={staged}
          onClick={() => setStaged((value) => !value)}
        >
          <CheckboxMark checked={staged} />
          <T>Build in stages</T>
        </Button>
      </div>

      <Button disabled={busy || !trimmedTitle || !cleanedModules.length} onClick={save}>
        <T>Save plan</T>
        <ArrowRightIcon />
      </Button>
    </section>
  );
}
