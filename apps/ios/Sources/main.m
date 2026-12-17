#import "DSHController.h"
#import <sys/stat.h>

@interface DSHAppDelegate : UIResponder <UIApplicationDelegate>
@property(nonatomic, strong) UIWindow *window;
@property(nonatomic, strong) DSHController *controller;
@end

@implementation DSHAppDelegate
- (BOOL)application:(UIApplication *)application didFinishLaunchingWithOptions:(NSDictionary *)options {
    self.window = [[UIWindow alloc] initWithFrame:UIScreen.mainScreen.bounds];
    self.controller = [DSHController new];
    self.window.rootViewController = self.controller;
    [self.window makeKeyAndVisible];
    return YES;
}

- (void)applicationDidBecomeActive:(UIApplication *)application {
    [self.controller resume];
}

- (void)applicationDidEnterBackground:(UIApplication *)application {
    [self.controller suspend];
}

- (void)applicationWillTerminate:(UIApplication *)application {
    [self.controller shutdown];
}
@end

int main(int argc, char **argv) {
    @autoreleasepool {
        umask(0077);
        return UIApplicationMain(argc, argv, nil, NSStringFromClass(DSHAppDelegate.class));
    }
}
