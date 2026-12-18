"""Assemble the pinned iOS runtime without npm postinstall scripts or Mac build products."""

import argparse
import base64
import concurrent.futures
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import ssl
import subprocess
import tarfile
import tempfile
import time
import urllib.request

HERE = Path(__file__).resolve().parents[1]
ROOT = HERE.parents[1]
CACHE = ROOT / ".cache/ios/npm"
NAME = r"(?:@[\w.-]+/)?[\w.-]+"
TLS = ssl.create_default_context()


def packages():
    rows = {}
    for line in (HERE / "runtime.lock").read_text().splitlines():
        path, version, integrity = line.split()
        if not re.fullmatch(rf"{NAME}(?:/node_modules/{NAME})?", path) or path in rows:
            raise ValueError(f"Invalid package location {path}")
        if {"", ".", ".."}.intersection(path.split("/")) or not re.fullmatch(r"[\w.+-]+", version):
            raise ValueError(f"Invalid package {path}")
        name = path.split("/node_modules/")[-1]
        file = name.split("/")[-1]
        sha = base64.b64decode(integrity.removeprefix("sha512-"), validate=True)
        if not integrity.startswith("sha512-") or len(sha) != 64:
            raise ValueError(f"Invalid integrity for {name}")
        rows[path] = (name, version, f"https://registry.npmjs.org/{name}/-/{file}-{version}.tgz", sha)
    upstream = json.loads((ROOT / "apps/cli/package.json").read_text())
    if upstream["version"] != rows["@deepseek-ai/dsh"][1]:
        raise ValueError("runtime.lock and the CLI checkout must target the same release")
    return rows


def verify(data, digest):
    if hashlib.sha512(data).digest() != digest:
        raise ValueError("npm archive SHA-512 mismatch")


def download(item, offline):
    digest, url = item
    archive = CACHE / (digest.hex() + ".tgz")
    if archive.is_file():
        verify(archive.read_bytes(), digest)
        return
    if offline:
        raise FileNotFoundError(f"Offline build needs {url}")
    for attempt in range(4):
        try:
            with urllib.request.urlopen(url, timeout=45, context=TLS) as response:
                data = response.read()
            break
        except OSError:
            if attempt == 3:
                raise
            time.sleep(2 ** attempt)
    verify(data, digest)
    with tempfile.NamedTemporaryFile(dir=CACHE, delete=False) as temporary:
        temporary.write(data)
    os.replace(temporary.name, archive)


def retain(name, file):
    if file.endswith((".map", ".ts", ".mts", ".cts", ".tsbuildinfo")):
        return False
    if name.startswith("@deepseek-ai/") and file.startswith(("src/", "docs/")):
        return False
    if name == "@deepseek-ai/dsh-experimental-inspector" and file.startswith("lib/devtools/"):
        return "license" in file.lower() or "notice" in file.lower()
    return True


def unpack(archive, target, name, version):
    with tarfile.open(archive, "r:gz") as tar:
        for member in tar:
            if member.isdir():
                continue
            prefix, _, file = member.name.partition("/")
            file = file.removeprefix("./")
            if (prefix not in ("package", name.split("/")[-1]) or not member.isfile() or
                    {"", ".", "..", "node_modules"}.intersection(file.split("/"))):
                raise ValueError(f"Unexpected npm member {member.name!r} in {name}")
            if not retain(name, file):
                continue
            out = target / file
            out.parent.mkdir(parents=True, exist_ok=True)
            # agent-base ships identical dist files under both ./dist and dist.
            if out.exists() and out.read_bytes() == tar.extractfile(member).read():
                continue
            with tar.extractfile(member) as stream, out.open("xb") as dest:
                shutil.copyfileobj(stream, dest)
    metadata = json.loads((target / "package.json").read_bytes())
    if (metadata["name"], metadata["version"]) != (name, version):
        raise ValueError(f"Wrong npm package in archive for {name}")
    return metadata.get("license")


def assemble(target, rows):
    inventory = []
    for path, (name, version, url, sha) in rows.items():
        license_name = unpack(CACHE / (sha.hex() + ".tgz"), target / "node_modules" / path, name, version)
        inventory.append(dict(path=path, version=version, source=url, license=license_name,
                              integrity="sha512-" + base64.b64encode(sha).decode()))
    (target / "dependencies.json").write_text(json.dumps(inventory, indent=2) + "\n")
    for filename in ("LICENSE", "THIRD_PARTY_NOTICES.md"):
        shutil.copyfile(ROOT / filename, target / filename)
    shutil.copytree(HERE / "runtime", target, dirs_exist_ok=True)
    shutil.copytree(HERE / "notices", target / "notices")
    node = ["/var/jb/bin/sh", "/var/jb/usr/bin/node"] if Path("/var/jb/usr/bin/node").exists() else ["node"]
    subprocess.run([*node, str(HERE / "tools/adapt.mjs"), str(target)], check=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--offline", action="store_true", help="Use verified cached archives only")
    args = parser.parse_args()
    rows = packages()
    unique = {sha: url for _, _, url, sha in rows.values()}
    CACHE.mkdir(parents=True, exist_ok=True)
    print(f"Checking {len(unique)} npm archives for {len(rows)} installed packages", flush=True)
    with concurrent.futures.ThreadPoolExecutor(6) as pool:
        list(pool.map(lambda item: download(item, args.offline), unique.items()))
    build = HERE / "build"
    build.mkdir(exist_ok=True)
    output = build / "Runtime"
    with tempfile.TemporaryDirectory(dir=build) as tmp:
        runtime = Path(tmp) / "Runtime"
        assemble(runtime, rows)
        if output.exists():
            output.rename(Path(tmp) / "previous")
        runtime.rename(output)
    print("Assembled DeepSeek Harness runtime", flush=True)


if __name__ == "__main__":
    main()
