#import <WebKit/WebKit.h>

/// Paint the space outside the safe area using the current Harness page theme.
@interface DSHPageColors : NSObject
+ (UIColor *)loadingBackground;
- (instancetype)initWithBrowser:(WKWebView *)browser controller:(UIViewController *)controller;
- (void)applySidebarBands:(NSArray *)bands;
- (void)layoutBands;
@property(nonatomic, readonly) UIStatusBarStyle statusBarStyle;
@end
