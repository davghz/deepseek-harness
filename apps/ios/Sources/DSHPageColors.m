#import "DSHPageColors.h"

static char ThemeColorContext;

@implementation DSHPageColors {
    WKWebView *_browser;
    __weak UIViewController *_controller;
}

+ (UIColor *)loadingBackground {
    // Match the built-in palettes until the page publishes its theme color.
    return [UIColor colorWithDynamicProvider:^UIColor *(UITraitCollection *traits) {
        if (traits.userInterfaceStyle == UIUserInterfaceStyleDark) {
            return [UIColor colorWithRed:21/255.0 green:21/255.0 blue:23/255.0 alpha:1];
        }
        return UIColor.whiteColor;
    }];
}

- (instancetype)initWithBrowser:(WKWebView *)browser controller:(UIViewController *)controller {
    self = [super init];
    if (self) {
        _browser = browser;
        _controller = controller;
        [_browser addObserver:self forKeyPath:@"themeColor" options:NSKeyValueObservingOptionInitial
                      context:&ThemeColorContext];
    }
    return self;
}

- (void)dealloc {
    [_browser removeObserver:self forKeyPath:@"themeColor" context:&ThemeColorContext];
}

- (void)observeValueForKeyPath:(NSString *)keyPath ofObject:(id)object
                       change:(NSDictionary *)change context:(void *)context {
    if (context != &ThemeColorContext) {
        [super observeValueForKeyPath:keyPath ofObject:object change:change context:context];
        return;
    }
    // ThemePresenter sets theme-color from the computed body background.
    // Leave WebKit's preferred appearance alone so System keeps tracking iOS.
    UIColor *color = _browser.themeColor ?: DSHPageColors.loadingBackground;
    _controller.view.backgroundColor = color;
    _browser.backgroundColor = color;
    _browser.scrollView.backgroundColor = color;
    [_controller setNeedsStatusBarAppearanceUpdate];
}

- (UIStatusBarStyle)statusBarStyle {
    CGFloat r, g, b;
    if (![_browser.themeColor getRed:&r green:&g blue:&b alpha:NULL]) return UIStatusBarStyleDefault;
    return 0.299*r + 0.587*g + 0.114*b < 0.5 ? UIStatusBarStyleLightContent : UIStatusBarStyleDarkContent;
}
@end
