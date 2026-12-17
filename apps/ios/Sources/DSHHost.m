#import "DSHHost.h"
#import <errno.h>
#import <fcntl.h>
#import <signal.h>
#import <spawn.h>
#import <sys/stat.h>
#import <sys/wait.h>
#import <unistd.h>

BOOL DSHIsOrigin(NSURL *url, NSNumber *port) {
    return port.integerValue > 0 && port.integerValue <= 65535 &&
        [url.scheme isEqualToString:@"http"] && [url.host isEqualToString:@"127.0.0.1"] &&
        [url.port isEqualToNumber:port] && !url.user && !url.password;
}

NSURL *DSHEntryURL(NSString *line) {
    NSString *prefix = @"dsh web: ";
    if (![line hasPrefix:prefix]) return nil;
    NSString *text = [line substringFromIndex:prefix.length];
    if ([text rangeOfCharacterFromSet:NSCharacterSet.whitespaceAndNewlineCharacterSet].location != NSNotFound)
        return nil;
    NSURLComponents *parts = [NSURLComponents componentsWithString:text];
    if (!DSHIsOrigin(parts.URL, parts.port) || ![parts.path isEqualToString:@"/"] ||
        parts.fragment || parts.queryItems.count != 1) return nil;
    NSURLQueryItem *item = parts.queryItems.firstObject;
    if (![item.name isEqualToString:@"token"] || item.value.length == 0) return nil;
    return parts.URL;
}

static int prepareHome(NSString *home) {
    for (NSString *name in @[@"", @"Workspace", @"tmp", @".dsh", @".agents"]) {
        NSString *path = name.length ? [home stringByAppendingPathComponent:name] : home;
        const char *file = path.fileSystemRepresentation;
        if (mkdir(file, 0700) != 0 && errno != EEXIST) return errno;
        struct stat st;
        if (lstat(file, &st) != 0) return errno;
        if (!S_ISDIR(st.st_mode) || st.st_uid != geteuid() || (st.st_mode & 0077)) return EACCES;
    }
    return 0;
}

static int launch(NSString *runtime, NSString *home, int input, int output, pid_t *pid) {
    NSString *node = [runtime stringByAppendingPathComponent:@"node"];
    NSString *owner = [runtime stringByAppendingPathComponent:@"owner.mjs"];
    if (access(node.fileSystemRepresentation, R_OK) || access(owner.fileSystemRepresentation, R_OK) ||
        access("/var/jb/usr/lib/node26/node", X_OK) ||
        access("/var/jb/usr/lib/node26/libios-posix-compat.dylib", R_OK)) return errno;
    char *args[] = {"/var/jb/bin/sh", (char *)node.fileSystemRepresentation,
                    (char *)owner.fileSystemRepresentation, NULL};
    NSArray<NSString *> *values = @[
        @"PATH=/var/jb/usr/bin:/var/jb/bin:/usr/bin:/bin", @"LANG=en_US.UTF-8", @"USER=mobile",
        @"DSH_TELEMETRY_DISABLED=1", @"NO_COLOR=1",
        [@"HOME=" stringByAppendingString:home],
        [NSString stringWithFormat:@"TMPDIR=%@/tmp", home],
        [NSString stringWithFormat:@"DSH_HOME=%@/.dsh", home],
        [NSString stringWithFormat:@"DSH_AGENTS_HOME=%@/.agents", home],
        [NSString stringWithFormat:@"DSH_APP_PID=%d", getpid()]
    ];
    char *env[values.count + 1];
    for (NSUInteger i = 0; i < values.count; i++) env[i] = (char *)values[i].UTF8String;
    env[values.count] = NULL;

    posix_spawnattr_t attributes;
    int result = posix_spawnattr_init(&attributes);
    if (result) return result;
    posix_spawn_file_actions_t actions;
    result = posix_spawn_file_actions_init(&actions);
    if (!result) {
        result = posix_spawnattr_setflags(&attributes, POSIX_SPAWN_CLOEXEC_DEFAULT);
        if (!result) result = posix_spawn_file_actions_adddup2(&actions, input, STDIN_FILENO);
        if (!result) result = posix_spawn_file_actions_adddup2(&actions, output, STDOUT_FILENO);
        if (!result) result = posix_spawn_file_actions_addopen(&actions, STDERR_FILENO, "/dev/null", O_WRONLY, 0);
        if (!result) result = posix_spawn(pid, args[0], &actions, &attributes, args, env);
        posix_spawn_file_actions_destroy(&actions);
    }
    posix_spawnattr_destroy(&attributes);
    return result;
}

@implementation DSHHost {
    NSString *_runtime;
    NSString *_home;
    int _writer;
    dispatch_source_t _reader;
    dispatch_source_t _exit;
    NSMutableData *_line;
    BOOL _discard;
    BOOL _started;
}

- (instancetype)initWithRuntime:(NSString *)path home:(NSString *)home {
    if ((self = [super init])) {
        _runtime = [path copy];
        _home = [home copy];
        _writer = -1;
        _line = [NSMutableData data];
    }
    return self;
}

- (int)start {
    if (_started) return EALREADY;
    _started = YES;
    int error = prepareHome(_home);
    if (error) return error;
    int input[2], output[2];
    if (pipe(input) != 0) return errno;
    if (pipe(output) != 0) {
        error = errno;
        close(input[0]);
        close(input[1]);
        return error;
    }
    if (fcntl(input[1], F_SETFD, FD_CLOEXEC) < 0 || fcntl(output[0], F_SETFL, O_NONBLOCK) < 0) error = errno;
    pid_t child = 0;
    if (!error) error = launch(_runtime, _home, input[0], output[1], &child);
    close(input[0]);
    close(output[1]);
    if (error) {
        close(input[1]);
        close(output[0]);
        return error;
    }
    _pid = child;
    _writer = input[1];
    int fd = output[0];
    dispatch_queue_t queue = dispatch_get_main_queue();
    _reader = dispatch_source_create(DISPATCH_SOURCE_TYPE_READ, fd, 0, queue);
    __weak DSHHost *weakSelf = self;
    dispatch_source_set_event_handler(_reader, ^{ [weakSelf drain:fd]; });
    dispatch_source_set_cancel_handler(_reader, ^{ close(fd); });
    dispatch_resume(_reader);

    // Retain the host through process exit, including when its UI has gone away.
    _exit = dispatch_source_create(DISPATCH_SOURCE_TYPE_PROC, child, DISPATCH_PROC_EXIT, queue);
    dispatch_source_set_event_handler(_exit, ^{ [self reap]; });
    dispatch_source_set_registration_handler(_exit, ^{ [self reap]; });
    dispatch_resume(_exit);
    return 0;
}

- (void)drain:(int)fd {
    // Keep draining after the announcement. A full stdout pipe stalls the server.
    uint8_t bytes[4096];
    for (int batch = 0; batch < 16; batch++) {
        ssize_t length = read(fd, bytes, sizeof(bytes));
        if (length < 0 && errno == EINTR) continue;
        if (length < 0 && errno == EAGAIN) return;
        if (length <= 0) {
            dispatch_source_cancel(_reader);
            return;
        }
        if (!_line || _writer < 0) continue;
        for (ssize_t i = 0; i < length; i++) {
            if (bytes[i] == '\n') {
                NSString *text = [[NSString alloc] initWithData:_line encoding:NSUTF8StringEncoding];
                NSURL *entry = _discard ? nil : DSHEntryURL(text);
                _line.length = 0;
                _discard = NO;
                if (entry) {
                    _line = nil;
                    [self.delegate host:self offeredEntry:entry];
                    break;
                }
            } else if (_line.length >= 8192) {
                _discard = YES;
            } else if (!_discard) {
                [_line appendBytes:bytes + i length:1];
            }
        }
    }
}

- (void)reap {
    if (_pid <= 0) return;
    int status = 0;
    pid_t result;
    do {
        result = waitpid(_pid, &status, WNOHANG);
    } while (result < 0 && errno == EINTR);
    if (!result) return;
    int code = -1;
    if (result > 0 && WIFEXITED(status)) code = WEXITSTATUS(status);
    if (result > 0 && WIFSIGNALED(status)) code = 128 + WTERMSIG(status);
    _pid = 0;
    if (_writer >= 0) close(_writer);
    _writer = -1;
    dispatch_source_cancel(_reader);
    dispatch_source_cancel(_exit);
    _reader = nil;
    _exit = nil;
    _line = nil;
    [self.delegate host:self didExit:code];
}

- (void)stop {
    if (_writer < 0) return;
    close(_writer);
    _writer = -1;
    // A pipe already at EOF when Node creates stdin can miss its end event.
    // Before the Web entry arrives, cancel the startup directly.
    if (_line && _pid > 0) kill(_pid, SIGTERM);
    _line = nil;
    __weak DSHHost *weakSelf = self;
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 7 * NSEC_PER_SEC), dispatch_get_main_queue(), ^{
        DSHHost *host = weakSelf;
        [host reap];
        // Only this queue can reap the single, unreused child identity.
        if (host.pid > 0) kill(host.pid, SIGKILL);
    });
}
@end
