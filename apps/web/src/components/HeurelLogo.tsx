import type { CSSProperties } from "react";

import artwork from "../assets/heurel/heurel.svg?raw";
import { cn } from "~/lib/utils";

type HeurelLogoProps = {
  className?: string;
  markColor?: string;
  borderColor?: string;
  backgroundColor?: string;
};

// Only the bundled artwork is inserted. Colors are inherited as CSS, never interpolated into SVG.
const logo = { __html: artwork };

export function HeurelLogo({
  className,
  markColor,
  borderColor,
  backgroundColor,
}: HeurelLogoProps) {
  const colors = {
    "--heurel-logo-mark": markColor,
    "--heurel-logo-border": borderColor,
    "--heurel-logo-background": backgroundColor,
  } as CSSProperties;

  return (
    <span
      aria-hidden="true"
      data-slot="heurel-logo"
      className={cn("inline-block size-6 shrink-0 overflow-hidden align-middle", className)}
      style={colors}
      dangerouslySetInnerHTML={logo}
    />
  );
}
