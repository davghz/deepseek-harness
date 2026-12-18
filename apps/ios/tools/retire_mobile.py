"""Remove only the old per-user DSH Local installation after a verified upgrade."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import plistlib
import shutil
import subprocess

HOME = Path("/var/jb/var/mobile")
BUNDLE = Path("/var/jb/Applications/DeepSeekHarness.app")
ID = "com.davghz.deepseekharness"
OLD_ID = "com.davghz.dsh.theos"
CLI_HASH = "74ae9061a4adc0b7818b47b7a23e82c2af70e13f7f0b6a79ef75aebec6070ecb"


def require(ok, message):
    if not ok:
        raise SystemExit(message)


def output(*cmd):
    return subprocess.check_output(cmd, text=True).strip()


def check_install():
    require(os.getuid() == os.geteuid() == HOME.stat().st_uid == 501, "Run as mobile")
    require(output("dpkg-query", "-S", "/var/jb/usr/bin/dsh") == ID + ": /var/jb/usr/bin/dsh",
            "Install the unified package first")
    entries = dict(row.split(" : ", 1) for row in output("uicache", "-l").splitlines() if " : " in row)
    require(ID in entries and BUNDLE.samefile(entries[ID]), "Check the new app registration")
    state = json.loads(Path("/var/mobile/Library/Application Support/DeepSeekHarness/status.json").read_text())
    require(state["stage"] == "ready" and all(state[k] for k in ("authenticated", "rendered", "connected")),
            "Open DeepSeek Harness and wait for the workspace screen")
    processes = {}
    for row in output("ps", "-A", "-o", "pid=,ppid=,uid=,command=").splitlines():
        fields = row.split(None, 3)
        if len(fields) == 4 and fields[2] == "501":
            require("/DSHLocal.app/" not in fields[3], "Close DSH Local before migrating")
            processes[int(fields[0])] = (int(fields[1]), fields[3].split())
    app, node = state["appPID"], state["hostPID"]
    require(app in processes and processes[app][1][0].endswith("/DeepSeekHarness.app/DeepSeekHarness")
            and node in processes and processes[node][0] == app
            and any(a.endswith("/DeepSeekHarness.app/Runtime/owner.mjs") for a in processes[node][1]),
            "Check the running app and its host")
    return entries.get(OLD_ID)


def retire(home, registered, apply):
    app, cli, link = (home / p for p in ("Applications/DSHLocal.app", "usr/bin/dsh-theos", "bin/dsh-theos"))
    for path in (app, cli, link):
        require(path.parent.resolve() == home.resolve() / path.parent.relative_to(home), "Unexpected parent link")
        if os.path.lexists(path):
            require(path.lstat().st_uid == os.getuid(), "Unexpected file owner")
    require(not app.is_symlink() and not cli.is_symlink(), "Unexpected symbolic link")
    if registered:
        require(app.exists() and app.samefile(registered), "Unexpected DSH Local registration")
    if app.exists():
        info = plistlib.loads((app / "Info.plist").read_bytes())
        require(info["CFBundleIdentifier"] == OLD_ID and info["CFBundleExecutable"] == "DSHLocal",
                "Unrecognized application")
        require({p.name for p in app.iterdir()} <= {
            "Info.plist", "DSHLocal", "Connection.js", "Runtime", "_CodeSignature", "en.lproj",
            "zh-Hans.lproj", "AppIcon60x60@2x.png", "AppIcon60x60@3x.png"}, "Unexpected app contents")
    if cli.exists():
        require(cli.is_file() and hashlib.sha256(cli.read_bytes()).hexdigest() == CLI_HASH,
                "Unrecognized CLI")
    if os.path.lexists(link):
        require(link.is_symlink() and os.readlink(link) == "../usr/bin/dsh-theos", "Unrecognized shortcut")
    targets = [p for p in (link, cli, app) if os.path.lexists(p)]
    for path in targets:
        print("Remove" if apply else "Would remove", path.relative_to(home))
    if not apply:
        return
    if registered:
        subprocess.run(["uicache", "-u", app], check=True)
        require(OLD_ID not in output("uicache", "-l"), "Could not unregister DSH Local")
    for path in targets:
        if path == app:
            shutil.rmtree(path)
        else:
            path.unlink()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--apply", action="store_true", help="remove the validated files")
    args = parser.parse_args()
    retire(HOME, check_install(), args.apply)
