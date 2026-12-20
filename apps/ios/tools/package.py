"""Stage one Theos application and its CLI with a shared, locked DSH runtime."""
import hashlib
import os
from pathlib import Path
import plistlib
import shutil
import subprocess
import tempfile

HERE = Path(__file__).resolve().parents[1]
EPOCH = 1793664009
DEVICE = Path("/var/jb/usr/lib/node26/node").is_file()
APP = "DeepSeekHarness.app"


def stage(project, tree):
    for folder in ("Sources", "Resources"):
        shutil.copytree(HERE / folder, project / folder)
    for name in ("control", "entitlements.plist", "Theos.mk"):
        shutil.copyfile(HERE / name, project / ("Makefile" if name == "Theos.mk" else name))
    shutil.copyfile(HERE.parent / "web/public/apple-touch-icon.png", project / "Resources/AppIcon60x60@3x.png")
    subprocess.run(["make", "stage"], cwd=project, check=True)
    bundle = tree / "var/jb/Applications" / APP
    shutil.copytree(project / ".theos/_/Applications" / APP, bundle)
    shutil.copytree(HERE / "build/Runtime", bundle / "Runtime")
    shutil.copytree(HERE / "layout/usr", tree / "var/jb/usr")
    shutil.copytree(HERE / "layout/DEBIAN", tree / "DEBIAN")
    if DEVICE:
        subprocess.run(["ldid", "-Sentitlements.plist", bundle], cwd=project, check=True)
    else:
        # Seal resources with the identity and entitlements set by ldid.
        subprocess.run(["codesign", "-f", "-s", "-", "--timestamp=none",
                        "--preserve-metadata=entitlements,identifier", bundle], check=True)
        subprocess.run(["codesign", "--verify", "--strict", bundle], check=True)
    signed = subprocess.check_output(["ldid", "-e", bundle / "DeepSeekHarness"])
    if plistlib.loads(signed) != plistlib.loads((HERE / "entitlements.plist").read_bytes()):
        raise ValueError("Incorrect entitlements")
    return bundle


def package():
    fields = (HERE / "control").read_text()
    meta = dict(line.split(": ", 1) for line in fields.splitlines() if not line.startswith(" "))
    name = "{Package}_{Version}_{Architecture}.deb".format(**meta)
    output = HERE / "packages"
    output.mkdir(exist_ok=True)
    os.environ.update(SOURCE_DATE_EPOCH=str(EPOCH), COPYFILE_DISABLE="1", LC_ALL="C", TZ="UTC")
    # Theos makefiles require a path without spaces.
    with tempfile.TemporaryDirectory() as src, tempfile.TemporaryDirectory(dir=output) as temp:
        tree = Path(temp) / "root"
        bundle = stage(Path(src), tree)
        size = sum((p.stat().st_size + 1023) // 1024 for p in (tree / "var").rglob("*") if p.is_file())
        control = tree / "DEBIAN"
        (control / "control").write_text(f"Installed-Size: {size}\n" + fields)
        executables = {bundle / "DeepSeekHarness", bundle / "Runtime/node",
                       bundle / "Runtime/dsh-pty", bundle / "Runtime/dsh-image",
                       tree / "var/jb/usr/bin/dsh", control / "postinst", control / "prerm"}
        for path in [tree, *tree.rglob("*")]:
            if path.is_symlink():
                raise ValueError(f"Unexpected symbolic link {path}")
            path.chmod(0o755 if path.is_dir() or path in executables else 0o644)
            os.utime(path, (EPOCH, EPOCH))
        archive = Path(temp) / name
        subprocess.run(["dpkg-deb", "--root-owner-group", "-Zxz", "-z4", "--threads-max=1",
                        "--build", tree, archive], check=True)
        archive.replace(output / name)
    digest = hashlib.sha256((output / name).read_bytes()).hexdigest()
    line = f"{digest}  {name}\n"
    (output / "SHA256SUMS").write_text(line)
    print(line, end="")


if __name__ == "__main__":
    package()
