#import "DSHPageColors.h"

static char ThemeColorContext;

@implementation DSHPageColors {
    WKWebView *_browser;
    UIView *_shade;
    UIView *_sidebar;
    CGFloat _fraction;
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
    [_shade removeFromSuperview];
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

- (void)applySidebarBands:(NSArray *)bands {
    if (!bands.count) {
        _fraction = 0;
        _shade.hidden = YES;
        return;
    }
    if (bands.count != 8) return;
    CGFloat values[8];
    for (NSUInteger i = 0; i < bands.count; i++) {
        if (![bands[i] isKindOfClass:NSNumber.class]) return;
        double v = [bands[i] doubleValue];
        if (!isfinite(v) || v < 0 || v > 1) return;
        values[i] = v;
    }
    if (!_shade) {
        _shade = [UIView new];
        _shade.userInteractionEnabled = NO;
        _sidebar = [UIView new];
        [_shade addSubview:_sidebar];
        [_controller.view insertSubview:_shade atIndex:0];
    }
    _fraction = values[0];
    _shade.backgroundColor = [UIColor colorWithRed:values[4] green:values[5] blue:values[6] alpha:values[7]];
    _sidebar.backgroundColor = [UIColor colorWithRed:values[1] green:values[2] blue:values[3] alpha:1];
    _shade.hidden = NO;
    [self layoutBands];
}

- (void)layoutBands {
    if (!_fraction) return;
    _shade.frame = _controller.view.bounds;
    CGFloat boundary = CGRectGetMinX(_browser.frame) + CGRectGetWidth(_browser.frame) * _fraction;
    _sidebar.frame = CGRectMake(0, 0, boundary, CGRectGetHeight(_shade.bounds));
}

- (UIStatusBarStyle)statusBarStyle {
    CGFloat r, g, b;
    if (![_browser.themeColor getRed:&r green:&g blue:&b alpha:NULL]) return UIStatusBarStyleDefault;
    return 0.299*r + 0.587*g + 0.114*b < 0.5 ? UIStatusBarStyleLightContent : UIStatusBarStyleDarkContent;
}
@end
