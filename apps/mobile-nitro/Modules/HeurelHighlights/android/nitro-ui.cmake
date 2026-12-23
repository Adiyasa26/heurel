set(HEURELH_LEXER "${CMAKE_CURRENT_LIST_DIR}/../lexer")

add_library(HeurelHighlightsLexer STATIC
  "${HEURELH_LEXER}/heurel_highlights.c"
  "${HEURELH_LEXER}/Vendor/highlights/highlights.c"
  "${HEURELH_LEXER}/Vendor/wasm2c/wasm-rt-impl.c"
  "${HEURELH_LEXER}/Vendor/wasm2c/wasm-rt-mem-impl.c"
)

set_target_properties(HeurelHighlightsLexer PROPERTIES
  C_STANDARD 99
  C_EXTENSIONS ON
)

target_include_directories(HeurelHighlightsLexer
  PUBLIC "${HEURELH_LEXER}/include"
  PRIVATE
    "${HEURELH_LEXER}"
    "${HEURELH_LEXER}/Vendor"
    "${HEURELH_LEXER}/Vendor/highlights"
    "${HEURELH_LEXER}/Vendor/wasm2c"
)

# Plain malloc memory with explicit bounds checks: no guard-page signal handlers competing with ART.
target_compile_definitions(HeurelHighlightsLexer PRIVATE
  WASM_RT_USE_MMAP=0
  WASM_RT_MEMCHECK_BOUNDS_CHECK=1
  WASM_RT_SKIP_SIGNAL_RECOVERY=1
)

# Generated lexers are several times slower unoptimized, so Debug builds use -O2 too.
target_compile_options(HeurelHighlightsLexer PRIVATE -O2)

target_link_libraries(HeurelHighlights HeurelHighlightsLexer)
