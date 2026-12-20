"""Smoke-test the bundled pnpm through the iOS CLI with an offline local bundle."""

import io
import json
from pathlib import Path
import subprocess
import sys
import tarfile
import tempfile

from runtime import environment


NAME = "dsh-ios-smoke"
ENTRY = b"export function apply() {}\n"


def fixture(path):
    manifest = {
        "name": NAME, "version": "1.0.0", "type": "module", "main": "index.js",
        "dsh": {"bundle": {"patch": "./cordis.patch.yml"}},
    }
    files = {"package.json": json.dumps(manifest).encode(), "cordis.patch.yml": b"[]\n", "index.js": ENTRY}
    with tarfile.open(path, "w:gz") as archive:
        for name, data in files.items():
            info = tarfile.TarInfo("package/" + name)
            info.size = len(data)
            archive.addfile(info, io.BytesIO(data))


def check(runtime, home):
    env = environment(home)
    env.update({"CI": "true", "NO_UPDATE_NOTIFIER": "1", "pnpm_config_offline": "true",
                "npm_config_offline": "true", "PNPM_HOME": str(home / "pnpm")})
    workspace = home / "Workspace"
    profile = home / ".dsh/profiles/headless"
    package = profile / "node_modules" / NAME
    tarball = workspace / (NAME + ".tgz")
    fixture(tarball)

    def plugin(*args):
        cmd = ["/var/jb/bin/sh", runtime / "node", runtime / "launch.mjs", "plugin", "--profile", "headless", *args]
        result = subprocess.run(cmd, cwd=workspace, env=env, timeout=90, text=True, stdout=subprocess.PIPE)
        if result.returncode:
            print(result.stdout, file=sys.stderr)
            result.check_returncode()
        return result.stdout

    def manifest():
        return json.loads((profile / "package.json").read_text())

    version = plugin("--version").strip()
    assert version == "11.28.5", version
    original = manifest()["dsh"]["profile"]["bundles"]
    plugin("add", "--offline", "--ignore-scripts", "./" + tarball.name)
    added = manifest()
    assert NAME in added["dependencies"]
    assert added["dsh"]["profile"]["bundles"] == [*original, NAME]
    assert (package / "index.js").read_bytes() == ENTRY
    plugin("remove", "--config.offline=true", NAME)
    removed = manifest()
    assert NAME not in removed.get("dependencies", {})
    assert removed["dsh"]["profile"]["bundles"] == original
    assert not package.exists()
    print("PASS  Bundled pnpm added and removed a local headless bundle offline")


if __name__ == "__main__":
    with tempfile.TemporaryDirectory(prefix="dsh-ios-plugin-") as tmp:
        check(Path(sys.argv[1]).resolve(), Path(tmp))
