import { T, useGT } from "gt-react";
import { CheckIcon, CopyIcon, DownloadIcon } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";

import { Button } from "~/components/ui/button";
import { Dialog, DialogPopup, DialogTitle } from "~/components/ui/dialog";
import { Label } from "~/components/ui/label";
import { Switch } from "~/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "~/components/ui/toggle-group";
import { cn } from "~/lib/utils";
import { focusedClipboard } from "~/threadPopoutStore";
import {
  LEARN_SHARE_SHAPES,
  paintLearnSharePicture,
  type LearnShareMap,
  type LearnShareShape,
} from "./learnMapSharePicture";

const FILE_NAME = "heurel-map.png";

async function copyPicture(png: Promise<Blob>) {
  const desktop = window.desktopBridge;
  if (desktop) {
    await desktop.writeClipboardPng(new Uint8Array(await (await png).arrayBuffer()));
    return;
  }
  // The write has to start inside the click; the picture may be finished later.
  await focusedClipboard().write([new ClipboardItem({ "image/png": png })]);
}

async function savePicture(png: Promise<Blob>) {
  const url = URL.createObjectURL(await png);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = FILE_NAME;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

/** Makes a picture of the map to share. It is painted here and never leaves this computer. */
export function LearnShareMapDialog({
  map,
  onClose,
}: {
  readonly map: LearnShareMap;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(true);
  // The picture is of the map as it was when the learner asked for it.
  const [shared] = useState(map);
  const [shape, setShape] = useState<LearnShareShape>("square");
  const [dark, setDark] = useState(() => document.documentElement.classList.contains("dark"));
  const [names, setNames] = useState(false);
  const [progress, setProgress] = useState(false);
  const [problem, setProblem] = useState<"paint" | "copy" | "save" | null>(null);
  const [copied, setCopied] = useState(false);
  const [painted, setPainted] = useState<string | null>(null);
  const preview = useRef<HTMLCanvasElement>(null);
  const picture = useRef<Promise<OffscreenCanvas> | null>(null);
  const size = LEARN_SHARE_SHAPES[shape];
  const look = JSON.stringify([shape, dark, names, progress]);

  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- paint the preview canvas in a worker whenever a choice changes
  useEffect(() => {
    let current = true;
    const { fontFamily } = getComputedStyle(document.body);
    const painting = document.fonts
      .load(`600 16px ${fontFamily}`)
      .then(() => paintLearnSharePicture(shared, { shape, dark, names, progress }, fontFamily));
    picture.current = painting;
    painting.then(
      (result) => {
        const canvas = preview.current;
        if (!current || !canvas) return;
        canvas.width = result.width;
        canvas.height = result.height;
        canvas.getContext("2d")?.drawImage(result, 0, 0);
        setPainted(look);
      },
      () => {
        if (current) setProblem("paint");
      },
    );
    return () => {
      current = false;
    };
  }, [shared, shape, dark, names, progress, look]);

  const choose = (change: () => void) => {
    setProblem(null);
    setCopied(false);
    change();
  };
  const share = async (kind: "copy" | "save") => {
    const painting = picture.current;
    if (!painting) return;
    setProblem(null);
    const png = painting.then((canvas) => canvas.convertToBlob({ type: "image/png" }));
    try {
      await (kind === "copy" ? copyPicture(png) : savePicture(png));
      setCopied(kind === "copy");
    } catch {
      setCopied(false);
      setProblem(kind);
    }
  };
  const shapes: ReadonlyArray<{ value: LearnShareShape; label: string; icon: string }> = [
    { value: "story", label: gt({ context: "tall picture shape" })`Story`, icon: "h-4.5 w-2.5" },
    { value: "square", label: gt({ context: "picture shape" })`Square`, icon: "size-4" },
    { value: "wide", label: gt({ context: "picture shape" })`Wide`, icon: "h-3 w-5" },
  ];

  return (
    <Dialog
      open={open}
      onOpenChange={setOpen}
      onOpenChangeComplete={(isOpen) => {
        if (!isOpen) onClose();
      }}
    >
      <DialogPopup data-testid="learn-share-map" className="sm:max-w-4xl">
        <div className="flex min-h-0 flex-col gap-6 overflow-y-auto p-6 sm:h-140 sm:max-h-full sm:flex-row">
          <div className="flex h-72 min-w-0 flex-1 items-center justify-center rounded-lg bg-muted/50 p-3 sm:h-auto">
            <canvas
              ref={preview}
              role="img"
              aria-label={gt`Preview of the picture`}
              aria-busy={painted !== look}
              data-testid="learn-share-picture"
              width={size.width}
              height={size.height}
              className="max-h-full max-w-full rounded-sm object-contain"
            />
          </div>
          <div className="flex w-full shrink-0 flex-col gap-5 sm:w-64">
            <DialogTitle>
              <T>Share map</T>
            </DialogTitle>
            <Choice title={gt({ context: "of a picture" })`Shape`}>
              <ToggleGroup
                aria-label={gt({ context: "of a picture" })`Shape`}
                className="w-full"
                value={[shape]}
                onValueChange={([next]) => {
                  if (next) choose(() => setShape(next as LearnShareShape));
                }}
              >
                {shapes.map(({ value, label, icon }) => (
                  <ToggleGroupItem key={value} value={value} className="flex-1">
                    <span
                      aria-hidden="true"
                      className={cn("shrink-0 rounded-xs border border-current opacity-70", icon)}
                    />
                    {label}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            </Choice>
            <Choice title={gt`Colors`}>
              <ToggleGroup
                aria-label={gt`Colors`}
                className="w-full"
                value={[dark ? "dark" : "light"]}
                onValueChange={([next]) => {
                  if (next) choose(() => setDark(next === "dark"));
                }}
              >
                <ToggleGroupItem value="dark" className="flex-1">
                  <T context="color theme">Dark</T>
                </ToggleGroupItem>
                <ToggleGroupItem value="light" className="flex-1">
                  <T context="color theme">Light</T>
                </ToggleGroupItem>
              </ToggleGroup>
            </Choice>
            <div className="flex flex-col gap-3">
              <Label className="justify-between">
                <T>Show course names</T>
                <Switch
                  checked={names}
                  onCheckedChange={(checked) => choose(() => setNames(checked))}
                />
              </Label>
              <Label className="justify-between">
                <T>Show my progress</T>
                <Switch
                  checked={progress}
                  onCheckedChange={(checked) => choose(() => setProgress(checked))}
                />
              </Label>
            </div>
            <div className="mt-auto flex flex-col gap-2">
              {problem ? (
                <p role="alert" className="text-xs text-destructive">
                  {problem === "paint" ? (
                    <T>The picture couldn't be made. Close this window and try again.</T>
                  ) : problem === "copy" ? (
                    <T>The image couldn't be copied. Save it instead.</T>
                  ) : (
                    <T>The image couldn't be saved.</T>
                  )}
                </p>
              ) : null}
              <Button disabled={problem === "paint"} onClick={() => void share("copy")}>
                {copied ? <CheckIcon /> : <CopyIcon />}
                {copied ? <T>Copied</T> : <T>Copy image</T>}
              </Button>
              <Button
                variant="outline"
                disabled={problem === "paint"}
                onClick={() => void share("save")}
              >
                <DownloadIcon />
                <T>Save image</T>
              </Button>
              <p className="text-xs text-muted-foreground">
                <T>Made on your computer. Nothing is uploaded.</T>
              </p>
            </div>
          </div>
        </div>
      </DialogPopup>
    </Dialog>
  );
}

function Choice({ title, children }: { readonly title: string; readonly children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <span aria-hidden="true" className="text-xs font-medium text-muted-foreground">
        {title}
      </span>
      {children}
    </div>
  );
}
