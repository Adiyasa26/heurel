package com.margelo.nitro.app.heurelhighlights

/**
 * Direct JNI entry point into the bundled @pierre/highlights C lexer (shared with
 * HybridHeurelHighlights via its mutex) so native Android views like HeurelMarkdownView can
 * tokenize fenced code blocks without a JS round-trip.
 */
object HeurelHighlightsNative {
  fun tokenize(source: String, languageId: Int): IntArray? {
    if (languageId <= 0 || source.isEmpty()) return null
    return try {
      nativeTokenize(source.toByteArray(Charsets.UTF_8), languageId)
    } catch (_: UnsatisfiedLinkError) {
      null
    }
  }

  @JvmStatic
  private external fun nativeTokenize(utf8Source: ByteArray, languageId: Int): IntArray?
}
