"""Exercise the installed or staged runtime with disposable profiles and no model calls."""

from contextlib import contextmanager
import http.cookiejar
import os
from pathlib import Path
import selectors
import subprocess
import sys
import tempfile
import time
import urllib.parse
import urllib.request


def environment(home):
    for folder in ("Workspace", "tmp", ".agents", ".dsh"):
        (home / folder).mkdir(mode=0o700, exist_ok=True)
    return {
        "USER": "mobile", "HOME": str(home), "TMPDIR": str(home / "tmp"),
        "DSH_HOME": str(home / ".dsh"), "DSH_AGENTS_HOME": str(home / ".agents"),
        "PATH": "/var/jb/usr/bin:/var/jb/bin:/usr/bin:/bin", "LANG": "en_US.UTF-8",
        "DSH_TELEMETRY_DISABLED": "1", "NO_COLOR": "1", "DSH_APP_PID": str(os.getpid()),
    }


def wait_for_entry(process):
    deadline = time.monotonic() + 90
    pending = b""
    with selectors.DefaultSelector() as events:
        events.register(process.stdout, selectors.EVENT_READ)
        while time.monotonic() < deadline:
            if not events.select(max(0, deadline - time.monotonic())):
                break
            batch = os.read(process.stdout.fileno(), 16384)
            if not batch:
                raise RuntimeError(f"Host exited before announcing the Web UI ({process.poll()})")
            pending += batch
            while b"\n" in pending:
                line, pending = pending.split(b"\n", 1)
                if line.startswith(b"dsh web: "):
                    url = urllib.parse.urlsplit(line[9:].strip().decode())
                    assert url.scheme == "http" and url.hostname == "127.0.0.1" and url.port
                    assert url.username is None and url.password is None and url.path == "/"
                    assert list(urllib.parse.parse_qs(url.query)) == ["token"]
                    return url
            assert len(pending) < 65536
    raise TimeoutError("No Web entry URL in 90 seconds")


@contextmanager
def host(runtime, home):
    with subprocess.Popen(["/var/jb/bin/sh", runtime / "node", runtime / "owner.mjs"],
                          cwd=home / "Workspace", env=environment(home), stdin=subprocess.PIPE,
                          stdout=subprocess.PIPE, stderr=subprocess.PIPE) as process:
        try:
            yield wait_for_entry(process)
        finally:
            process.stdin.close()
            try:
                code = process.wait(timeout=12)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait()
                raise
            if code not in (0, -15):
                # Never echo the launch URL or log user data during a test.
                import re
                stderr = process.stderr.read().decode(errors="replace")
                print(re.sub(r"https?://\S+", "[URL]", stderr[-1800:]), file=sys.stderr)
                raise RuntimeError(f"Host exited with status {code}")


def web(runtime, home):
    with host(runtime, home) as entry:
        browser = urllib.request.build_opener(urllib.request.ProxyHandler({}),
                                               urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))
        with browser.open(entry.geturl(), timeout=10) as response:
            assert response.status == 200
            root = urllib.parse.urlsplit(response.geturl())
            assert not root.query and root.netloc == entry.netloc
            html = response.read()
            assert b'<div id="root"' in html
            assert html.index(b"assets/ios.js") < html.index(b"__DSH_BOOT_READY__")
        with browser.open(urllib.parse.urljoin(root.geturl(), "assets/ios.js"), timeout=10) as response:
            assert response.status == 200 and b"withResolvers" in response.read()
        print("PASS  Web entry, redirect, boot markup and WebKit compatibility script", flush=True)
        # A new WebKit process can start with an empty in-memory cookie store.
        restored = urllib.request.build_opener(urllib.request.ProxyHandler({}),
                                                urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))
        with restored.open(entry.geturl(), timeout=10) as response:
            assert response.status == 200 and response.geturl() == root.geturl()
            assert b'<div id="root"' in response.read()
        print("PASS  Fresh browser reconnected to the existing host", flush=True)
    print("PASS  Owner pipe closed and child reaped", flush=True)


def check(runtime, home):
    env = environment(home)

    def command(*args, status=0):
        p = subprocess.run(["/var/jb/bin/sh", runtime / "node", runtime / "launch.mjs", *args],
                           cwd=home / "Workspace", env=env, capture_output=True, timeout=75)
        if p.returncode != status:
            raise RuntimeError(f"{args} returned {p.returncode} instead of {status}")
        return (p.stdout + p.stderr).decode()

    assert command("--version").strip() == "0.3.0-rc.3"
    assert "--port" in command("web", "--help")
    assert "headless" in command("headless", "--help")
    assert "pnpm" in command("plugin", status=2)
    assert "loopback" in command("web", "--host", "0.0.0.0", status=1)
    print("PASS  CLI version, Web and headless help, plugin and bind restrictions", flush=True)
    web(runtime, home)
    web(runtime, home)


if __name__ == "__main__":
    with tempfile.TemporaryDirectory(prefix="dsh-ios-runtime-") as tmp:
        check(Path(sys.argv[1]).resolve(), Path(tmp))
