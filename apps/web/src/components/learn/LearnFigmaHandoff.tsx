import { T, useGT } from "gt-react";
import { ExternalLinkIcon, LayersIcon, SlidersHorizontalIcon, TypeIcon } from "lucide-react";
import { useState } from "react";
import { cn } from "~/lib/utils";
import { LearnDesignExportCheck } from "./LearnDesignExportCheck";

/** Fixed colors, so the preview, the recipe and the learner's Figma file agree in light and dark. */
export const designButtonSwatches = {
  strong: { fill: "#4C1D95", text: "#FFFFFF", className: "bg-[#4C1D95] text-[#FFFFFF]" },
  plain: { fill: "#E5E7EB", text: "#374151", className: "bg-[#E5E7EB] text-[#374151]" },
} as const;

export function FigmaWorkspaceMap() {
  const gt = useGT();
  const [selected, setSelected] = useState("canvas");
  const zones = [
    {
      id: "layers",
      name: gt`Layers`,
      icon: <LayersIcon />,
      hint: gt`On the left, each piece has a name. Select the text layer to find those words on the drawing.`,
    },
    {
      id: "canvas",
      name: gt`Canvas`,
      icon: (
        <span className="grid h-16 w-12 place-items-end rounded-lg border border-primary/30 bg-card p-1.5 shadow-md">
          <span className="h-3 w-full rounded bg-primary" />
        </span>
      ),
      hint: gt`The middle is your drawing space. A frame holds the parts of a design together, like the edges of a phone screen.`,
    },
    {
      id: "design",
      name: gt`Design`,
      icon: <SlidersHorizontalIcon />,
      hint: gt`On the right, the controls change with your selection. Select a frame and look for Fill to change its background color.`,
    },
    {
      id: "tools",
      name: gt`Tools`,
      icon: <TypeIcon />,
      hint: gt`Look for the toolbar, often at the bottom. Choose Text (T), then click the canvas to start typing.`,
    },
  ];
  return (
    <div className="grid gap-2">
      <p className="text-sm">
        <T>
          Figma lets you draw how an app should look before anyone builds it. Select a part of this
          simplified map to learn where to work.
        </T>
      </p>
      <div className="grid grid-cols-[1fr_1.4fr_1fr] gap-1 rounded-2xl bg-primary/10 p-2 text-xs text-foreground">
        {zones.map((zone) => (
          <button
            key={zone.id}
            type="button"
            aria-pressed={selected === zone.id}
            onClick={() => setSelected(zone.id)}
            className={cn(
              "flex min-h-11 min-w-0 items-center justify-center gap-2 rounded-xl border p-2 font-medium wrap-anywhere focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
              zone.id === "tools" ? "col-span-full mx-auto w-2/3 rounded-full" : "flex-col",
              selected === zone.id
                ? "border-primary bg-primary/20"
                : "border-transparent bg-card/75 hover:bg-card",
            )}
          >
            {zone.icon}
            {zone.name}
          </button>
        ))}
      </div>
      <p role="status" className="text-sm">
        {zones.find((zone) => zone.id === selected)?.hint}
      </p>
    </div>
  );
}

export function LearnFigmaHandoff({
  item,
  label,
  roomy,
  strong,
}: {
  item: string;
  label: string;
  roomy: boolean;
  strong: boolean;
}) {
  const gt = useGT();
  const swatch = designButtonSwatches[strong ? "strong" : "plain"];
  return (
    <>
      <FigmaWorkspaceMap />
      <section className="grid gap-2 rounded-xl border p-3 text-sm">
        <h3 className="font-semibold">
          <T>Your button recipe</T>
        </h3>
        <p className="select-text wrap-anywhere">{gt`${{ item }} · “${{ label }}” · ${{ padding: roomy ? 12 : 2 }} px above and below`}</p>
        <p className="flex flex-wrap items-center gap-2">
          <span
            aria-hidden="true"
            className={cn("grid size-6 shrink-0 place-items-center rounded", swatch.className)}
          >
            <span className="size-2 rounded-full bg-current" />
          </span>
          <span className="select-text">
            {strong
              ? gt`Strong contrast: white words (${{ text: swatch.text }}) on dark purple (${{ fill: swatch.fill }}).`
              : gt`Quiet: dark gray words (${{ text: swatch.text }}) on pale gray (${{ fill: swatch.fill }}).`}
          </span>
        </p>
        <p className="text-xs text-muted-foreground">
          <T>
            On a phone? Screenshot this recipe and keep practicing here. On a computer, go to
            figma.com and use the recipe to rebuild your button.
          </T>
        </p>
      </section>
      <div className="grid gap-2 text-sm">
        <a
          href="https://www.figma.com/files/"
          target="_blank"
          rel="noopener noreferrer"
          className="flex w-fit items-center gap-1 font-semibold underline underline-offset-4"
        >
          <T>Open Figma on the web</T>
          <ExternalLinkIcon className="size-4" />
        </a>
        <ol className="list-decimal space-y-1 ps-5">
          <li>
            <T>Sign in or create a free account. In Drafts, create a new Figma Design file.</T>
          </li>
          <li>
            <T>
              Press T, click the canvas and type your button words. Press Escape once to finish
              typing.
            </T>
          </li>
          <li>
            <T>
              Select the text layer and press Shift + A. This wraps it in a frame that grows with
              the words. In Auto layout, set the vertical padding to match your recipe.
            </T>
          </li>
          <li>
            <T>
              Set Fill for the frame, then select the words and set their Fill. Try a longer label.
              Does the button grow with it? Growing is the point here, so its size won’t match the
              fixed-size check below yet.
            </T>
          </li>
        </ol>
        <details>
          <summary className="cursor-pointer py-2 font-medium">
            <T>View only or stuck?</T>
          </summary>
          <p>
            <T>
              Return to your own Drafts and start a blank Design file. For a shared file, request
              edit access or duplicate it if allowed. If sign-in fails, retry the web link or return
              to practice here.
            </T>
          </p>
        </details>
        <div className="flex flex-wrap gap-3 text-xs underline underline-offset-4">
          <a
            href="https://help.figma.com/hc/en-us/articles/30925881896727"
            target="_blank"
            rel="noopener noreferrer"
          >
            <T>Figma’s workspace guide</T>
          </a>
          <a
            href="https://help.figma.com/hc/en-us/articles/360039831974"
            target="_blank"
            rel="noopener noreferrer"
          >
            <T>Figma’s guide to the left sidebar</T>
          </a>
        </div>
        <p className="text-xs text-muted-foreground">
          <T>Heurel can’t see your Figma file. Opening it doesn’t verify your skills.</T>
        </p>
      </div>
      <LearnDesignExportCheck />
    </>
  );
}
