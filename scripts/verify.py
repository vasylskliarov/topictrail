"""Validate all archives and run the packaged binary on the actual host."""
import hashlib
import os
from pathlib import Path
import subprocess as sp
import tempfile
import zipfile

root = Path(__file__).resolve().parents[1]
goos, arch = sp.check_output(["go", "env", "GOOS", "GOARCH"], text=True).split()
version = sp.check_output([root / "bin/topictrail", "--version"], text=True).split()[1]
out = root / "bin" / version
hashes = (out / "SHA256SUMS").read_text().splitlines()
assert len(hashes) == 5
with tempfile.TemporaryDirectory(dir=out) as directory:
    for line in hashes:
        digest, name = line.split()
        archive = out / name
        assert hashlib.sha256(archive.read_bytes()).hexdigest() == digest
        system, cpu = archive.stem.split("-")[-2:]
        entry = "topictrail.exe" if system == "windows" else "topictrail"
        with zipfile.ZipFile(archive) as z:
            assert z.namelist() == [entry]
            executable = Path(directory) / archive.stem / entry
            executable.parent.mkdir()
            executable.write_bytes(z.read(entry))
            executable.chmod(0o755)
        info = sp.check_output(["go", "version", "-m", executable], text=True)
        for flag in ("CGO_ENABLED=0", "GOOS=" + system, "GOARCH=" + cpu):
            assert flag in info
        if system == "windows":
            assert (root / "scripts/topictrail.exe.manifest").read_bytes() in executable.read_bytes()
        print("Verified", name, flush=True)
    native = Path(directory) / f"topictrail-{version}-{goos}-{arch}" / "topictrail"
    sp.run([native, "--version"], check=True)
    assert "Apache License" in sp.check_output([native, "--licenses"], text=True)
    env = dict(os.environ, TT_BINARY=str(native))
    sp.run(["node", "tests/browser.mjs"], env=env, cwd=root, check=True)
    sp.run(["python3", "-B", "tests/kafka/run.py"], env=env, cwd=root, check=True)
