#pragma once

#include "HeurelSourceTextRunShadowNode.h"

#include <react/renderer/componentregistry/ComponentDescriptorProviderRegistry.h>
#include <react/renderer/core/ConcreteComponentDescriptor.h>

namespace facebook::react {
using HeurelSourceTextRunComponentDescriptor =
    ConcreteComponentDescriptor<HeurelSourceTextRunShadowNode>;

void HeurelSourceTextRunSpec_registerComponentDescriptorsFromCodegen(
    std::shared_ptr<const ComponentDescriptorProviderRegistry> registry);
} // namespace facebook::react
