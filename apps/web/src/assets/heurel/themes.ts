import type { ThemeDefinition } from "@t3tools/shared/themePalettes";
import daybreak from "./themes/heurel-daybreak.json";

export const DAYBREAK_THEME: ThemeDefinition = {
  id: daybreak.id,
  label: daybreak.name,
  appearance: "light",
  colors: daybreak.colors,
  variants: daybreak.variants,
  css: daybreak.css,
};
