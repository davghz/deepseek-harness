#!/usr/bin/env python3
"""On-device app smoke. --lifecycle interrupts this app. Use only a fresh test profile."""
import argparse
import json
import os
from pathlib import Path
import signal
import subprocess
import time

IDENTIFIER = "com.davghz.deepseekharness"
BUNDLE = Path("/var/jb/Applications/DeepSeekHarness.app")
STATUS = Path("/var/mobile/Library/Application Support/DeepSeekHarness/status.json")
CRASHES = Path("/var/mobile/Library/Logs/CrashReporter")


def require(ok, message):
    if not ok:
        raise SystemExit(message)


def output(*cmd):
    return subprocess.check_output(cmd, text=True, stderr=subprocess.DEVNULL)


def family():
    # Match only the executable and the app-specific Node entry point.
    apps, hosts = {}, {}
    for row in output("ps", "-A", "-o", "pid=,ppid=,uid=,command=").splitlines():
        fields = row.split(None, 3)
        if len(fields) != 4 or fields[2] != str(os.getuid()):
            continue
        pid, parent = map(int, fields[:2])
        command = fields[3].split()
        if command[0].endswith("/DeepSeekHarness.app/DeepSeekHarness"):
            apps[pid] = parent
        if (command[0].endswith("/node26/node")
                and any(arg.endswith("/DeepSeekHarness.app/Runtime/owner.mjs") for arg in command)):
            hosts[pid] = parent
    return apps, hosts


def wait_for(condition, seconds, message):
    limit = time.monotonic() + seconds
    while time.monotonic() < limit:
        result = condition()
        if result:
            return result
        time.sleep(.5)
    raise SystemExit(message)


def ready(previous=None):
    if not STATUS.exists():
        return None
    data = json.loads(STATUS.read_text())
    app, host = data["appPID"], data["hostPID"]
    if (data["stage"] != "ready" or host == previous or
            not all(data[key] for key in ("authenticated", "rendered", "connected"))):
        return None
    apps, hosts = family()
    if set(apps) != {app} or hosts != {host: app}:
        return None
    print(f"PASS ready app={app} child={host} authenticated rendered connected "
          f"workspaces={bool(data['workspaces'])}", flush=True)
    return (app, host)


def launch():
    subprocess.run(["uiopen", "--bundleid", IDENTIFIER], check=True, stdout=subprocess.DEVNULL)
    return wait_for(ready, 80, "No authenticated, rendered, connected app with exactly one child")


def interrupt(pair, target, sig):
    app, host = pair
    apps, hosts = family()
    require(set(apps) == {app} and hosts == {host: app} and min(app, host) > 1,
            "App family changed. No signal sent.")
    os.kill(pair[target], sig)


def quit_app(pair, sig):
    interrupt(pair, 0, sig)
    wait_for(lambda: family() == ({}, {}), 15, "App or its host survived termination")
    print(f"PASS {sig.name} left no app or app-owned Node process", flush=True)


def check_single_install():
    old = "com.davghz.dsh.theos"
    entries = [row.split(" : ", 1)[0] for row in output("uicache", "-l").splitlines()]
    require(entries.count(IDENTIFIER) == 1 and old not in entries, "Check duplicate app registrations")
    require(output("dpkg-query", "-S", "/var/jb/usr/bin/dsh").strip() ==
            IDENTIFIER + ": /var/jb/usr/bin/dsh", "Unexpected dsh owner")
    installed = output("dpkg-query", "-W", "-f=${Package} ${Status}\n").splitlines()
    for name in (old, "dsh-ios"):
        require(f"{name} install ok installed" not in installed, "Legacy package still installed")
    for path in ("Applications/DSHLocal.app", "usr/bin/dsh-theos", "usr/lib/dsh-ios",
                 "var/mobile/Applications/DSHLocal.app", "var/mobile/usr/bin/dsh-theos",
                 "var/mobile/bin/dsh-theos"):
        require(not os.path.lexists(Path("/var/jb") / path), "Legacy file still present")
    print("PASS single registration, package and CLI", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--lifecycle", action="store_true", help="stop host, terminate app and relaunch")
    parser.add_argument("--single", action="store_true", help="verify that migration is complete")
    args = parser.parse_args()
    require(os.getuid() == 501, "Run as mobile")
    if args.single:
        check_single_install()
    info = dict(row.split(": ", 1) for row in output("uicache", "-i", IDENTIFIER).splitlines() if ": " in row)
    require(info.get("Name") == "DeepSeek Harness" and info.get("Bundle Identifier") == IDENTIFIER
            and Path(info["Path"]).samefile(BUNDLE), "App registration mismatch")
    print("PASS registered DeepSeek Harness", flush=True)
    crashes = set(CRASHES.glob("DeepSeekHarness*"))
    pair = launch()
    if args.lifecycle:
        wait_for(lambda: json.loads(STATUS.read_text())["workspaces"], 20, "Workspace button missing")
        interrupt(pair, 1, signal.SIGTERM)
        recovered = wait_for(lambda: ready(previous=pair[1]), 80, "Host recovery failed")
        require(recovered[0] == pair[0], "App PID changed during recovery")
        print("PASS recovered without restarting UIKit", flush=True)
        quit_app(recovered, signal.SIGKILL)
        second = launch()
        quit_app(second, signal.SIGTERM)
        launch()
    time.sleep(3)
    require(ready(), "App did not stay ready")
    require(CRASHES.is_dir() and not set(CRASHES.glob("DeepSeekHarness*")) - crashes,
            "Check the device crash reports")
    print("PASS no new DeepSeekHarness crash reports")


if __name__ == "__main__":
    main()
