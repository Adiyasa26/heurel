import { courseCoverIndex } from "./learnLibrary.logic";

const parchment = "#F3ECDB";
const sun = "#FFCE86";
const orange = "#C4512D";
const clay = "#E79968";
const denim = "#46678C";
const sage = "#527A5A";
const plum = "#826187";
const dusk = "#302C42";
const mist = "#B6CBD0";

const landscapes = [
  // The viaduct
  <g key="viaduct">
    <rect width="320" height="180" fill={parchment} />
    <circle cx="227" cy="68" r="41" fill={sun} />
    <path fill={mist} d="M0 51Q57 42 131 103L264 66Q297 54 320 62V180H0Z" />
    <path fill={sage} d="M0 112Q70 67 132 124T320 97V180H0Z" />
    <path
      fill={orange}
      d="M0 77H320V180H306V131a35 35 0 0 0-70 0v49h-16v-49a35 35 0 0 0-70 0v49h-16v-49a35 35 0 0 0-70 0v49H48v-49a35 35 0 0 0-70 0Z"
    />
    <path fill={clay} d="M0 72H320V80H0Z" />
    <path fill={dusk} d="M0 124Q81 133 121 180H0ZM164 180Q245 143 320 146V180Z" />
  </g>,
  // Tidal inlet
  <g key="inlet">
    <rect width="320" height="180" fill={mist} />
    <circle cx="98" cy="62" r="36" fill={parchment} />
    <path fill={plum} d="M0 78L37 69L86 94L191 63L225 67L320 36V180H0Z" />
    <path fill={denim} d="M0 96H320V180H0Z" />
    <path fill={parchment} d="M59 102h78l-23 3H68Zm21 12h38l-10 3H75Zm-34 15h69l-21 3H54Z" />
    <path fill={dusk} d="M142 151L224 110L320 96V180H0V148L48 140Z" />
    <path fill={orange} d="M227 114L233 45H249L255 114Z" />
    <path fill={parchment} d="M241 45H249L255 114H241Z" />
    <path fill={dusk} d="M227 46V41H231V29L241 21L251 29V41H255V46Z" />
    <path fill={sun} d="M235 32H247V41H235Z" />
  </g>,
  // Terraced hillside
  <g key="terraces">
    <rect width="320" height="180" fill={sun} />
    <circle cx="215" cy="60" r="39" fill={orange} />
    <path fill={clay} d="M0 87L96 45L201 97L320 44V180H0Z" />
    <path fill={sage} d="M0 72Q96 60 320 159V180H0Z" />
    <path fill={parchment} d="M0 89Q98 78 233 143Q68 89 0 98ZM0 121Q66 100 182 144Q58 119 0 137Z" />
    <path
      fill={dusk}
      d="M58 82Q45 76 58 22Q71 76 58 82ZM77 85Q67 80 77 42Q87 80 77 85ZM0 180Q101 137 320 87V180Z"
    />
    <path fill={sage} d="M88 180Q186 146 320 113V126Q221 142 88 180ZM204 180L320 146V164Z" />
  </g>,
  // Observatory
  <g key="observatory">
    <rect width="320" height="180" fill={dusk} />
    <path
      fill={parchment}
      d="M224 22a31 31 0 1 0 37 43a35 35 0 0 1-37-43ZM59 22l2 6 6 2-6 2-2 6-2-6-6-2 6-2ZM282 89l2 5 5 2-5 2-2 5-2-5-5-2 5-2ZM152 18h3v3h-3ZM38 76h3v3h-3ZM289 29h3v3h-3Z"
    />
    <path fill={plum} d="M0 150L64 92L151 123L245 76L320 112V180H0Z" />
    <path fill={clay} d="M65 133V87a50 50 0 0 1 100 0v46Z" />
    <path fill={orange} d="M115 37a50 50 0 0 1 50 50v46h-50Z" />
    <path fill={dusk} d="M115 86V37l17 3v46ZM57 86h116v7H57ZM77 103h13v21H77ZM100 103h13v21h-13Z" />
    <path fill={denim} d="M0 115Q74 109 202 145L320 127V180H0Z" />
    <path fill={dusk} d="M0 180Q148 127 320 147V180Z" />
  </g>,
  // Sun court
  <g key="court">
    <rect width="320" height="180" fill={orange} />
    <path fill={clay} d="M0 0H236L56 180H0Z" />
    <path fill={dusk} d="M82 180V91a78 78 0 0 1 156 0v89Z" />
    <path fill={parchment} d="M100 180V96a69 69 0 0 1 138 0v84Z" />
    <circle cx="180" cy="81" r="27" fill={sun} />
    <path fill={mist} d="M100 125L176 98L238 111V180H100Z" />
    <path fill={sage} d="M100 117L238 153V180H100ZM208 138Q195 121 208 74Q221 121 208 138Z" />
    <path fill={dusk} d="M41 180V167H66V155H91V143H238V180Z" />
    <path fill={sun} d="M91 143H238V148H91ZM66 155H196V160H66ZM41 167H154V172H41Z" />
  </g>,
  // Alpine lake
  <g key="alpine">
    <rect width="320" height="180" fill={clay} />
    <circle cx="123" cy="65" r="48" fill={parchment} />
    <path fill={plum} d="M0 86L64 35L140 101L232 17L320 101V180H0Z" />
    <path fill={denim} d="M0 86L64 35L43 110L179 66L232 17L196 116L320 72V180H0Z" />
    <path
      fill={parchment}
      d="M32 61L64 35L95 62L64 50L51 62L54 52ZM179 66L232 17L278 61L233 42L213 60L218 43Z"
    />
    <path fill={mist} d="M0 115H320V180H0Z" />
    <path fill={denim} d="M69 121H255L181 130H114ZM128 139H221L167 144Z" />
    <path fill={dusk} d="M0 98L48 123L121 145L0 173ZM139 180L261 135L278 85L286 129L320 108V180Z" />
  </g>,
];

export function LearnCourseCover({
  seed,
  variant = "card",
}: {
  readonly seed: string;
  readonly variant?: "card" | "thumbnail";
}) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 320 180"
      preserveAspectRatio="xMidYMid slice"
      className={variant === "card" ? "block aspect-video w-full" : "h-10 w-16 shrink-0 rounded-md"}
    >
      {landscapes[courseCoverIndex(seed)]}
    </svg>
  );
}
