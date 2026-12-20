"""Check iOS release ancestry against a disposable local origin."""

import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

SCRIPT = Path("apps/ios/tools/check-master.py")


class MasterCheck(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        root = Path(temporary.name)
        self.origin = root / "origin"
        self.port = root / "port"
        self.env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}
        self.env.update(GIT_CONFIG_GLOBAL=os.devnull, GIT_CONFIG_NOSYSTEM="1", GIT_ALLOW_PROTOCOL="file")
        self.git(root, "init", "-b", "master", str(self.origin))
        self.git(self.origin, "commit", "--allow-empty", "-m", "Base")
        self.base = self.git(self.origin, "rev-parse", "HEAD")
        self.git(root, "clone", str(self.origin), str(self.port))
        self.git(self.port, "switch", "-c", "main")
        (self.port / SCRIPT).parent.mkdir(parents=True)
        shutil.copyfile(Path(__file__).resolve().parents[3] / SCRIPT, self.port / SCRIPT)
        self.git(self.port, "add", str(SCRIPT))
        self.git(self.port, "commit", "-m", "iOS changes")

    def git(self, cwd, *args):
        result = subprocess.run(["git", "-c", "user.name=Test", "-c", "user.email=test@example.com", *args],
                                cwd=cwd, env=self.env, capture_output=True, text=True, check=True)
        return result.stdout.strip()

    def check(self, *args, commit=None):
        result = subprocess.run([sys.executable, self.port / SCRIPT, *args], cwd=self.port / "apps/ios",
                                env=self.env, capture_output=True, text=True)
        if commit is None:
            self.assertNotEqual(result.returncode, 0)
            self.assertEqual(result.stdout, "")
            self.assertIn("master", result.stderr)
        else:
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertEqual(result.stdout, commit + "\n")

    def test_new_remote_commit_must_be_fetched_and_merged(self):
        self.git(self.origin, "commit", "--allow-empty", "-m", "Upstream changes")
        tip = self.git(self.origin, "rev-parse", "HEAD")
        self.check()
        self.check("--offline", commit=self.base)
        self.git(self.port, "fetch", "origin", "master")
        self.check()
        self.check("--offline")
        self.git(self.port, "merge", "--no-edit", "origin/master")
        self.check(commit=tip)
        self.check("--offline", commit=tip)

    def test_unreachable_remote_requires_explicit_offline_mode(self):
        self.origin.rename(self.origin.with_name("unavailable"))
        self.check()
        self.check("--offline", commit=self.base)
        self.git(self.port, "branch", "-dr", "origin/master")
        self.check("--offline")

    def test_missing_master_does_not_fall_back_to_remote_head(self):
        self.git(self.origin, "branch", "-m", "other")
        self.check()


if __name__ == "__main__":
    unittest.main()
