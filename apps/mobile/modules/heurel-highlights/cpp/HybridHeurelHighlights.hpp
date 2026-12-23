#pragma once

#include "HybridHeurelHighlightsSpec.hpp"

namespace margelo::nitro::heurelhighlights {

class HybridHeurelHighlights : public HybridHeurelHighlightsSpec {
public:
  HybridHeurelHighlights() : HybridObject(TAG) {}

  std::optional<std::shared_ptr<ArrayBuffer>> tokenize(SourceText source,
                                                       double language) override;
};

} // namespace margelo::nitro::heurelhighlights
