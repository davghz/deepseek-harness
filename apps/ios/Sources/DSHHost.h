#import <Foundation/Foundation.h>

@class DSHHost;

NS_ASSUME_NONNULL_BEGIN

/// Only accept the Web entry printed by the app's own loopback child.
NSURL * _Nullable DSHEntryURL(NSString *line);
BOOL DSHIsOrigin(NSURL * _Nullable url, NSNumber * _Nullable port);

@protocol DSHHostDelegate <NSObject>
- (void)host:(DSHHost *)host offeredEntry:(NSURL *)url;
- (void)host:(DSHHost *)host didExit:(int)code;
@end

/// A single launch. Process operations and delegate notifications use the main queue.
@interface DSHHost : NSObject
@property(nonatomic, weak, nullable) id<DSHHostDelegate> delegate;
@property(nonatomic, readonly) pid_t pid;
- (instancetype)initWithRuntime:(NSString *)path home:(NSString *)home;
- (int)start;
/// Close the sole writer of the child's lifetime pipe. didExit follows reaping.
- (void)stop;
@end

NS_ASSUME_NONNULL_END
