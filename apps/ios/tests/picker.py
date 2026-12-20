"""Start the picker regression test without using the device owner's workspaces."""
import os
from pathlib import Path
import subprocess
import sys
import tempfile

from runtime import environment


def check(runtime, home):
    env = environment(home)
    subprocess.run(["/var/jb/bin/sh", runtime / "node", runtime / "launch.mjs", "web", "--help"],
                   cwd=home / "Workspace", env=env, check=True, timeout=60, stdout=subprocess.DEVNULL)
    patch = home / ".dsh/profiles/web/cordis.patch.yml"
    patch.write_text("""- id: agent-default-model
  config:
    provider: ios-claude
    model: claude-code
- id: llm-pi-ai
  config:
    providers:
      anthropic:
        displayName: Anthropic
""")
    subprocess.run(["build/picker-test", runtime, home], check=True, env=env, timeout=130)


if __name__ == "__main__":
    os.umask(0o077)
    with tempfile.TemporaryDirectory(prefix="dsh-ios-picker-") as tmp:
        check(Path(sys.argv[1]).resolve(), Path(tmp))
