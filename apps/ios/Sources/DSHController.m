#import "DSHController.h"
#import "DSHHost.h"
#import "DSHBrowser.h"
#import "DSHPageColors.h"
#import <WebKit/WebKit.h>
#import <unistd.h>

static NSString *const Home = @"/var/mobile/Library/Application Support/DeepSeekHarness";
static NSString *const Connection = @"dshConnection";

@interface DSHController () <DSHHostDelegate, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler>
@end

@implementation DSHController {
    DSHHost *_host;
    WKWebView *_browser;
    WKWebView *_popup;
    DSHPageColors *_colors;
    NSURL *_entry;
    UIView *_cover;
    UIActivityIndicatorView *_spinner;
    UILabel *_message;
    UIButton *_retry;
    NSTimer *_timeout;
    BOOL _foreground;
    BOOL _restartPending;
    BOOL _reloadPending;
    BOOL _wasReady;
    BOOL _loaded;
    BOOL _mounted;
    BOOL _connected;
    BOOL _picker;
    NSString *_failure;
    int _failureCode;
}

- (UIStatusBarStyle)preferredStatusBarStyle {
    return _cover.hidden && _colors ? _colors.statusBarStyle : UIStatusBarStyleDefault;
}

- (void)viewDidLayoutSubviews {
    [super viewDidLayoutSubviews];
    [_colors layoutBands];
}

- (void)viewDidLoad {
    [super viewDidLoad];
    self.view.backgroundColor = DSHPageColors.loadingBackground;
    _cover = [[UIView alloc] initWithFrame:self.view.bounds];
    _cover.autoresizingMask = UIViewAutoresizingFlexibleWidth | UIViewAutoresizingFlexibleHeight;
    _cover.backgroundColor = DSHPageColors.loadingBackground;
    [self.view addSubview:_cover];

    UIImageView *icon = [[UIImageView alloc] initWithImage:[UIImage imageNamed:@"AppIcon60x60"]];
    icon.layer.cornerRadius = 18;
    icon.layer.cornerCurve = kCACornerCurveContinuous;
    icon.clipsToBounds = YES;
    [icon.widthAnchor constraintEqualToConstant:80].active = YES;
    [icon.heightAnchor constraintEqualToConstant:80].active = YES;
    UILabel *title = [UILabel new];
    title.text = [NSBundle.mainBundle objectForInfoDictionaryKey:@"CFBundleDisplayName"];
    title.font = [UIFont preferredFontForTextStyle:UIFontTextStyleTitle2];
    title.adjustsFontForContentSizeCategory = YES;
    title.textAlignment = NSTextAlignmentCenter;
    title.numberOfLines = 0;
    _spinner = [[UIActivityIndicatorView alloc] initWithActivityIndicatorStyle:UIActivityIndicatorViewStyleLarge];
    _spinner.accessibilityLabel = NSLocalizedString(@"loading", nil);
    _spinner.isAccessibilityElement = YES;
    _message = [UILabel new];
    _message.numberOfLines = 0;
    _message.font = [UIFont preferredFontForTextStyle:UIFontTextStyleBody];
    _message.adjustsFontForContentSizeCategory = YES;
    _message.textColor = UIColor.labelColor;
    _message.textAlignment = NSTextAlignmentCenter;
    _retry = [UIButton buttonWithType:UIButtonTypeSystem];
    UIButtonConfiguration *config = UIButtonConfiguration.filledButtonConfiguration;
    config.title = NSLocalizedString(@"retry", nil);
    config.buttonSize = UIButtonConfigurationSizeLarge;
    _retry.configuration = config;
    [_retry addTarget:self action:@selector(retry) forControlEvents:UIControlEventTouchUpInside];

    UIScrollView *scroll = [UIScrollView new];
    scroll.translatesAutoresizingMaskIntoConstraints = NO;
    scroll.contentInsetAdjustmentBehavior = UIScrollViewContentInsetAdjustmentNever;
    [_cover addSubview:scroll];
    UIStackView *stack = [[UIStackView alloc] initWithArrangedSubviews:@[icon, title, _spinner, _message, _retry]];
    stack.axis = UILayoutConstraintAxisVertical;
    stack.alignment = UIStackViewAlignmentCenter;
    stack.spacing = 20;
    stack.translatesAutoresizingMaskIntoConstraints = NO;
    [scroll addSubview:stack];
    UILayoutGuide *safe = _cover.safeAreaLayoutGuide;
    UILayoutGuide *area = scroll.contentLayoutGuide;
    NSLayoutConstraint *fit = [area.heightAnchor constraintEqualToAnchor:scroll.frameLayoutGuide.heightAnchor];
    fit.priority = UILayoutPriorityDefaultLow;
    NSLayoutConstraint *width = [stack.widthAnchor constraintEqualToAnchor:area.widthAnchor constant:-48];
    width.priority = UILayoutPriorityDefaultHigh;
    [NSLayoutConstraint activateConstraints:@[
        [scroll.leadingAnchor constraintEqualToAnchor:safe.leadingAnchor],
        [scroll.trailingAnchor constraintEqualToAnchor:safe.trailingAnchor],
        [scroll.topAnchor constraintEqualToAnchor:safe.topAnchor],
        [scroll.bottomAnchor constraintEqualToAnchor:safe.bottomAnchor],
        [area.widthAnchor constraintEqualToAnchor:scroll.frameLayoutGuide.widthAnchor],
        [area.heightAnchor constraintGreaterThanOrEqualToAnchor:scroll.frameLayoutGuide.heightAnchor],
        [stack.centerXAnchor constraintEqualToAnchor:area.centerXAnchor],
        [stack.centerYAnchor constraintEqualToAnchor:area.centerYAnchor],
        [stack.topAnchor constraintGreaterThanOrEqualToAnchor:area.topAnchor constant:20],
        [stack.widthAnchor constraintLessThanOrEqualToConstant:400],
        [stack.widthAnchor constraintLessThanOrEqualToAnchor:area.widthAnchor constant:-48],
        [_retry.heightAnchor constraintGreaterThanOrEqualToConstant:44], width, fit
    ]];
    [self start];
}

- (void)record:(NSString *)stage code:(int)code {
    NSDictionary *state = @{
        @"stage": stage, @"code": @(code), @"appPID": @(getpid()), @"hostPID": @(_host.pid),
        @"rendered": @(_mounted), @"connected": @(_connected), @"workspaces": @(_picker),
        @"authenticated": @(_loaded)
    };
    NSData *data = [NSJSONSerialization dataWithJSONObject:state options:0 error:nil];
    [data writeToFile:[Home stringByAppendingPathComponent:@"status.json"] atomically:YES];
}

- (void)showLoading {
    _cover.hidden = NO;
    [self setNeedsStatusBarAppearanceUpdate];
    _message.hidden = YES;
    _retry.hidden = YES;
    [_spinner startAnimating];
}

- (void)watchStartup {
    [_timeout invalidate];
    if (!_foreground || _failure || _cover.hidden) return;
    __weak DSHController *weakSelf = self;
    _timeout = [NSTimer scheduledTimerWithTimeInterval:90 repeats:NO block:^(NSTimer *timer) {
        [weakSelf fail:@"timeout" code:ETIMEDOUT];
    }];
}

- (void)start {
    _restartPending = NO;
    _wasReady = NO;
    _failure = nil;
    _loaded = _mounted = _connected = _picker = NO;
    [self showLoading];
    NSString *path = [NSBundle.mainBundle.bundlePath stringByAppendingPathComponent:@"Runtime"];
    _host = [[DSHHost alloc] initWithRuntime:path home:Home];
    _host.delegate = self;
    int code = [_host start];
    if (code) {
        [self fail:@"launch" code:code];
        return;
    }
    [self record:@"starting" code:0];
    [self watchStartup];
}

- (void)discardPopup {
    _popup.UIDelegate = nil;
    [_popup stopLoading];
    _popup = nil;
}

- (void)detachPage {
    [self discardPopup];
    _browser.UIDelegate = nil;
    _browser.navigationDelegate = nil;
    [_browser.configuration.userContentController removeScriptMessageHandlerForName:Connection];
    [_browser stopLoading];
    _colors = nil;
    [_browser removeFromSuperview];
    _browser = nil;
    _entry = nil;
    _reloadPending = NO;
    _loaded = _mounted = _connected = _picker = NO;
}

- (void)fail:(NSString *)key code:(int)code {
    if (_failure) return;
    _failure = key;
    _failureCode = code;
    [_timeout invalidate];
    [self detachPage];
    [_host stop];
    _cover.hidden = NO;
    [self setNeedsStatusBarAppearanceUpdate];
    [_spinner stopAnimating];
    _message.text = NSLocalizedString(key, nil);
    _message.hidden = NO;
    _retry.hidden = NO;
    [self record:key code:code];
    UIAccessibilityPostNotification(UIAccessibilityScreenChangedNotification, _message);
}

- (void)retry {
    if (!_failure) return;
    [self showLoading];
    // A failed launch can still be closing its session files.
    if (_host.pid) _restartPending = YES;
    else [self start];
}

- (void)host:(DSHHost *)host didExit:(int)code {
    if (host != _host) return;
    // A socket close may arrive before process exit. Only restart a host
    // that reached readiness, or one the user explicitly retried.
    if (_restartPending || (_wasReady && !_failure)) {
        [self detachPage];
        [self showLoading];
        _restartPending = YES;
        [self record:@"restarting" code:code];
        if (_foreground) [self start];
    } else if (!_failure) {
        [self fail:@"exit" code:code];
    } else {
        [self record:_failure code:_failureCode];
    }
}

- (void)loadEntry {
    // WebKit can discard both the renderer and its nonpersistent cookies.
    // Start at this host's login URL and let it redirect to the clean page.
    NSURLRequest *request = [NSURLRequest requestWithURL:_entry
        cachePolicy:NSURLRequestReloadIgnoringLocalCacheData timeoutInterval:40];
    if (![_browser loadRequest:request]) [self fail:@"page" code:WKErrorWebViewInvalidated];
}

- (void)host:(DSHHost *)host offeredEntry:(NSURL *)url {
    if (host != _host || _failure) return;
    _entry = url;
    WKWebViewConfiguration *config = [WKWebViewConfiguration new];
    // The authorization RPC can outlive WebKit's transient user activation.
    // The UI delegate limits new windows to the active loopback document.
    config.preferences.javaScriptCanOpenWindowsAutomatically = YES;
    config.websiteDataStore = WKWebsiteDataStore.nonPersistentDataStore;
    NSString *file = [NSBundle.mainBundle pathForResource:@"Connection" ofType:@"js"];
    NSString *js = [NSString stringWithContentsOfFile:file encoding:NSUTF8StringEncoding error:nil];
    if (!js.length) {
        [self fail:@"page" code:ENOENT];
        return;
    }
    WKUserScript *monitor = [[WKUserScript alloc] initWithSource:js
        injectionTime:WKUserScriptInjectionTimeAtDocumentStart forMainFrameOnly:YES];
    [config.userContentController addUserScript:monitor];
    [config.userContentController addScriptMessageHandler:self name:Connection];
    _browser = [[WKWebView alloc] initWithFrame:CGRectZero configuration:config];
    _browser.navigationDelegate = self;
    _browser.UIDelegate = self;
    _browser.allowsLinkPreview = NO;
    _browser.opaque = NO;
    _colors = [[DSHPageColors alloc] initWithBrowser:_browser controller:self];
    _browser.scrollView.contentInsetAdjustmentBehavior = UIScrollViewContentInsetAdjustmentNever;
    _browser.translatesAutoresizingMaskIntoConstraints = NO;
    [self.view insertSubview:_browser belowSubview:_cover];
    UILayoutGuide *safe = self.view.safeAreaLayoutGuide;
    [NSLayoutConstraint activateConstraints:@[
        [_browser.topAnchor constraintEqualToAnchor:safe.topAnchor],
        [_browser.bottomAnchor constraintEqualToAnchor:safe.bottomAnchor],
        [_browser.leadingAnchor constraintEqualToAnchor:safe.leadingAnchor],
        [_browser.trailingAnchor constraintEqualToAnchor:safe.trailingAnchor]
    ]];
    [self record:@"loading" code:0];
    [self loadEntry];
}

- (BOOL)trustedOpener:(WKNavigationAction *)action {
    return _foreground && _loaded && !_reloadPending && !_failure && action.sourceFrame.mainFrame &&
        DSHIsOrigin(action.sourceFrame.request.URL, _entry.port) && DSHIsOrigin(_browser.URL, _entry.port);
}

- (void)openExternal:(NSURL *)target popup:(BOOL)popup {
    if (!_foreground || !_loaded || self.presentedViewController) return;
    DSHBrowserRoute route = DSHBrowserDestination(target, popup);
    if (route == DSHBrowserReject) return;
    if (route == DSHBrowserAuthorize) {
        [UIApplication.sharedApplication openURL:target options:@{} completionHandler:nil];
        return;
    }
    UIAlertController *alert = [UIAlertController alertControllerWithTitle:NSLocalizedString(@"external", nil)
        message:target.host preferredStyle:UIAlertControllerStyleAlert];
    [alert addAction:[UIAlertAction actionWithTitle:NSLocalizedString(@"cancel", nil)
        style:UIAlertActionStyleCancel handler:nil]];
    [alert addAction:[UIAlertAction actionWithTitle:NSLocalizedString(@"open", nil)
        style:UIAlertActionStyleDefault handler:^(UIAlertAction *a) {
            [UIApplication.sharedApplication openURL:target options:@{} completionHandler:nil];
        }]];
    [self presentViewController:alert animated:YES completion:nil];
}

- (WKWebView *)webView:(WKWebView *)webView createWebViewWithConfiguration:(WKWebViewConfiguration *)config
    forNavigationAction:(WKNavigationAction *)action windowFeatures:(WKWindowFeatures *)features {
    if (webView != _browser || action.targetFrame || ![self trustedOpener:action]) return nil;
    NSURL *target = action.request.URL;
    if (![target.absoluteString isEqualToString:@"about:blank"]) {
        [self openExternal:target popup:action.navigationType != WKNavigationTypeLinkActivated];
        return nil;
    }
    // BrowserLogin opens a blank window during the tap and calls location.replace
    // when the host replies. Keep one WindowProxy alive without displaying a view.
    [self discardPopup];
    _popup = [[WKWebView alloc] initWithFrame:CGRectZero configuration:config];
    _popup.navigationDelegate = self;
    _popup.UIDelegate = self;
    return _popup;
}

- (void)webViewDidClose:(WKWebView *)view {
    if (view == _popup) [self discardPopup];
}

- (void)webView:(WKWebView *)webView decidePolicyForNavigationAction:(WKNavigationAction *)action
    decisionHandler:(void (^)(WKNavigationActionPolicy))decide {
    NSURL *target = action.request.URL;
    if (webView == _popup) {
        if (action.targetFrame.mainFrame && [target.absoluteString isEqualToString:@"about:blank"]) {
            decide(WKNavigationActionPolicyAllow);
            return;
        }
        decide(WKNavigationActionPolicyCancel);
        // A successful sign-in drops its JS reference without calling close().
        [self discardPopup];
        if (action.targetFrame.mainFrame) [self openExternal:target popup:YES];
        return;
    }
    if (webView != _browser) {
        decide(WKNavigationActionPolicyCancel);
        return;
    }
    if (!action.targetFrame) {
        // A new window must reach WKUIDelegate. Never load it in the workspace.
        decide([self trustedOpener:action] ? WKNavigationActionPolicyAllow : WKNavigationActionPolicyCancel);
        return;
    }
    if (DSHIsOrigin(target, _entry.port) ||
        (!action.targetFrame.mainFrame && [target.scheme isEqualToString:@"about"])) {
        decide(WKNavigationActionPolicyAllow);
        return;
    }
    decide(WKNavigationActionPolicyCancel);
    if (action.navigationType == WKNavigationTypeLinkActivated && [self trustedOpener:action]) {
        [self openExternal:target popup:NO];
    }
}

- (void)webView:(WKWebView *)view decidePolicyForNavigationResponse:(WKNavigationResponse *)navigation
    decisionHandler:(void (^)(WKNavigationResponsePolicy))decide {
    if (view != _browser) {
        BOOL blank = view == _popup && [navigation.response.URL.absoluteString isEqualToString:@"about:blank"];
        decide(blank ? WKNavigationResponsePolicyAllow : WKNavigationResponsePolicyCancel);
        return;
    }
    if (navigation.forMainFrame) {
        NSHTTPURLResponse *response = (NSHTTPURLResponse *)navigation.response;
        if (![response isKindOfClass:NSHTTPURLResponse.class] || !DSHIsOrigin(response.URL, _entry.port) ||
            response.statusCode != 200 || ![response.URL.path isEqualToString:@"/"] || response.URL.query) {
            decide(WKNavigationResponsePolicyCancel);
            [self fail:@"page" code:[response isKindOfClass:NSHTTPURLResponse.class] ? (int)response.statusCode : -1];
            return;
        }
    }
    decide(WKNavigationResponsePolicyAllow);
}

- (void)webView:(WKWebView *)view didCommitNavigation:(WKNavigation *)navigation {
    if (view == _browser) [self discardPopup];
}

- (void)webView:(WKWebView *)view didFinishNavigation:(WKNavigation *)navigation {
    if (_reloadPending || view != _browser || !DSHIsOrigin(view.URL, _entry.port)) return;
    _loaded = [view.URL.path isEqualToString:@"/"] && !view.URL.query;
    [self updateReadiness];
}

- (void)userContentController:(WKUserContentController *)controller didReceiveScriptMessage:(WKScriptMessage *)message {
    if (_reloadPending || message.webView != _browser || !message.frameInfo.mainFrame ||
        !DSHIsOrigin(message.frameInfo.request.URL, _entry.port)) return;
    if ([message.body isKindOfClass:NSDictionary.class]) {
        id bands = message.body[@"bands"];
        if ([bands isKindOfClass:NSArray.class]) [_colors applySidebarBands:bands];
        return;
    }
    NSArray *state = message.body;
    if (![state isKindOfClass:NSArray.class] || state.count != 3) return;
    for (id value in state) if (![value isKindOfClass:NSNumber.class]) return;
    _mounted = [state[0] boolValue];
    _connected = [state[1] boolValue];
    _picker = [state[2] boolValue];
    [self updateReadiness];
}

- (void)updateReadiness {
    if (_failure || !_browser) return;
    if (_loaded && _mounted && _connected) {
        [_timeout invalidate];
        _wasReady = YES;
        BOOL showingCover = !_cover.hidden;
        _cover.hidden = YES;
        if (showingCover) [self setNeedsStatusBarAppearanceUpdate];
        [_spinner stopAnimating];
        [self record:@"ready" code:0];
    } else {
        [self record:_cover.hidden ? @"reconnecting" : @"loading" code:0];
        [self watchConnection];
    }
}

- (void)watchConnection {
    // Let the gateway reconnect first. Reload against the same host if
    // the foreground page stays disconnected.
    if (!_foreground || !_cover.hidden || _connected || _timeout.valid) return;
    __weak DSHController *weakSelf = self;
    _timeout = [NSTimer scheduledTimerWithTimeInterval:12 repeats:NO block:^(NSTimer *timer) {
        [weakSelf recoverPage:ETIMEDOUT];
    }];
}

- (void)reloadIfActive {
    if (!_foreground || !_reloadPending) return;
    _reloadPending = NO;
    [self watchStartup];
    [self loadEntry];
}

- (void)webViewWebContentProcessDidTerminate:(WKWebView *)view {
    if (view == _popup) [self discardPopup];
    if (view == _browser) [self recoverPage:WKErrorWebContentProcessTerminated];
}

- (void)recoverPage:(int)code {
    if (_reloadPending || _failure || !_browser) return;
    // Keep the same host and Web view. A second loss before
    // navigation completes falls back to the explicit retry button.
    if (!_loaded || !_entry) {
        [self fail:@"page" code:code];
        return;
    }
    _loaded = _mounted = _connected = _picker = NO;
    [self discardPopup];
    [_colors applySidebarBands:@[]];
    _reloadPending = YES;
    [self showLoading];
    [self record:@"recovering" code:code];
    [self reloadIfActive];
}

- (void)webView:(WKWebView *)view didFailNavigation:(WKNavigation *)nav withError:(NSError *)error {
    if (_browser != view || error.code == NSURLErrorCancelled) return;
    if ([error.domain isEqualToString:WKErrorDomain] && error.code == WKErrorWebContentProcessTerminated) {
        [self webViewWebContentProcessDidTerminate:view];
        return;
    }
    [self fail:@"page" code:(int)error.code];
}

- (void)webView:(WKWebView *)view didFailProvisionalNavigation:(WKNavigation *)nav withError:(NSError *)error {
    [self webView:view didFailNavigation:nav withError:error];
}

- (void)resume {
    _foreground = YES;
    if (_restartPending && !_host.pid) [self start];
    else if (_reloadPending) [self reloadIfActive];
    else if (_cover.hidden) [self watchConnection];
    else [self watchStartup];
}

- (void)suspend {
    _foreground = NO;
    [_timeout invalidate];
}

- (void)shutdown {
    [_timeout invalidate];
    [self detachPage];
    _host.delegate = nil;
    [_host stop];
    [self record:@"terminating" code:0];
}
@end
