import { T, useGT, Var } from "gt-react";
import { FileUpIcon, RotateCcwIcon } from "lucide-react";
import { useId, useRef, useState, type ChangeEvent } from "react";
import { flushSync } from "react-dom";

import { Button } from "~/components/ui/button";
import { ToggleGroup, ToggleGroupItem } from "~/components/ui/toggle-group";
import { cn } from "~/lib/utils";

import {
  checkDesignExport,
  DESIGN_EXPORT_MAX_BYTES,
  type DesignExportResult,
  type DesignExportTargetId,
  designExportTargets,
} from "./learnDesignExportCheck.logic";

type Outcome = DesignExportResult | { kind: "unreadable" };

const shown = (value: number) => Math.round(value * 100) / 100;

/**
 * A local, honest check for a frame the learner built in Figma: it reads only the size written on
 * the exported SVG's root tag. The file never leaves the device and is never rendered.
 */
export function LearnDesignExportCheck() {
  const gt = useGT();
  const id = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const chooseRef = useRef<HTMLButtonElement>(null);
  const request = useRef(0);
  const [targetId, setTargetId] = useState<DesignExportTargetId>("button");
  const [fileName, setFileName] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [busy, setBusy] = useState(false);
  const target = designExportTargets[targetId];
  const tw = target.width;
  const th = target.height;

  function reset() {
    request.current += 1;
    setFileName(null);
    setOutcome(null);
    setBusy(false);
    if (inputRef.current) inputRef.current.value = "";
  }

  async function inspect(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;
    const mine = ++request.current;
    setFileName(file.name);
    if (file.size > DESIGN_EXPORT_MAX_BYTES) {
      setOutcome({ kind: "too-large" });
      setBusy(false);
      return;
    }
    setOutcome(null);
    setBusy(true);
    let next: Outcome;
    try {
      next = checkDesignExport(await file.text(), target);
    } catch {
      next = { kind: "unreadable" };
    }
    if (mine !== request.current) return;
    setOutcome(next);
    setBusy(false);
  }

  function describe(result: Outcome) {
    switch (result.kind) {
      case "match":
        return gt`Match: your export is ${{ w: shown(result.width) }} × ${{ h: shown(result.height) }} px, the target size.`;
      case "not-svg":
        return gt`This file doesn’t start with an SVG tag. In Figma’s Export settings choose SVG, not PNG or PDF, then export again.`;
      case "too-large":
        return gt`This file is over 2 MB. One frame exports much smaller, so check that you selected only the frame and not the whole page.`;
      case "unreadable":
        return gt`Couldn’t read that file. Choose it again, or export a fresh copy from Figma.`;
      case "no-size":
        return gt`The file has no width, height or viewBox. Export again straight from Figma without editing the file.`;
      case "units":
        return gt`The size is written in ${{ unit: result.unit }} instead of pixels. Export again straight from Figma, which writes pixel sizes.`;
      case "viewbox":
        return gt`The width and height don’t match the viewBox, so the file was probably resized after export. Export again from Figma and don’t edit the file.`;
      case "swapped":
        return gt`Your frame is ${{ w: shown(result.width) }} × ${{ h: shown(result.height) }} px, turned sideways. Swap the W and H values in the Design panel, then export again.`;
      case "fractional":
        return gt`Your frame is ${{ w: shown(result.width) }} × ${{ h: shown(result.height) }} px, off by a fraction of a pixel. Type whole numbers into W and H in the Design panel, then export again.`;
      case "padded":
        return gt`Your export is ${{ w: shown(result.width) }} × ${{ h: shown(result.height) }} px, a little larger than ${{ tw }} × ${{ th }} px. First check W and H in the Design panel (and set both to Fixed if it uses Auto layout). If they already match, a drop shadow or an outside stroke may be enlarging the export. Remove the effect or set the stroke to Inside, then export again.`;
      case "mismatch":
        return gt`Your export is ${{ w: shown(result.width) }} × ${{ h: shown(result.height) }} px, but the target is ${{ tw }} × ${{ th }} px. Select the frame itself in Layers, not a layer inside it. Set W and H in the Design panel, and if it uses Auto layout set both to Fixed. Then export again.`;
    }
  }

  const matched = outcome?.kind === "match";
  return (
    <section aria-labelledby={id} className="grid gap-3 rounded-xl border p-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id={id} className="font-semibold">
          <T>Check a frame you built in Figma</T>
        </h3>
        <ToggleGroup
          aria-label={gt`Frame to build`}
          value={[targetId]}
          onValueChange={([value]) => {
            if (value !== "phone" && value !== "button") return;
            setTargetId(value);
            reset();
          }}
        >
          <ToggleGroupItem value="button">
            <T>Order button</T>
          </ToggleGroupItem>
          <ToggleGroupItem value="phone">
            <T>Phone screen</T>
          </ToggleGroupItem>
        </ToggleGroup>
      </div>
      <ol className="list-decimal space-y-1 ps-5">
        <li>
          {targetId === "button" ? (
            <T>
              This is a separate, fixed-size exercise. Keep your growing button as it is. Select it
              and press Ctrl + D (Cmd + D on a Mac) to duplicate it. On the copy, set width and
              height to Fixed in the Design panel, then set W to{" "}
              <strong>
                <Var>{tw}</Var>
              </strong>{" "}
              and H to{" "}
              <strong>
                <Var>{th}</Var>
              </strong>
              . No button yet? Press F to draw a frame of that size and add your words inside it.
            </T>
          ) : (
            <T>
              Press F and drag on the canvas to draw a frame. In the Design panel, set W to{" "}
              <strong>
                <Var>{tw}</Var>
              </strong>{" "}
              and H to{" "}
              <strong>
                <Var>{th}</Var>
              </strong>
              , the size of many phone screens.
            </T>
          )}
        </li>
        <li>
          <T>
            Select only that frame in Layers. At the bottom of the Design panel, click + next to
            Export, choose SVG, then click Export.
          </T>
        </li>
        <li>
          <T>Choose the downloaded file below.</T>
        </li>
      </ol>
      <input
        ref={inputRef}
        type="file"
        accept=".svg,image/svg+xml"
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(event) => void inspect(event)}
      />
      <div className="flex flex-wrap items-center gap-2">
        <Button
          ref={chooseRef}
          size="sm"
          variant="outline"
          disabled={busy}
          onClick={() => inputRef.current?.click()}
        >
          <FileUpIcon />
          {fileName ? gt`Choose another SVG` : gt`Choose SVG export`}
        </Button>
        {outcome || fileName ? (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              // This button unmounts on reset; keep focus on the next action instead of the page.
              flushSync(reset);
              chooseRef.current?.focus();
            }}
          >
            <RotateCcwIcon />
            <T>Reset</T>
          </Button>
        ) : null}
        {fileName ? (
          <span className="min-w-0 truncate text-xs text-muted-foreground">{fileName}</span>
        ) : null}
      </div>
      <p
        role="status"
        className={cn(
          "rounded-lg p-3",
          !outcome && "sr-only",
          matched ? "bg-success/10" : "bg-muted",
        )}
      >
        {outcome ? describe(outcome) : null}
      </p>
      <p className="text-xs text-muted-foreground">
        <T>
          This reads only the size written in the file, on this device. The file isn’t uploaded or
          shown. It doesn’t judge colors, words or layout, and it doesn’t count toward mastery.
        </T>
      </p>
    </section>
  );
}
