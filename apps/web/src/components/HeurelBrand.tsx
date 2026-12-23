import { HeurelLogo } from "./HeurelLogo";

export function HeurelBrand() {
  return (
    <span data-slot="heurel-brand" className="inline-flex items-center gap-1.5">
      <HeurelLogo className="rounded-lg ring-1 ring-black/10" />
      <span className="text-sm font-semibold tracking-tight @max-[14rem]/learn-heading:hidden">
        {"Heurel"}
      </span>
    </span>
  );
}
