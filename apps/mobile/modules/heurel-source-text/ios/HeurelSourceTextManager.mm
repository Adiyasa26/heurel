#import <React/RCTUIManager.h>
#import <React/RCTViewManager.h>

@interface HeurelSourceTextManager : RCTViewManager
@end

@implementation HeurelSourceTextManager

RCT_EXPORT_MODULE(HeurelSourceText)

- (UIView *)view {
  return [[UIView alloc] init];
}

@end

@interface HeurelSourceTextRunManager : RCTViewManager
@end

@implementation HeurelSourceTextRunManager

RCT_EXPORT_MODULE(HeurelSourceTextRun)

- (UIView *)view {
  return nil;
}

@end
