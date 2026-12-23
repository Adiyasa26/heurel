package expo.modules.heurelterminal

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class HeurelTerminalModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("HeurelTerminalSurface")

    // Bumped when native hardware-keyboard handling changes; surfaced in the JS debug
    // logs so a stale native binary is distinguishable from a broken key pipeline.
    Constants(
      "hardwareKeyRevision" to 2,
      "outputRevision" to 1,
    )

    View(HeurelTerminalView::class) {
      AsyncFunction("writeOutput") { view: HeurelTerminalView, data: String, reset: Boolean ->
        view.writeOutput(data, reset)
      }

      // The Android input field already clears after every change.
      AsyncFunction("resetInput") { _: HeurelTerminalView -> }

      Prop("terminalKey") { view: HeurelTerminalView, terminalKey: String ->
        view.terminalKey = terminalKey
      }

      Prop("initialBuffer") { view: HeurelTerminalView, initialBuffer: String ->
        view.initialBuffer = initialBuffer
      }

      Prop("fontSize") { view: HeurelTerminalView, fontSize: Double ->
        view.fontSize = fontSize.toFloat()
      }

      Prop("fontFamily") { view: HeurelTerminalView, fontFamily: String ->
        view.fontFamily = fontFamily
      }

      Prop("focusRequest") { view: HeurelTerminalView, focusRequest: Double ->
        view.focusRequest = focusRequest
      }

      Prop("readOnly") { view: HeurelTerminalView, readOnly: Boolean ->
        view.readOnly = readOnly
      }

      Prop("autoFocus") { view: HeurelTerminalView, autoFocus: Boolean ->
        view.autoFocus = autoFocus
      }

      Prop("appearanceScheme") { view: HeurelTerminalView, appearanceScheme: String ->
        view.appearanceScheme = appearanceScheme
      }

      Prop("themeConfig") { view: HeurelTerminalView, themeConfig: String ->
        view.themeConfig = themeConfig
      }

      Prop("backgroundColor") { view: HeurelTerminalView, backgroundColor: String ->
        view.backgroundColorHex = backgroundColor
      }

      Prop("foregroundColor") { view: HeurelTerminalView, foregroundColor: String ->
        view.foregroundColorHex = foregroundColor
      }

      Prop("mutedForegroundColor") { view: HeurelTerminalView, mutedForegroundColor: String ->
        view.mutedForegroundColorHex = mutedForegroundColor
      }

      Prop("captureRequest") { view: HeurelTerminalView, request: Double ->
        view.captureRequest = request
      }

      Prop("sharedGrid") { view: HeurelTerminalView, sharedGrid: List<Int> ->
        view.sharedGrid = sharedGrid
      }
      Events("onInput", "onResize", "onCapture")

      OnViewDidUpdateProps { view: HeurelTerminalView ->
        view.applyPendingBuffer()
      }

      OnViewDestroys { view: HeurelTerminalView ->
        view.cleanup()
      }
    }
  }
}
