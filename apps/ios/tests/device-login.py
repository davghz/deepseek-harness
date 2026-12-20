"""Opt-in, billable test of both on-device sign-ins. Never export CLI output or account data."""

import json
from pathlib import Path
import subprocess
import sys
import tempfile

from runtime import environment


def check(cli, provider, model):
    with tempfile.TemporaryDirectory(prefix="dsh-login-") as tmp:
        home = Path(tmp)
        env = environment(home)
        patch = home / "model.yml"
        patch.write_text(f"- id: agent-default-model\n  config:\n    provider: {provider}\n    model: {model}\n")
        run = subprocess.run(["/var/jb/bin/sh", cli, "--profile", "headless", "--patch", patch,
                              "--json", "Reply with only the exact text DSH_READY."],
                             env=env, cwd=home / "Workspace", text=True, capture_output=True, timeout=240)
        if run.returncode:
            raise RuntimeError(f"{provider} headless check failed (exit {run.returncode})")
        events = [json.loads(line) for line in run.stdout.splitlines() if line]
        if not events or events[-1]["type"] != "final" or "DSH_READY" not in json.dumps(events[-1]):
            raise RuntimeError(f"{provider} did not return the requested text")
        print(f"PASS  {provider}/{model} returned the expected text through the installed CLI", flush=True)


if __name__ == "__main__":
    for route, label in [("anthropic", "claude-sonnet-4-6"), ("openai-codex", "gpt-6.3-astra")]:
        check(Path(sys.argv[1]).resolve(), route, label)
