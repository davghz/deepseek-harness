"""Print the origin/master commit once HEAD includes it in this checkout."""

import argparse
import os
from pathlib import Path
import subprocess

ROOT = Path(__file__).resolve().parents[3]


def git(*args):
    return subprocess.run(
        ["git", "--no-replace-objects", *args], cwd=ROOT, capture_output=True, text=True,
        env={**os.environ, "GIT_NO_LAZY_FETCH": "1", "GIT_TERMINAL_PROMPT": "0"},
    )


def master_commit(offline):
    if offline:
        cached = git("rev-parse", "--verify", "refs/remotes/origin/master^{commit}")
        if cached.returncode:
            raise SystemExit("Missing local origin/master. Run git fetch origin master before building offline.")
        return cached.stdout.strip()
    branch = "refs/heads/master"
    remote = git("ls-remote", "--exit-code", "--refs", "origin", branch)
    if remote.returncode:
        raise SystemExit("Cannot read master from origin. Check the remote, branch and network connection.")
    for line in remote.stdout.splitlines():
        commit, _, ref = line.partition("\t")
        if ref == branch:
            return commit
    raise SystemExit("Origin has no master branch.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--offline", action="store_true", help="Check only the last fetched origin/master.")
    commit = master_commit(parser.parse_args().offline)
    check = git("merge-base", "--is-ancestor", commit, "HEAD")
    if check.returncode == 1:
        raise SystemExit(f"HEAD is missing origin/master {commit}. Fetch and merge origin/master before packaging.")
    if check.returncode:
        raise SystemExit(f"Cannot verify history for origin/master {commit}. Fetch the missing Git history first.")
    print(commit)


if __name__ == "__main__":
    try:
        main()
    except FileNotFoundError:
        raise SystemExit("The iOS release check requires Git.") from None
