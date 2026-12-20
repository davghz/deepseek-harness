"""Inspect the exact Theos package, including the sealed bundle and registration scripts."""
import hashlib
import json
from pathlib import Path
import plistlib
import re
import struct
import subprocess
import sys
import tarfile
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))
from package import DEVICE, EPOCH

DIST = ROOT / "packages"
WORK = ROOT / "build"

ID = "com.davghz.deepseekharness"
VERSION = "0.3.0~rc.4-10"
DEB = DIST / f"{ID}_{VERSION}_iphoneos-arm64.deb"
BUNDLE = Path("var/jb/Applications/DeepSeekHarness.app")


def output(*cmd):
    return subprocess.check_output(cmd, text=True)


class NativeApp(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        WORK.mkdir(exist_ok=True)
        temp = tempfile.TemporaryDirectory(dir=WORK)
        cls.addClassCleanup(temp.cleanup)
        cls.root = Path(temp.name)
        subprocess.run(["dpkg-deb", "-R", DEB, cls.root], check=True)
        cls.bundle = cls.root / BUNDLE
        cls.binary = cls.bundle / "DeepSeekHarness"
        cls.info = plistlib.loads((cls.bundle / "Info.plist").read_bytes())

    def test_control_and_paths(self):
        for field, expected in {
            "Package": ID, "Version": VERSION, "Architecture": "iphoneos-arm64",
            "Replaces": "dsh-ios (<= 0.3.0~rc.3-3)",
            "Depends": "firmware (>= 15.0), node26 (= 26.13.0-2), uikittools"
        }.items():
            self.assertEqual(output("dpkg-deb", "-f", DEB, field).strip(), expected)
        checksum = hashlib.sha256(DEB.read_bytes()).hexdigest()
        self.assertIn(f"{checksum}  {DEB.name}", (DIST / "SHA256SUMS").read_text().splitlines())
        for flag in ["--fsys-tarfile", "--ctrl-tarfile"]:
            with subprocess.Popen(["dpkg-deb", flag, DEB], stdout=subprocess.PIPE) as child, \
                    child.stdout, tarfile.open(fileobj=child.stdout, mode="r|") as archive:
                for member in archive:
                    self.assertEqual((member.uid, member.gid, member.mtime), (0, 0, EPOCH))
                    self.assertTrue(member.isfile() or member.isdir())
                    path = Path(member.name)
                    self.assertFalse(path.is_absolute() or ".." in path.parts)
                    if flag == "--fsys-tarfile" and member.isfile():
                        self.assertTrue(path.is_relative_to(BUNDLE) or
                                        path == Path("var/jb/usr/bin/dsh"))
                        self.assertNotIn(path.suffix.lower(), {".dylib", ".node", ".dll", ".exe", ".so"})
                child.stdout.read()
                self.assertEqual(child.wait(), 0)
        self.assertLess(DEB.stat().st_size, 35 * 1024 * 1024)
        for name, flag in [("postinst", "-p"), ("prerm", "-u")]:
            script = self.root / "DEBIAN" / name
            self.assertEqual(script.stat().st_mode & 0o777, 0o755)
            subprocess.run(["sh", "-n", script], check=True)
            self.assertIn(f"/var/jb/usr/bin/uicache {flag} /{BUNDLE}", script.read_text())

    def test_launch_metadata_and_icons(self):
        self.assertEqual(self.info["CFBundleDisplayName"], "DeepSeek Harness")
        self.assertEqual(self.info["CFBundleIdentifier"], ID)
        self.assertEqual(self.info["CFBundleVersion"], VERSION.rsplit("-", 1)[1])
        self.assertEqual(self.info["CFBundleExecutable"], self.binary.name)
        self.assertEqual(self.info["MinimumOSVersion"], "15.0")
        self.assertEqual(self.info["NSAppTransportSecurity"], {"NSAllowsLocalNetworking": True})
        icons = self.info["CFBundleIcons"]["CFBundlePrimaryIcon"]["CFBundleIconFiles"]
        self.assertEqual(icons, ["AppIcon60x60"])
        for scale in (2, 3):
            data = (self.bundle / f"{icons[0]}@{scale}x.png").read_bytes()
            self.assertEqual(data[:8], b"\x89PNG\r\n\x1a\n")
            self.assertEqual(struct.unpack(">II", data[16:24]), (scale * 60,) * 2)
            if scale == 3:
                self.assertEqual(hashlib.sha256(data).hexdigest(),
                                 "30a68c6871fc3974968cd285c63c42ddc80aa0e4d37a349cb4dbe824fa52ab92")
        runtime = self.bundle / "Runtime"
        self.assertEqual((runtime / "owner.mjs").read_bytes(), (ROOT / "runtime/owner.mjs").read_bytes())
        plugin = runtime / "node_modules/@deepseek-ai/dsh-llm-pi-ai/lib/device-models.mjs"
        self.assertEqual(plugin.read_bytes(), (ROOT / "runtime/device-models.mjs").read_bytes())
        inventory = json.loads((runtime / "dependencies.json").read_text())
        workspace = json.loads((ROOT.parents[1] / ".cache/ios/workspace.json").read_text())
        source = json.loads((runtime / "source.json").read_text())
        self.assertEqual(source, {k: workspace[k] for k in ("master", "commit", "client")})
        self.assertEqual(len(inventory), 643)
        rows = {m["path"]: m for m in inventory}
        external = {tuple(line.split()) for line in (ROOT / "runtime.lock").read_text().splitlines()}
        self.assertEqual({(m["path"], m["version"], m["integrity"]) for m in inventory
                          if m["source"].startswith("https://registry.npmjs.org/")}, external)
        local = workspace["packages"]
        self.assertEqual(rows["pnpm"]["version"], "11.28.5")
        self.assertEqual(len(local), 380)
        for name, member in local.items():
            self.assertEqual(rows[name]["source"], f"git:{source['commit']}:{member['directory']}")
            self.assertEqual(rows[name]["integrity"], member["integrity"])
            self.assertEqual(rows[name]["version"], member["version"])
        self.assertIn("@deepseek-ai/dsh-exec-host-policy", local)
        self.assertIn("@deepseek-ai/dsh-progress-updates", local)
        self.assertNotIn("@deepseek-ai/dsh-workflow", rows)
        self.assertTrue((runtime / "node_modules/@deepseek-ai/dsh-progress-updates/lib/index.js").is_file())
        self.assertIn("geminiThoughtSignature",
                      (runtime / "node_modules/@earendil-works/pi-ai/dist/api/openai-completions.js").read_text())
        for name in ("LICENSE", "THIRD_PARTY_NOTICES.md", "notices/SOURCES.txt"):
            self.assertTrue((runtime / name).is_file())
        for name in ("node", "launch.mjs"):
            self.assertEqual((runtime / name).read_bytes(), (ROOT / "runtime" / name).read_bytes())
        cli = self.root / "var/jb/usr/bin/dsh"
        self.assertEqual(cli.read_bytes(), (ROOT / "layout/usr/bin/dsh").read_bytes())
        for name in ("dsh-pty", "dsh-image"):
            helper = runtime / name
            self.assertEqual(helper.stat().st_mode & 0o777, 0o755)
            self.assertEqual(helper.read_bytes(), (WORK / "Runtime" / name).read_bytes())
            self.assertEqual(output("llvm-lipo-16" if DEVICE else "lipo", "-archs", helper).strip(), "arm64")
            commands = output("llvm-otool-16" if DEVICE else "otool", "-l", helper)
            self.assertRegex(commands, r"minos\s+15\.0")
            self.assertIn("LC_CODE_SIGNATURE", commands)
        for file in [cli, runtime / "node"]:
            self.assertEqual(file.stat().st_mode & 0o777, 0o755)

    def test_browser_delegate(self):
        binary = self.binary.read_bytes()
        for selector in (b"setUIDelegate:", b"setJavaScriptCanOpenWindowsAutomatically:",
                         b"webView:createWebViewWithConfiguration:forNavigationAction:windowFeatures:",
                         b"webViewDidClose:", b"openURL:options:completionHandler:"):
            self.assertIn(selector + b"\0", binary, selector.decode())

    def test_executable(self):
        self.assertEqual(self.binary.stat().st_mode & 0o777, 0o755)
        lipo, otool = ("llvm-lipo-16", "llvm-otool-16") if DEVICE else ("lipo", "otool")
        self.assertEqual(output(lipo, "-archs", self.binary).strip(), "arm64")
        commands = output(otool, "-l", self.binary)
        self.assertRegex(commands, r"platform\s+2\b")
        self.assertRegex(commands, r"minos\s+15\.0\b")
        # Mobile SDK directories can be aliases. Check the actual Mach-O deployment
        # target above and require an SDK capable of targeting it.
        sdk = re.search(r"\bsdk\s+(\d+)\.(\d+)", commands)
        self.assertIsNotNone(sdk)
        self.assertGreaterEqual(tuple(map(int, sdk.groups())), (15, 0))
        self.assertIn("LC_CODE_SIGNATURE", commands)
        linked = output(otool, "-L", self.binary)
        for framework in ("UIKit", "WebKit"):
            self.assertIn(f"/{framework}.framework/{framework}", linked)
        if not DEVICE:
            subprocess.run(["codesign", "--verify", "--strict", self.bundle], check=True)
        signed = plistlib.loads(subprocess.check_output(["ldid", "-e", self.binary]))
        self.assertEqual(signed, plistlib.loads((ROOT / "entitlements.plist").read_bytes()))
        self.assertTrue(signed["com.apple.private.security.no-container"])
        self.assertTrue(signed["com.apple.private.security.no-sandbox"])


if __name__ == "__main__":
    unittest.main(verbosity=2)
