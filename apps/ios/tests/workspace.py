"""Check package selection and reject stale source builds before assembly."""

import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import workspace


class Workspace(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.projects = {}

    def project(self, name, **settings):
        folder = self.root / name
        folder.mkdir(parents=True)
        (folder / "package.json").write_text(json.dumps({"name": name, **settings}))
        self.projects[name] = folder

    def test_runtime_closure(self):
        self.project("@deepseek-ai/dsh", dependencies={"adapter": "workspace:*", "external": "1"},
                     devDependencies={"tool": "workspace:*"})
        self.project("adapter", peerDependencies={"service": "*", "optional": "*"},
                     peerDependenciesMeta={"optional": {"optional": True}})
        self.project("service", dependencies={"adapter": "workspace:*"})
        self.project("tool")
        self.project("optional")
        self.assertEqual(set(workspace.members(self.projects, {"external"})),
                         {"@deepseek-ai/dsh", "adapter", "service"})
        with self.assertRaisesRegex(ValueError, "external dependency"):
            workspace.members(self.projects, set())
        with self.assertRaisesRegex(ValueError, "workspace package"):
            workspace.members(self.projects, {"external", "adapter"})

    def test_old_package_cache(self):
        manifest = self.root / "workspace.json"
        manifest.write_text(json.dumps({"master": "previous"}))
        with patch.object(workspace, "MANIFEST", manifest), patch.object(workspace, "master_commit", return_value="new"):
            with self.assertRaisesRegex(ValueError, "predates"):
                workspace.workspace(False)

    def test_changed_source(self):
        with patch.object(workspace.subprocess, "run"), patch.object(workspace, "output", return_value="packages/changed"):
            with self.assertRaisesRegex(ValueError, "sources differ"):
                workspace.check_source("build", "master")


if __name__ == "__main__":
    unittest.main()
