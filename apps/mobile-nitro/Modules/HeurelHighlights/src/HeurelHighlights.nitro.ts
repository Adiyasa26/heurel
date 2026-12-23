import { Android, iOS, type HybridObject } from "nitro-core";

export * from "#nitro/HeurelHighlights";

/** apps/mobile's @pierre/highlights lexer (modules/heurel-highlights), compiled to C with wasm2c. */
@iOS({
  language: "c++",
  implementation: { include: '"HybridHeurelHighlights.hpp"', className: "HybridHeurelHighlights" },
})
@Android({
  language: "c++",
  implementation: { include: '"HybridHeurelHighlights.hpp"', className: "HybridHeurelHighlights" },
})
export declare class HeurelHighlights extends HybridObject {
  public constructor();

  /**
   * Lexes `source` with @pierre/highlights language `language`. Returns
   * `(endUtf16, tokenId)` uint32 pairs, where token ID 0xffffffff ends a line,
   * or undefined when the lexer could not run.
   */
  tokenize(source: string, language: number): ArrayBuffer | undefined;
}
