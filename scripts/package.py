"""Build deterministic single-file archives on a Unix development host."""
import hashlib
import contextlib
import os
from pathlib import Path
import re
import subprocess as sp
import tempfile
import zipfile

ROOT = Path(__file__).resolve().parents[1]
VERSION = re.search(r'const version = "([^"]+)"', (ROOT / "main.go").read_text())[1]
OUT = ROOT / "bin" / VERSION
TARGETS = [("windows", "amd64"), ("darwin", "arm64"), ("darwin", "amd64"),
           ("linux", "amd64"), ("linux", "arm64")]


def build(work, system, arch):
    name = "topictrail.exe" if system == "windows" else "topictrail"
    target = work / name
    if system == "windows":
        manifest = ROOT / "scripts" / "topictrail.exe.manifest"
        resource = work / "manifest_windows_amd64.syso"
        sp.run(["go", "tool", "rsrc", "-arch", arch,
                "-manifest", manifest, "-o", resource], cwd=ROOT, check=True)
    # Go's linker opens .syso files directly, so this generated resource
    # must be physically present beside main.go only for the Windows build.
    embedded = (tempfile.NamedTemporaryFile(prefix="manifest_", suffix="_windows_amd64.syso", dir=ROOT)
                if system == "windows" else contextlib.nullcontext())
    with embedded as handle:
        if handle:
            handle.write(resource.read_bytes())
            handle.flush()
        sp.run(["go", "build", "-mod=readonly", "-trimpath", "-buildvcs=false", "-ldflags=-s -w -buildid=",
                "-o", target, "."], env=dict(os.environ, CGO_ENABLED="0", GOOS=system, GOARCH=arch),
               cwd=ROOT, check=True)
    data = target.read_bytes()
    if system == "windows" and manifest.read_bytes() not in data:
        raise RuntimeError("Windows application manifest missing")
    stem = f"topictrail-{VERSION}-{system}-{arch}"
    archive = OUT / (stem + ".zip")
    entry = zipfile.ZipInfo(name, date_time=(2026, 1, 1, 0, 0, 0))
    entry.create_system = 3
    entry.external_attr = 0o100755 << 16
    with zipfile.ZipFile(archive, "w") as bundle:
        bundle.writestr(entry, data, compress_type=zipfile.ZIP_DEFLATED, compresslevel=9)
    with zipfile.ZipFile(archive) as bundle:
        assert bundle.namelist() == [name] and bundle.read(name) == data
    print("Packaged", archive.name, flush=True)
    return archive


OUT.mkdir(parents=True, exist_ok=True)
with tempfile.TemporaryDirectory(dir=OUT) as temp:
    archives = [build(Path(temp), *target) for target in TARGETS]
(OUT / "SHA256SUMS").write_text("".join(
    f"{hashlib.sha256(path.read_bytes()).hexdigest()}  {path.name}\n" for path in archives))
