#pragma once

#include <HeurelHighlights/HybridHeurelHighlightsSpec.hpp>

namespace margelo::nitro::app::heurelhighlights {

class HybridHeurelHighlights : public HybridHeurelHighlightsSpec {
public:
  HybridHeurelHighlights() = default;

  std::optional<ArrayBuffer> tokenize(const std::string& source, double language) override;
};

} // namespace margelo::nitro::app::heurelhighlights
