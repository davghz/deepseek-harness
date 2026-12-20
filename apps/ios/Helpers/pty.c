/* One rootless iOS terminal. File descriptors 0/1 carry PTY bytes and 3
 * carries the host's line-oriented control protocol. */
#include <errno.h>
#include <fcntl.h>
#include <limits.h>
#include <mach-o/dyld.h>
#include <signal.h>
#include <spawn.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/ioctl.h>
#include <sys/select.h>
#include <sys/wait.h>
#include <termios.h>
#include <time.h>
#include <unistd.h>
#include <util.h>

enum { CONTROL = 3, SLAVE = 4, DEFAULT_GRACE_MS = 250 };

static volatile sig_atomic_t interrupted;
static void stop(int signal_number) {
    interrupted = signal_number;
}

static int64_t milliseconds(void) {
    struct timespec now;
    clock_gettime(CLOCK_MONOTONIC, &now);
    return (int64_t)now.tv_sec * 1000 + now.tv_nsec / 1000000;
}

static bool report(const char *format, int value) {
    char line[64];
    int length = snprintf(line, sizeof(line), format, value);
    ssize_t count;
    do {
        count = write(CONTROL, line, length);
    } while (count < 0 && errno == EINTR);
    return count == length;
}

static bool number(const char *s, int min, int max, int *result) {
    if (!s || *s < '0' || *s > '9') return false;
    char *end;
    errno = 0;
    long value = strtol(s, &end, 10);
    if (errno || *end || value < min || value > max) return false;
    *result = (int)value;
    return true;
}

static bool geometry(const char *columns, const char *rows, struct winsize *size) {
    int width, height;
    if (!number(columns, 1, USHRT_MAX, &width) || !number(rows, 1, USHRT_MAX, &height)) return false;
    *size = (struct winsize){ .ws_col = width, .ws_row = height };
    return true;
}

/* In the child, 3 is a private startup pipe. Its EOF acknowledges exec.
 * The target inherits only the three slave descriptors. */
static int child(char **command) {
    if (fcntl(CONTROL, F_SETFD, FD_CLOEXEC) == 0 && login_tty(SLAVE) == 0 &&
        tcsetpgrp(STDIN_FILENO, getpgrp()) == 0)
        execvp(command[0], command);
    int error = errno;
    while (write(CONTROL, &error, sizeof(error)) < 0 && errno == EINTR) {}
    return 127;
}

static int launch(int slave, char **argv, char **environment, pid_t *pid) {
    char path[PATH_MAX];
    uint32_t length = sizeof(path);
    if (_NSGetExecutablePath(path, &length) != 0) return ENAMETOOLONG;
    int ready[2];
    if (pipe(ready) < 0) return errno;
    posix_spawnattr_t attrs;
    posix_spawn_file_actions_t actions;
    int error = posix_spawnattr_init(&attrs);
    if (error) goto finish;
    error = posix_spawn_file_actions_init(&actions);
    if (error) goto cleanup;
    /* Shell job control cannot inherit a Node host's blocked or ignored signals. */
    sigset_t mask, defaults;
    sigemptyset(&mask);
    sigfillset(&defaults);
    sigdelset(&defaults, SIGKILL);
    sigdelset(&defaults, SIGSTOP);
    error = posix_spawnattr_setsigmask(&attrs, &mask);
    if (!error) error = posix_spawnattr_setsigdefault(&attrs, &defaults);
    if (!error) error = posix_spawnattr_setflags(&attrs, POSIX_SPAWN_CLOEXEC_DEFAULT |
                                                  POSIX_SPAWN_SETSIGMASK | POSIX_SPAWN_SETSIGDEF);
    if (!error) error = posix_spawn_file_actions_adddup2(&actions, slave, SLAVE);
    if (!error) error = posix_spawn_file_actions_adddup2(&actions, ready[1], CONTROL);
    argv[1] = path;
    argv[2] = "--child";
    if (!error) error = posix_spawn(pid, path, &actions, &attrs, argv + 1, environment);
    posix_spawn_file_actions_destroy(&actions);
cleanup:
    posix_spawnattr_destroy(&attrs);
finish:
    close(ready[1]);
    if (!error) {
        ssize_t n;
        do {
            n = read(ready[0], &error, sizeof(error));
        } while (n < 0 && errno == EINTR && !interrupted);
        if (n < 0) error = errno;
        else if (n && n != sizeof(error)) error = EIO;
        if (error) {
            kill(*pid, SIGKILL);
            while (waitpid(*pid, NULL, 0) < 0 && errno == EINTR) {}
        }
    }
    close(ready[0]);
    return error;
}

static pid_t foreground(int master, pid_t pid) {
    if (tcgetsid(master) != pid) return 0;
    pid_t group = tcgetpgrp(master);
    return group > 1 && group != getpgrp() ? group : 0;
}

/* Only the driver decides which job currently owns the terminal. The host
 * can request a supported signal, never a target PID. */
static bool command(char *line, pid_t pid, int master, int *grace) {
    char *state;
    char *verb = strtok_r(line, " ", &state);
    char *first = strtok_r(NULL, " ", &state);
    char *second = strtok_r(NULL, " ", &state);
    if (!verb || strtok_r(NULL, " ", &state)) return report("FAILED %d\n", EINVAL);
    if (!strcmp(verb, "INSPECT") && !first)
        return report("FOREGROUND %d\n", foreground(master, pid));
    struct winsize size;
    if (!strcmp(verb, "RESIZE") && geometry(first, second, &size)) {
        if (ioctl(master, TIOCSWINSZ, &size) != 0) return report("FAILED %d\n", errno);
        return report("RESIZED\n", 0);
    }
    int sig;
    if (!strcmp(verb, "SIGNAL") && !second && number(first, 1, NSIG - 1, &sig) &&
        (sig == SIGINT || sig == SIGTERM || sig == SIGKILL || sig == SIGTSTP || sig == SIGHUP)) {
        pid_t group = foreground(master, pid);
        if (!group) return report("FAILED %d\n", ESRCH);
        if (group == pid && sig == SIGKILL) return report("FAILED %d\n", EPERM);
        if (killpg(group, sig) != 0) return report("FAILED %d\n", errno);
        return report("SIGNALED %d\n", group);
    }
    if (!strcmp(verb, "CLOSE") && !second && (!first || number(first, 0, INT_MAX, grace))) return false;
    return report("FAILED %d\n", EINVAL);
}

typedef struct {
    char data[8192];
    size_t offset, length;
} Buffer;

static bool transient(void) {
    return errno == EAGAIN || errno == EINTR;
}

static bool flush(int fd, Buffer *queue) {
    ssize_t n = write(fd, queue->data + queue->offset, queue->length);
    if (n < 0) return transient();
    queue->offset += n;
    queue->length -= n;
    return n > 0;
}

static bool receive(int fd, Buffer *queue) {
    ssize_t n = read(fd, queue->data, sizeof(queue->data));
    if (n < 0) return transient();
    queue->offset = 0;
    queue->length = n;
    return n > 0;
}

static void terminate(pid_t pid, int master, int grace, int *status) {
    pid_t job = foreground(master, pid);
    if (job && job != pid) killpg(job, SIGTERM);
    killpg(pid, SIGTERM);
    int64_t deadline = milliseconds() + grace;
    while (milliseconds() < deadline) {
        pid_t result = waitpid(pid, status, WNOHANG);
        if (result == pid || (result < 0 && errno == ECHILD)) return;
        usleep(10000);
    }
    job = foreground(master, pid);
    if (job && job != pid) killpg(job, SIGKILL);
    killpg(pid, SIGKILL);
    while (waitpid(pid, status, 0) < 0 && errno == EINTR) {}
}

static int relay(pid_t pid, int master, pid_t owner) {
    Buffer input = {0}, output = {0};
    char line[96];
    size_t used = 0;
    int status = 0, grace = DEFAULT_GRACE_MS;
    bool ended = false;
    if (!report("READY %d\n", pid)) goto done;
    while (!interrupted && getppid() == owner) {
        if (!ended) ended = waitpid(pid, &status, WNOHANG) == pid;
        /* Drain bytes queued by a short-lived command, even if a separate
         * job still has the slave open after the shell has exited. */
        if (ended && !output.length) {
            if (!receive(master, &output) || !output.length) break;
        }
        fd_set rd, wr;
        FD_ZERO(&rd);
        FD_ZERO(&wr);
        FD_SET(CONTROL, &rd);
        if (!ended) {
            if (input.length) FD_SET(master, &wr);
            else FD_SET(STDIN_FILENO, &rd);
        }
        if (output.length) FD_SET(STDOUT_FILENO, &wr);
        else FD_SET(master, &rd);
        struct timeval timeout = { .tv_usec = 100000 };
        int ready = select(master + 1, &rd, &wr, NULL, &timeout);
        if (ready < 0 && errno == EINTR) continue;
        if (ready < 0) break;
        if (FD_ISSET(CONTROL, &rd)) {
            char data[512];
            ssize_t count = read(CONTROL, data, sizeof(data));
            if (count < 0 && transient()) continue;
            if (count <= 0) break;
            if (ended) continue;
            for (ssize_t i = 0; i < count; ++i) {
                if (data[i] == '\n') {
                    line[used] = 0;
                    if (!command(line, pid, master, &grace)) goto done;
                    used = 0;
                } else {
                    if (!data[i] || used == sizeof(line) - 1) goto done;
                    line[used++] = data[i];
                }
            }
        }
        if (FD_ISSET(STDOUT_FILENO, &wr) && !flush(STDOUT_FILENO, &output)) break;
        if (FD_ISSET(master, &rd) && !receive(master, &output)) break;
        if (FD_ISSET(master, &wr) && !flush(master, &input)) break;
        if (FD_ISSET(STDIN_FILENO, &rd) && !receive(STDIN_FILENO, &input)) break;
    }
done:
    if (!ended) {
        terminate(pid, master, grace, &status);
        /* On host shutdown the reader can disappear. Deliver the remaining
         * buffered output without blocking teardown on a full pipe. */
        do {
            if (output.length && (!flush(STDOUT_FILENO, &output) || output.length)) break;
        } while (receive(master, &output) && output.length);
    }
    close(master);
    if (WIFSIGNALED(status)) report("EXIT 0 %d\n", WTERMSIG(status));
    else report("EXIT %d 0\n", WEXITSTATUS(status));
    return 0;
}

int main(int argc, char **argv, char **environment) {
    if (argc >= 3 && !strcmp(argv[1], "--child")) return child(argv + 2);
    struct winsize size;
    int master, slave;
    pid_t owner = getppid(), pid;
    signal(SIGTERM, stop);
    signal(SIGHUP, stop);
    signal(SIGINT, stop);
    signal(SIGCHLD, SIG_DFL);
    if (argc < 4 || !geometry(argv[1], argv[2], &size)) {
        report("ERROR %d\n", EINVAL);
        return 1;
    }
    if (fcntl(STDIN_FILENO, F_GETFD) < 0 || fcntl(STDOUT_FILENO, F_GETFD) < 0 ||
        fcntl(CONTROL, F_GETFD) < 0 || openpty(&master, &slave, NULL, NULL, &size) < 0) {
        report("ERROR %d\n", errno);
        return 1;
    }
    if (master >= FD_SETSIZE) {
        report("ERROR %d\n", EMFILE);
        return 1;
    }
    int fds[] = { STDIN_FILENO, STDOUT_FILENO, CONTROL, master };
    for (size_t i = 0; i < sizeof(fds) / sizeof(*fds); ++i) {
        int flags = fcntl(fds[i], F_GETFL);
        if (flags < 0 || fcntl(fds[i], F_SETFL, flags | O_NONBLOCK) < 0) {
            report("ERROR %d\n", errno);
            return 1;
        }
    }
    int error = launch(slave, argv, environment, &pid);
    close(slave);
    signal(SIGPIPE, SIG_IGN);
    if (error) {
        report("ERROR %d\n", error);
        return 1;
    }
    return relay(pid, master, owner);
}
