"""Pack the CLI's workspace dependencies from the checked-out source for iOS."""

import argparse
import base64
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tarfile
import tempfile

HERE = Path(__file__).resolve().parents[1]
ROOT = HERE.parents[1]
CACHE = ROOT / ".cache/ios"
MANIFEST = CACHE / "workspace.json"
# These packages depend on binaries unavailable on rootless iOS. The port
# substitutes local implementations or leaves their optional features off.
NATIVE = {"@deepseek-ai/libreoffice-kit", "@vscode/ripgrep", "koffi", "node-addon-require-builtin",
          "node-pty", "sharp", "sherpa-onnx-node"}


def output(*args):
    return subprocess.check_output(args, cwd=ROOT, text=True).strip()


def master_commit(offline):
    return output(sys.executable, HERE / "tools/check-master.py", *(["--offline"] if offline else []))


def check_source(commit, master):
    # The iOS wrapper is applied after packing. The repository instructions
    # are outside the Harness source and do not enter any workspace tarball.
    for base, tip in [(master, commit), (commit, "HEAD")]:
        subprocess.run(["git", "merge-base", "--is-ancestor", base, tip], cwd=ROOT, check=True)
    paths = [".", ":(exclude)apps/ios", ":(exclude)AGENTS.md"]
    if output("git", "diff", "--name-only", commit, "--", *paths) or output(
            "git", "ls-files", "--others", "--exclude-standard", "--", *paths):
        raise ValueError("Harness sources differ from the build. Commit changes and run make prepare.")


def members(projects, external):
    manifests = {}
    pending = ["@deepseek-ai/dsh"]
    while pending:
        name = pending.pop()
        if name in manifests or name in NATIVE:
            continue
        if name not in projects:
            if name not in external:
                raise ValueError(f"Missing external dependency {name} in runtime.lock")
            continue
        manifest = json.loads((projects[name] / "package.json").read_text())
        if name in external or manifest.get("private"):
            raise ValueError(f"Invalid workspace package {name}")
        manifests[name] = manifest
        pending.extend(manifest.get("dependencies", {}))
        meta = manifest.get("peerDependenciesMeta", {})
        pending.extend(key for key in manifest.get("peerDependencies", {}) if not meta.get(key, {}).get("optional"))
    return manifests


def pack(master):
    record = json.loads(output("pnpm", "exec", "tsx", "--eval",
        "import { readClientBuildRecord } from './scripts/client-build-environment.ts';"
        "console.log(JSON.stringify(readClientBuildRecord(process.cwd())))"))
    commit = output("git", "rev-parse", "--verify", record["environment"]["DSH_CLIENT_COMMIT_HASH"] + "^{commit}")
    check_source(commit, master)
    projects = {p["name"]: Path(p["path"]) for p in json.loads(output("pnpm", "list", "-r", "--depth=-1", "--json"))}
    external = {line.split()[0] for line in (HERE / "runtime.lock").read_text().splitlines()}
    required = members(projects, external)
    (CACHE / "npm").mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=CACHE) as tmp:
        filters = ["--filter=./" + str(projects[name].relative_to(ROOT)) for name in sorted(required)]
        subprocess.run(["pnpm", "pack", "--recursive", "--workspace-concurrency=6",
                        *filters, "--pack-destination", tmp], cwd=ROOT, check=True, stdout=subprocess.DEVNULL)
        packages = {}
        for archive in sorted(Path(tmp).glob("*.tgz")):
            with tarfile.open(archive, "r:gz") as tar:
                metadata = json.load(tar.extractfile("package/package.json"))
            name = metadata["name"]
            if name in packages or name not in required or metadata["version"] != required[name]["version"]:
                raise ValueError(f"Unexpected workspace tarball {name}")
            sha = hashlib.sha512(archive.read_bytes()).digest()
            archive.replace(CACHE / "npm" / (sha.hex() + ".tgz"))
            packages[name] = dict(version=metadata["version"], directory=str(projects[name].relative_to(ROOT)),
                                  integrity="sha512-" + base64.b64encode(sha).decode())
        if packages.keys() != required.keys():
            raise ValueError(f"Missing workspace tarballs {sorted(required.keys() - packages.keys())}")
        check_source(commit, master)
        data = dict(master=master, commit=commit, client=record["artifacts"], packages=packages)
        manifest = Path(tmp) / "workspace.json"
        manifest.write_text(json.dumps(data, indent=2, sort_keys=True) + "\n")
        manifest.replace(MANIFEST)
        print(f"Packed {len(packages)} workspace packages at {commit} including master {master}")


def workspace(offline):
    if not MANIFEST.exists():
        raise ValueError("Run make prepare on the build host and transfer .cache/ios/workspace.json and npm/ together.")
    data = json.loads(MANIFEST.read_text())
    master = master_commit(offline)
    if data["master"] != master:
        raise ValueError("Workspace package cache predates origin/master. Merge master and run make prepare.")
    check_source(data["commit"], master)
    return data


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--offline", action="store_true")
    pack(master_commit(parser.parse_args().offline))
