#pragma once

#include <react/renderer/components/HeurelSourceTextSpec/EventEmitters.h>
#include <react/renderer/components/HeurelSourceTextSpec/Props.h>
#include <react/renderer/components/HeurelSourceTextSpec/States.h>
#include <react/renderer/components/view/ConcreteViewShadowNode.h>

namespace facebook::react {
extern const char HeurelSourceTextRunComponentName[];

using HeurelSourceTextRunShadowNode =
    ConcreteViewShadowNode<HeurelSourceTextRunComponentName, HeurelSourceTextRunProps,
                           HeurelSourceTextRunEventEmitter, HeurelSourceTextRunState>;
} // namespace facebook::react
