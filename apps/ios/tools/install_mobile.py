"""Install a locally built DSH Local package in the mobile account, outside dpkg."""

import os
from pathlib import Path
import plistlib
import subprocess
import sys
import tempfile

BUNDLE_ID = "com.davghz.dsh.theos"
APP = Path("Applications/DSHLocal.app")
CLI = Path("usr/bin/dsh-theos")
HOME = Path("/var/jb/var/mobile")


def registered():
    result = subprocess.run(["uicache", "-i", BUNDLE_ID], capture_output=True, text=True)
    for line in result.stdout.splitlines():
        if line.startswith("Path: "):
            return Path(line[6:]).resolve()
    return None


def install(deb):
    target = HOME / APP
    command = HOME / CLI
    shortcut = HOME / "bin/dsh-theos"
    if os.geteuid() != HOME.stat().st_uid:
        sys.exit("Run the local installer as mobile")
    package = subprocess.check_output(["dpkg-deb", "-f", deb, "Package"], text=True).strip()
    if package != BUNDLE_ID or registered() not in (None, target.resolve()):
        sys.exit("Package or existing registration does not match DSH Local")
    if target.is_symlink() or command.is_symlink():
        sys.exit("Refusing to replace a symbolic link")
    if target.exists() and plistlib.loads((target / "Info.plist").read_bytes())["CFBundleIdentifier"] != BUNDLE_ID:
        sys.exit("Another application owns this path")
    if command.exists() and not target.exists():
        sys.exit("The CLI path is already in use")
    if os.path.lexists(shortcut) and (not shortcut.is_symlink() or shortcut.resolve() != command.resolve()):
        sys.exit("The CLI shortcut is already in use")
    if str(target.resolve() / "DSHLocal") in subprocess.check_output(["ps", "-axo", "comm"], text=True):
        sys.exit("Close DSH Local before replacing it")
    with tempfile.TemporaryDirectory(dir=HOME, prefix=".dsh-install-") as tmp:
        subprocess.run(["dpkg-deb", "-x", deb, tmp], check=True)
        prefix = Path(tmp) / "var/jb"
        info = plistlib.loads((prefix / APP / "Info.plist").read_bytes())
        if info["CFBundleIdentifier"] != BUNDLE_ID or info["CFBundleExecutable"] != "DSHLocal":
            sys.exit("Unexpected app metadata")
        for path in [APP / "DSHLocal", APP / "Runtime/node", CLI]:
            if not os.access(prefix / path, os.X_OK):
                sys.exit(f"Missing executable {path}")
        for path in [target, command, shortcut]:
            path.parent.mkdir(parents=True, exist_ok=True)
        previous = registered()
        backup = Path(tmp) / "previous"
        backup.mkdir()
        moved = []
        try:
            for rel in [APP, CLI]:
                path = HOME / rel
                if path.exists():
                    path.rename(backup / path.name)
                moved.append(path)
                (prefix / rel).rename(path)
            subprocess.run(["uicache", "-p", target], check=True)
            if registered() != target.resolve():
                raise RuntimeError("LaunchServices did not register the app")
            if not shortcut.is_symlink():
                shortcut.symlink_to("../usr/bin/dsh-theos")
        except BaseException:
            if registered() == target.resolve():
                subprocess.run(["uicache", "-u", target])
            for path in reversed(moved):
                if path.exists():
                    path.rename(Path(tmp) / path.name)
                saved = backup / path.name
                if saved.exists():
                    saved.rename(path)
            if previous:
                subprocess.run(["uicache", "-p", previous])
            raise
    print(f"Registered {BUNDLE_ID} at {target}")
    print(f"Installed CLI at {shortcut}")


if __name__ == "__main__":
    install(Path(sys.argv[1]).resolve())
