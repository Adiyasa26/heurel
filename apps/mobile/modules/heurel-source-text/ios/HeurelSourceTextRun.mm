#import "HeurelSourceTextRun.h"
#import <React/RCTFabricComponentsPlugins.h>
#import "HeurelSourceTextRunComponentDescriptor.h"
#import <react/renderer/components/HeurelSourceTextSpec/Props.h>
#import <react/renderer/components/HeurelSourceTextSpec/RCTComponentViewHelpers.h>

using namespace facebook::react;

@interface HeurelSourceTextRun () <RCTHeurelSourceTextRunViewProtocol>

@end

@implementation HeurelSourceTextRun {
  NSString *_text;
}

+ (ComponentDescriptorProvider)componentDescriptorProvider {
  return concreteComponentDescriptorProvider<
      HeurelSourceTextRunComponentDescriptor>();
}

- (instancetype)initWithFrame:(CGRect)frame {
  if (self = [super initWithFrame:frame]) {
    static const auto defaultProps =
        std::make_shared<const HeurelSourceTextRunProps>();
    _props = defaultProps;
  }
  return self;
}

- (void)updateProps:(Props::Shared const &)props
           oldProps:(Props::Shared const &)oldProps {
  const auto &oldViewProps =
      *std::static_pointer_cast<HeurelSourceTextRunProps const>(_props);
  const auto &newViewProps =
      *std::static_pointer_cast<HeurelSourceTextRunProps const>(props);

  if (newViewProps.text != oldViewProps.text) {
    NSString *text = [NSString stringWithUTF8String:newViewProps.text.c_str()];
    _text = text;
  }

  [super updateProps:props oldProps:oldProps];
}

+ (BOOL)shouldBeRecycled {
  return NO;
}

Class<RCTComponentViewProtocol> HeurelSourceTextRunCls(void) {
  return HeurelSourceTextRun.class;
}

@end
