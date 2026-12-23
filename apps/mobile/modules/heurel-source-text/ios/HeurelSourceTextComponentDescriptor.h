#pragma once

#include "HeurelSourceTextShadowNode.h"

#include <react/renderer/componentregistry/ComponentDescriptorProviderRegistry.h>
#include <react/renderer/core/ConcreteComponentDescriptor.h>

namespace facebook::react {
using HeurelSourceTextComponentDescriptor =
    ConcreteComponentDescriptor<HeurelSourceTextShadowNode>;

void HeurelSourceTextSpec_registerComponentDescriptorsFromCodegen(
    std::shared_ptr<const ComponentDescriptorProviderRegistry> registry);
} // namespace facebook::react
