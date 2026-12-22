import { HeurelLogo } from "./HeurelLogo";

export function HeurelWordmark() {
  return (
    <span data-slot="heurel-brand" className="hidden items-center gap-1.5">
      <HeurelLogo className="rounded-lg ring-1 ring-black/10" />
      <span className="text-sm font-semibold tracking-tight @max-[14rem]/learn-heading:hidden">
        {/* oxlint-disable-next-line t3code/no-untranslated-copy -- product wordmark */}
        {"Heurel"}
      </span>
    </span>
  );
}
