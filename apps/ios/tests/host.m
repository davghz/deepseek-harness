#import "DSHHost.h"
#import "DSHBrowser.h"
#import <errno.h>
#import <signal.h>
#import <unistd.h>

#define CHECK(value) do { if (!(value)) { fprintf(stderr, "Host test failed on line %d\n", __LINE__); exit(1); } } while (0)

@interface HostObserver : NSObject <DSHHostDelegate>
@property(nonatomic) BOOL ready;
@property(nonatomic) BOOL exited;
@property(nonatomic) int code;
@end

@implementation HostObserver
- (void)host:(DSHHost *)host offeredEntry:(NSURL *)url {
    CHECK(!self.ready && host.pid > 1 && DSHIsOrigin(url, url.port));
    self.ready = YES;
}
- (void)host:(DSHHost *)host didExit:(int)code {
    CHECK(host.pid == 0 && !self.exited);
    self.code = code;
    self.exited = YES;
}
@end

static void runUntil(BOOL (^condition)(void), NSTimeInterval allowance) {
    NSDate *end = [NSDate dateWithTimeIntervalSinceNow:allowance];
    while (!condition() && end.timeIntervalSinceNow > 0) {
        @autoreleasepool {
            [[NSRunLoop currentRunLoop] runUntilDate:[NSDate dateWithTimeIntervalSinceNow:0.05]];
        }
    }
    CHECK(condition());
}

static void checkBrowserPolicy(void) {
    NSURLComponents *page = [NSURLComponents componentsWithString:@"https://platform.deepseek.com"];
    page.path = @"/dsh/authorize";
    page.query = @"theme=dark";
    CHECK(DSHBrowserDestination(page.URL, YES) == DSHBrowserAuthorize);
    CHECK(DSHBrowserDestination(page.URL, NO) == DSHBrowserConfirm);
    page.port = @443;
    CHECK(DSHBrowserDestination(page.URL, YES) == DSHBrowserAuthorize);
    page.port = @8443;
    CHECK(DSHBrowserDestination(page.URL, YES) == DSHBrowserConfirm);
    page.port = nil;
    page.host = @"platform.deepseek.com.example.invalid";
    CHECK(DSHBrowserDestination(page.URL, YES) == DSHBrowserConfirm);
    page.host = @"platform.deepseek.com";
    page.path = @"/";
    CHECK(DSHBrowserDestination(page.URL, YES) == DSHBrowserConfirm);
    for (NSString *url in @[@"about:blank", @"file:///tmp/", @"http://127.0.0.1/",
                            @"https://user@example.invalid/", @"custom:link"]) {
        CHECK(DSHBrowserDestination([NSURL URLWithString:url], YES) == DSHBrowserReject);
    }
    puts("PASS  Account popup handoff, external confirmation and rejected destinations");
}

int main(int argc, char **argv) {
    @autoreleasepool {
        CHECK(argc == 3);
        checkBrowserPolicy();
        NSString *runtime = @(argv[1]);
        NSString *home = @(argv[2]);
        CHECK(DSHEntryURL(@"dsh web: http://127.0.0.1:4810/?token=synthetic"));
        CHECK(!DSHIsOrigin([NSURL URLWithString:@"http://127.0.0.1:4810/"], @4811));
        NSArray *invalid = @[
            @"http://127.0.0.1:4810/?token=synthetic", @"dsh web: https://example.invalid:4810/?token=a",
            @"dsh web: http://127.0.0.1/?token=x", @"dsh web: http://127.0.0.1:70000/?token=x",
            @"dsh web: http://127.0.0.1:4810/?token=", @"dsh web: http://127.0.0.1:4810/page?token=x",
            @"dsh web: http://127.0.0.1:4810/?token=a&token=b", @"dsh web: http://127.0.0.1:4810/?token=x#f",
            @"dsh web: http://user@127.0.0.1:4810/?token=a", @"dsh web: http://127.0.0.1:4810/?other=a"
        ];
        for (NSString *line in invalid) CHECK(!DSHEntryURL(line));
        DSHHost *missing = [[DSHHost alloc] initWithRuntime:@"/missing-runtime" home:home];
        CHECK([missing start] == ENOENT && !missing.pid);
        puts("PASS  Entry parser, origin checks and missing runtime");
        for (int round = 0; round < 3; round++) {
            DSHHost *host = [[DSHHost alloc] initWithRuntime:runtime home:home];
            HostObserver *observer = [HostObserver new];
            host.delegate = observer;
            CHECK(![host start]);
            CHECK([host start] == EALREADY);
            pid_t pid = host.pid;
            if (round) {
                runUntil(^{ return (BOOL)(observer.ready || observer.exited); }, 90);
                if (observer.exited) fprintf(stderr, "Early child exit %d\n", observer.code);
                CHECK(observer.ready);
            }
            [host stop];
            [host stop];
            runUntil(^{ return observer.exited; }, 12);
            CHECK(kill(pid, 0) == -1 && errno == ESRCH);
            if (observer.code != 0 && observer.code != 128 + SIGTERM) fprintf(stderr, "Child exit %d\n", observer.code);
            CHECK(!observer.code || observer.code == 128 + SIGTERM);
            printf("PASS  Native launch %d, exit %d, child reaped\n", round + 1, observer.code);
        }
    }
    return 0;
}
