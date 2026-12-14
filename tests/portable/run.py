"""Optional offline tests of Linux packages using an explicitly chosen local Docker socket."""
import hashlib
import io
import os
from pathlib import Path
import re
import subprocess as sp
import sys
import tarfile
import tempfile
import zipfile

root = Path(__file__).resolve().parents[2]
if len(sys.argv) != 2 or not Path(sys.argv[1]).is_socket():
    raise SystemExit("Pass the path to a local Docker socket")
docker = ["docker", "--host", "unix://" + str(Path(sys.argv[1]).absolute())]
out = root / "bin" / re.search(r'const version = "([^"]+)"', (root / "main.go").read_text())[1]
for line in (out / "SHA256SUMS").read_text().splitlines():
    digest, name = line.split()
    if "-linux-" not in name:
        continue
    arch = Path(name).stem.split("-")[-1]
    platform = "linux/" + arch
    archive = out / name
    if hashlib.sha256(archive.read_bytes()).hexdigest() != digest:
        raise ValueError("Checksum mismatch for " + name)
    with tempfile.TemporaryDirectory(dir=out) as temp:
        probe = Path(temp) / "probe"
        sp.run(["go", "build", "-trimpath", "-o", probe, "./tests/portable"], cwd=root, check=True,
               env=dict(os.environ, GOOS="linux", GOARCH=arch, CGO_ENABLED="0"))
        buf = io.BytesIO()
        with tarfile.open(mode="w", fileobj=buf) as tar, zipfile.ZipFile(archive) as package:
            for entry, data in (("probe", probe.read_bytes()), ("topictrail", package.read("topictrail"))):
                info = tarfile.TarInfo(entry)
                info.size, info.mode = len(data), 0o755
                tar.addfile(info, io.BytesIO(data))
        print("Testing", name, flush=True)
        image = sp.check_output(docker + ["import", "--platform", platform, "-"], input=buf.getvalue()).decode().strip()
        if not re.fullmatch("sha256:[0-9a-f]{64}", image):
            raise RuntimeError("Unexpected Docker image ID")
        try:
            sp.run(docker + ["run", "--rm", "--pull=never", "--platform", platform, "--network=none",
                             "--cap-drop=ALL", "--security-opt=no-new-privileges", "--read-only",
                             "--user=65534:65534", image, "/probe"], check=True)
        finally:
            sp.run(docker + ["image", "rm", image], check=True)
