"""Exercise retirement against a temporary mobile home, never the device paths."""
from contextlib import redirect_stdout
import hashlib
import io
from pathlib import Path
import plistlib
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import retire_mobile as migration


class Retire(unittest.TestCase):
    def setUp(self):
        capture = redirect_stdout(io.StringIO())
        capture.__enter__()
        self.addCleanup(capture.__exit__, None, None, None)
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.home = Path(temp.name)
        self.app = self.home / "Applications/DSHLocal.app"
        self.cli = self.home / "usr/bin/dsh-theos"
        self.link = self.home / "bin/dsh-theos"
        self.session = self.home / "Library/Application Support/DSHLocal/.dsh/example"
        for path in (self.app, self.cli, self.link, self.session):
            path.parent.mkdir(parents=True)
        self.app.mkdir()
        info = dict(CFBundleIdentifier=migration.OLD_ID, CFBundleExecutable="DSHLocal")
        (self.app / "Info.plist").write_bytes(plistlib.dumps(info))
        self.cli.write_bytes(b"original")
        self.link.symlink_to("../usr/bin/dsh-theos")
        self.session.write_text("retained")
        digest = patch.object(migration, "CLI_HASH", hashlib.sha256(b"original").hexdigest())
        digest.start()
        self.addCleanup(digest.stop)

    def test_only_recognized_files(self):
        migration.retire(self.home, None, False)
        self.assertTrue(self.cli.exists() and self.link.exists() and self.app.exists())
        migration.retire(self.home, None, True)
        migration.retire(self.home, None, True)
        self.assertFalse(self.cli.exists() or self.link.is_symlink() or self.app.exists())
        self.assertEqual(self.session.read_text(), "retained")

    def test_refuse_changes_before_removing_anything(self):
        with self.assertRaises(SystemExit):
            migration.retire(self.home, self.cli, True)
        self.cli.write_bytes(b"modified")
        with self.assertRaises(SystemExit):
            migration.retire(self.home, None, True)
        self.assertTrue(self.cli.exists() and self.link.exists() and self.app.exists())

    def test_refuse_retargeted_link(self):
        self.link.unlink()
        self.link.symlink_to(self.session)
        with self.assertRaises(SystemExit):
            migration.retire(self.home, None, True)
        self.assertTrue(self.cli.exists() and self.link.exists() and self.app.exists())


if __name__ == "__main__":
    unittest.main()
