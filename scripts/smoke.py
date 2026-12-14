"""Exercise the ZIP for the actual host. No Go or Node on the application PATH."""
import argparse
import hashlib
import http.client
import json
import os
from pathlib import Path
import platform
import queue
import re
import subprocess as sp
import tempfile
import threading
import zipfile

root = Path(__file__).resolve().parents[1]
parser = argparse.ArgumentParser()
parser.add_argument("directory", type=Path, help="directory with SHA256SUMS and release ZIPs")
parser.add_argument("--browser", action="store_true", help="also run the Chrome demo suite")
parser.add_argument("--expected-sid", help="require a separate non-admin Windows user and verify the child token")
args = parser.parse_args()
if args.expected_sid is not None:
    from windows_token import verify
    verify(args.expected_sid)
    # The opt-in job stages this script under a random directory in Public.
    tempfile.tempdir = str(root.parent / "Documents")
system = platform.system().lower()
cpu = {"x86_64": "amd64", "amd64": "amd64", "arm64": "arm64", "aarch64": "arm64"}[platform.machine().lower()]
target = f"{system}-{cpu}"
match = re.search(r'const version = "([^"]+)"', (root / "main.go").read_text())
version = match[1]
archive = args.directory / f"topictrail-{version}-{target}.zip"
lines = (args.directory / "SHA256SUMS").read_text().splitlines()
digest = hashlib.sha256(archive.read_bytes()).hexdigest()
if [line for line in lines if line.endswith("  " + archive.name)] != [digest + "  " + archive.name]:
    raise ValueError("Missing, duplicated or incorrect checksum")
print(archive.name, digest, flush=True)

with tempfile.TemporaryDirectory(prefix="TopicTrail test ") as folder:
    work = Path(folder)
    name = "topictrail.exe" if system == "windows" else "topictrail"
    exe = work / name
    with zipfile.ZipFile(archive) as bundle:
        if bundle.namelist() != [name]:
            raise ValueError("Expected a single executable")
        exe.write_bytes(bundle.read(name))
    exe.chmod(0o755)
    env = {k: v for k, v in os.environ.items() if k.upper() in ("SYSTEMROOT", "WINDIR", "TEMP", "TMP")}
    env["PATH"] = ""
    def cli(flag):
        return sp.check_output([exe, flag], cwd=work, env=env, timeout=15).decode("utf-8")

    if cli("--version").strip() != f"TopicTrail {version} {system}/{cpu}":
        raise ValueError("Version or CPU mismatch")
    notices = cli("--licenses")
    if "Apache License" not in notices or "franz-go" not in notices:
        raise ValueError("Missing license notices")
    proc = sp.Popen([exe, "--demo", "--no-browser"], cwd=work, env=env, stdout=sp.PIPE)
    try:
        if args.expected_sid is not None:
            verify(args.expected_sid, proc.pid)
        first_line = queue.Queue()
        threading.Thread(target=lambda: first_line.put(proc.stdout.readline()), daemon=True).start()
        found = re.search(rb"http://127\.0\.0\.1:(\d+)", first_line.get(timeout=15))
        if not found:
            raise RuntimeError("No loopback URL")
        address = found[0].decode()
        def read(path):
            client = http.client.HTTPConnection("127.0.0.1", int(found[1]), timeout=8)
            try:
                client.request("GET", path)
                response = client.getresponse()
                if response.status != 200:
                    raise ValueError(f"Unexpected response for {path}")
                return response.read()
            finally:
                client.close()
        if b"/dist/app.js" not in read("/") or b"Stored offset only" not in read("/dist/app.js"):
            raise ValueError("Embedded UI failed")
        if json.loads(read("/api/session"))["mode"] != "demo":
            raise ValueError("Wrong session mode")
        topic = next(t for t in json.loads(read("/api/catalog"))["topics"] if t["name"] == "orders.created")
        if {g["status"] for g in topic["groups"]} != {"assigned", "stored", "unknown"}:
            raise ValueError("Missing relationship state")
        rows = json.loads(read("/api/partitions?topic=orders.created&group=billing-service"))["rows"]
        if rows[3]["lag"] != {"value": "8420"} or rows[7]["lag"] != {"issue": "missing"}:
            raise ValueError("Incorrect lag or missing offset")
        print("Packaged demo, UI and HTTP data passed", flush=True)
        if args.browser:
            sp.run(["node", "tests/browser.mjs"], cwd=root, env=dict(os.environ, TT_DEMO_URL=address),
                   timeout=90, check=True)
        if proc.poll() is not None:
            raise RuntimeError("Unexpected application exit")
    finally:
        # A hosted Windows process may have no interactive console. Termination
        # there is test cleanup, not evidence of Ctrl+C or UAC behavior.
        proc.terminate()
        try:
            code = proc.wait(timeout=10)
        except sp.TimeoutExpired:
            proc.kill()
            proc.wait()
            raise
        proc.stdout.close()
    if system != "windows" and code:
        raise RuntimeError(f"Unexpected exit {code}")
    if list(work.iterdir()) != [exe]:
        raise RuntimeError("The application wrote files in its working directory")
    print("Windows runner cleanup only" if system == "windows" else "Clean SIGTERM exit")
