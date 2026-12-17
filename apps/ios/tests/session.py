"""Exercise two real headless launches and Session persistence against a loopback fixture."""

from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import threading

from runtime import environment


class Fixture(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):
        pass

    def do_POST(self):
        if self.path != "/v1/messages":
            self.send_error(404)
            return
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        self.server.requests.append(body)
        content = json.dumps(body.get("messages", []), ensure_ascii=False)
        text = "Local response A" if "second-question" not in content else "Local response B"
        events = [
            {"type": "message_start", "message": {"id": "test-response", "role": "assistant",
             "model": "deepseek-v4-flash", "usage": {"input_tokens": 4, "output_tokens": 0}}},
            {"type": "content_block_start", "index": 0, "content_block": {"type": "text", "text": ""}},
            {"type": "content_block_delta", "index": 0, "delta": {"type": "text_delta", "text": text[:6]}},
            {"type": "content_block_delta", "index": 0, "delta": {"type": "text_delta", "text": text[6:]}},
            {"type": "content_block_stop", "index": 0},
            {"type": "message_delta", "delta": {"stop_reason": "end_turn"}, "usage": {"output_tokens": 3}},
            {"type": "message_stop"},
        ]
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.end_headers()
        try:
            for event in events:
                self.wfile.write(f"event: {event['type']}\ndata: {json.dumps(event)}\n\n".encode())
                self.wfile.flush()
        except (BrokenPipeError, ConnectionResetError):
            # The one-shot CLI may cancel its background title request.
            return


@contextmanager
def server():
    with ThreadingHTTPServer(("127.0.0.1", 0), Fixture) as service:
        service.requests = []
        thread = threading.Thread(target=service.serve_forever)
        thread.start()
        try:
            yield service
        finally:
            service.shutdown()
            thread.join()


def check(cli):
    with tempfile.TemporaryDirectory(prefix="dsh-session-") as tmp, server() as service:
        home = Path(tmp)
        env = environment(home)
        env["DEEPSEEK_API_KEY"] = "fixture-only"
        env["DEEPSEEK_BASE_URL"] = f"http://127.0.0.1:{service.server_port}"

        def run(*args):
            p = subprocess.run(["/var/jb/bin/sh", cli, "headless", "--json", *args], env=env,
                               cwd=home / "Workspace", text=True, capture_output=True, timeout=90)
            if p.returncode:
                raise RuntimeError(f"headless returned {p.returncode}: {p.stderr[:450]} {p.stdout[-500:]}")
            return [json.loads(line) for line in p.stdout.splitlines() if line]

        first = run("first-question")
        assert service.requests and first[0]["type"] == "session"
        session = first[0]["sessionId"]
        assert first[-1]["type"] == "final" and "Local response A" in json.dumps(first[-1])
        print("PASS  Headless CLI streamed a loopback response", flush=True)
        second = run("--session-id", session, "second-question")
        assert second[0]["sessionId"] == session and second[-1]["type"] == "final"
        assert "Local response B" in json.dumps(second[-1])
        assert any(all(part in json.dumps(req["messages"]) for part in
                       ("first-question", "Local response A", "second-question"))
                   for req in service.requests)
        print("PASS  A new process resumed the same Session and restored both sides of the first turn")


if __name__ == "__main__":
    check(Path(sys.argv[1]).resolve())
