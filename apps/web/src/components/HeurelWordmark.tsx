import type { SVGProps } from "react";

import { HEUREL_WORDMARK_PATH } from "./heurelWordmarkPath";

export function HeurelWordmark(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...props} viewBox="43.111 37 39.234 56.96" xmlns="http://www.w3.org/2000/svg">
      <path d={HEUREL_WORDMARK_PATH} fill="currentColor" />
    </svg>
  );
}
