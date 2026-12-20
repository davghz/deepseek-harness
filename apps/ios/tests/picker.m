// Run a disposable Web profile in the phone's actual WebKit, with no model calls.
#import "DSHHost.h"
#import "DSHPageColors.h"
#import <WebKit/WebKit.h>
#import <signal.h>

@interface PickerObserver : NSObject <DSHHostDelegate, WKNavigationDelegate, WKScriptMessageHandler>
@property(nonatomic, strong) WKWebView *view;
@property(nonatomic, strong) UIViewController *screen;
@property(nonatomic, strong) DSHPageColors *colors;
@property(nonatomic, copy) NSString *probe;
@property(nonatomic, copy) NSString *connection;
@property(nonatomic, copy) NSNumber *port;
@property(nonatomic, copy) NSString *stage;
@property(nonatomic, copy) NSString *layout;
@property(nonatomic) BOOL exited;
@property(nonatomic) BOOL checking;
@property(nonatomic) BOOL failed;
@property(nonatomic) BOOL passed;
@property(nonatomic) int status;
@end

@implementation PickerObserver
- (void)host:(DSHHost *)host offeredEntry:(NSURL *)url {
    self.port = url.port;
    WKWebViewConfiguration *config = [WKWebViewConfiguration new];
    config.websiteDataStore = WKWebsiteDataStore.nonPersistentDataStore;
    WKUserScript *monitor = [[WKUserScript alloc] initWithSource:self.connection
        injectionTime:WKUserScriptInjectionTimeAtDocumentStart forMainFrameOnly:YES];
    [config.userContentController addUserScript:monitor];
    [config.userContentController addScriptMessageHandler:self name:@"dshConnection"];
    self.view = [[WKWebView alloc] initWithFrame:CGRectMake(0, 0, 375, 734) configuration:config];
    self.view.navigationDelegate = self;
    self.screen = [UIViewController new];
    self.screen.view.frame = CGRectMake(0, 0, 375, 812);
    self.view.frame = CGRectMake(0, 44, 375, 734);
    [self.screen.view addSubview:self.view];
    self.colors = [[DSHPageColors alloc] initWithBrowser:self.view controller:self.screen];
    self.stage = @"loading";
    [self.view loadRequest:[NSURLRequest requestWithURL:url]];
}
- (void)userContentController:(WKUserContentController *)controller didReceiveScriptMessage:(WKScriptMessage *)message {
    if (message.webView != self.view || !message.frameInfo.mainFrame ||
        !DSHIsOrigin(message.frameInfo.request.URL, self.port) ||
        ![message.body isKindOfClass:NSDictionary.class]) return;
    id bands = message.body[@"bands"];
    if ([bands isKindOfClass:NSArray.class]) [self.colors applySidebarBands:bands];
}
- (void)host:(DSHHost *)host didExit:(int)code {
    self.status = code;
    self.exited = YES;
}
- (void)webViewWebContentProcessDidTerminate:(WKWebView *)view {
    self.failed = YES;
}
- (BOOL)matchesTheme:(BOOL)dark {
    CGFloat r, g, b, a;
    if (![self.screen.view.backgroundColor getRed:&r green:&g blue:&b alpha:&a]) return NO;
    UIStatusBarStyle expected = dark ? UIStatusBarStyleLightContent : UIStatusBarStyleDarkContent;
    return self.colors.statusBarStyle == expected && a == 1
        && round(r * 255) == (dark ? 21 : 255) && round(g * 255) == (dark ? 21 : 255)
        && round(b * 255) == (dark ? 23 : 255);
}
- (BOOL)matchesSidebar:(BOOL)dark {
    UIView *shade = self.screen.view.subviews.firstObject;
    UIView *sidebar = shade.subviews.firstObject;
    if (shade == self.view || shade.hidden || shade.userInteractionEnabled ||
        !CGRectEqualToRect(shade.frame, self.screen.view.bounds) ||
        !CGRectEqualToRect(sidebar.frame, CGRectMake(0, 0, 280, 812)) ||
        !CGRectEqualToRect(self.view.frame, CGRectMake(0, 44, 375, 734))) return NO;
    CGFloat r, g, b, a;
    if (![shade.backgroundColor getRed:&r green:&g blue:&b alpha:&a] ||
        r || g || b || round(a * 255) != (dark ? 128 : 61)) return NO;
    return [sidebar.backgroundColor getRed:&r green:&g blue:&b alpha:&a] && a == 1
        && round(r * 255) == (dark ? 27 : 249) && round(g * 255) == (dark ? 27 : 250)
        && round(b * 255) == (dark ? 28 : 251);
}
- (void)readLayout {
    // An offscreen page can suspend between the DOM mutation and WebKit's
    // theme-color notification. Read the computed layout while waiting for
    // UIKit, and keep the last sample for timeout diagnostics.
    self.checking = YES;
    NSString *script = @"[getComputedStyle(document.body).backgroundColor,"
                        "document.querySelector('meta[name=theme-color]').content,"
                        "document.querySelector('[data-sidebar-mask]').nextElementSibling"
                        ".getBoundingClientRect().right].join(' / ')";
    [self.view evaluateJavaScript:script completionHandler:^(id value, NSError *error) {
        self.checking = NO;
        if (error || ![value isKindOfClass:NSString.class]) self.failed = YES;
        else self.layout = value;
    }];
}
- (void)check {
    if (!self.view || self.checking || !self.view.URL || self.view.URL.query.length) return;
    NSString *script = self.probe;
    if ([self.stage isEqualToString:@"light edges"]) {
        if (![self matchesTheme:NO]) return [self readLayout];
        script = @"document.querySelector('[data-sidebar-opener]').click(); 'light sidebar'";
    } else if ([self.stage isEqualToString:@"light sidebar"]) {
        if (![self matchesSidebar:NO]) return [self readLayout];
        script = @"document.body.toggleAttribute('data-ds-dark-theme',true);"
                  "document.querySelector('meta[name=theme-color]').content=getComputedStyle(document.body).backgroundColor;"
                  "'dark sidebar'";
    } else if ([self.stage isEqualToString:@"dark sidebar"]) {
        if (![self matchesTheme:YES] || ![self matchesSidebar:YES]) return [self readLayout];
        script = @"document.querySelector('[data-sidebar-mask]').click(); 'dark edges'";
    } else if ([self.stage isEqualToString:@"dark edges"]) {
        self.passed = [self matchesTheme:YES] && self.screen.view.subviews.firstObject.hidden;
        if (!self.passed) [self readLayout];
        return;
    }
    self.checking = YES;
    [self.view evaluateJavaScript:script completionHandler:^(id value, NSError *error) {
        self.checking = NO;
        if (error || ![value isKindOfClass:NSString.class]) {
            self.failed = YES;
            return;
        }
        self.stage = value;
    }];
}
@end

int main(int argc, char **argv) {
    @autoreleasepool {
        if (argc != 3) return 2;
        PickerObserver *observer = [PickerObserver new];
        observer.stage = @"launch";
        observer.probe = [NSString stringWithContentsOfFile:@"tests/picker.js"
            encoding:NSUTF8StringEncoding error:nil];
        NSString *app = [@(argv[1]) stringByDeletingLastPathComponent];
        observer.connection = [NSString stringWithContentsOfFile:[app stringByAppendingPathComponent:@"Connection.js"]
            encoding:NSUTF8StringEncoding error:nil];
        DSHHost *host = [[DSHHost alloc] initWithRuntime:@(argv[1]) home:@(argv[2])];
        host.delegate = observer;
        if (!observer.probe.length || !observer.connection.length || [host start]) return 2;
        NSDate *deadline = [NSDate dateWithTimeIntervalSinceNow:100];
        while (!observer.failed && !observer.passed && !observer.exited && deadline.timeIntervalSinceNow > 0) {
            @autoreleasepool {
                [observer check];
                [[NSRunLoop currentRunLoop] runUntilDate:[NSDate dateWithTimeIntervalSinceNow:0.25]];
            }
        }
        BOOL ok = observer.passed && !observer.failed && !observer.exited;
        [observer.view.configuration.userContentController removeScriptMessageHandlerForName:@"dshConnection"];
        [observer.view stopLoading];
        [host stop];
        deadline = [NSDate dateWithTimeIntervalSinceNow:12];
        while (!observer.exited && deadline.timeIntervalSinceNow > 0) {
            [[NSRunLoop currentRunLoop] runUntilDate:[NSDate dateWithTimeIntervalSinceNow:0.05]];
        }
        if (!ok || !observer.exited || (observer.status != 0 && observer.status != 128 + SIGTERM)) {
            fprintf(stderr, "Picker check failed during %s, host exit %d, page layout %s\n",
                observer.stage.UTF8String, observer.status, observer.layout.UTF8String ?: "unavailable");
            return 1;
        }
        puts("PASS  WebKit workspace, visible model name, Claude selection and light/dark edges with sidebar open and closed");
    }
    return 0;
}
