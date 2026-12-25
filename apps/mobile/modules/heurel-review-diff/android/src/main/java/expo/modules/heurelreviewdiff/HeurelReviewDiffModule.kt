package expo.modules.heurelreviewdiff

import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.views.ViewDefinitionBuilder

private val REVIEW_DIFF_EVENTS = arrayOf(
  "onDebug",
  "onVisibleFileChange",
  "onToggleFile",
  "onToggleViewedFile",
  "onPressLine",
  "onToggleComment",
  "onPressNotice",
)

class HeurelReviewDiffModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("HeurelReviewDiffSurface")

    View(HeurelReviewDiffView::class) {
      Prop("tokensResetKey") { view: HeurelReviewDiffView, tokensResetKey: String ->
        view.setTokensResetKey(tokensResetKey)
      }
      Prop("contentResetKey") { view: HeurelReviewDiffView, contentResetKey: String ->
        view.setContentResetKey(contentResetKey)
      }
      Prop("collapsedFileIdsJson") { view: HeurelReviewDiffView, collapsedFileIdsJson: String ->
        view.setCollapsedFileIdsJson(collapsedFileIdsJson)
      }
      Prop("viewedFileIdsJson") { view: HeurelReviewDiffView, viewedFileIdsJson: String ->
        view.setViewedFileIdsJson(viewedFileIdsJson)
      }
      Prop("selectedRowIdsJson") { view: HeurelReviewDiffView, selectedRowIdsJson: String ->
        view.setSelectedRowIdsJson(selectedRowIdsJson)
      }
      Prop("collapsedCommentIdsJson") {
          view: HeurelReviewDiffView,
          collapsedCommentIdsJson: String
        ->
        view.setCollapsedCommentIdsJson(collapsedCommentIdsJson)
      }
      Prop("appearanceScheme") { view: HeurelReviewDiffView, appearanceScheme: String ->
        view.setAppearanceScheme(appearanceScheme)
      }
      Prop("themeJson") { view: HeurelReviewDiffView, themeJson: String ->
        view.setThemeJson(themeJson)
      }
      Prop("styleJson") { view: HeurelReviewDiffView, styleJson: String ->
        view.setStyleJson(styleJson)
      }
      Prop("rowHeight") { view: HeurelReviewDiffView, rowHeight: Double ->
        view.setRowHeight(rowHeight.toFloat())
      }
      // Accept the shared prop while deriving Android's scroll range from the drawn text.
      Prop("contentWidth") { _: HeurelReviewDiffView, _: Double -> }
      Prop("contentInsetBottom") { view: HeurelReviewDiffView, value: Double ->
        view.setContentInsetBottom(value.toFloat())
      }
      Prop("scrollEnabled") { view: HeurelReviewDiffView, enabled: Boolean ->
        view.setScrollEnabled(enabled)
      }
      Prop("initialRowIndex") { view: HeurelReviewDiffView, initialRowIndex: Double ->
        view.setInitialRowIndex(initialRowIndex)
      }
      Prop("initialFileId") { view: HeurelReviewDiffView, fileId: String ->
        view.setInitialFileId(fileId)
      }

      Events(REVIEW_DIFF_EVENTS)

      defineCommands()

      OnViewDestroys { view: HeurelReviewDiffView ->
        view.cleanup()
      }
    }
  }

  private fun ViewDefinitionBuilder<HeurelReviewDiffView>.defineCommands() {
    AsyncFunction("scrollToFile") {
        view: HeurelReviewDiffView,
        fileId: String,
        animated: Boolean
      ->
      view.scrollToFile(fileId, animated)
    }
    AsyncFunction("scrollToTop") { view: HeurelReviewDiffView, animated: Boolean ->
      view.scrollToTop(animated)
    }
    AsyncFunction("setRowsJson") {
        view: HeurelReviewDiffView,
        rowsJson: String,
        resetKey: String
      ->
      view.setContentResetKey(resetKey)
      view.setRowsJson(rowsJson)
    }
    AsyncFunction("setTokensJson") { view: HeurelReviewDiffView, tokensJson: String ->
      view.setTokensJson(tokensJson)
    }
    AsyncFunction("setTokensPatchJson") {
        view: HeurelReviewDiffView,
        tokensPatchJson: String,
        promise: Promise
      ->
      view.setTokensPatchJson(tokensPatchJson) { accepted -> promise.resolve(accepted) }
    }
  }
}
