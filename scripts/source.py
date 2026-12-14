"""Export the reviewable source files without importing ignored builds or local drafts."""
import hashlib
from pathlib import Path
import re
import zipfile

ROOT = Path(__file__).resolve().parents[1]
VERSION = re.search(r'const version = "([^"]+)"', (ROOT / "main.go").read_text())[1]
FILES = """
.github/workflows/check.yml .gitignore CHANGELOG.md CODEX_TASK.md CONTRIBUTING.md
LICENSE Makefile README.md SECURITY.md SUPPORT.md THIRD_PARTY_NOTICES.txt
demo.go demo_test.go go.mod go.sum kafka.go kafka_test.go main.go main_test.go
package-lock.json package.json scale_test.go session.go tsconfig.json
docs/GETTING_STARTED.md docs/INSTALL.md docs/RELEASE.md
docs/connect.png docs/limited.png docs/live.png docs/stale.png
docs/scale-1280.png docs/scale-390.png docs/scale-partial-1280.png docs/scale-partial-390.png
docs/topictrail.png docs/topictrail.webm
scripts/package.py scripts/smoke.py scripts/source.py scripts/topictrail.exe.manifest scripts/verify.py
scripts/windows-user.ps1 scripts/windows_token.py
tests/browser.mjs tests/kafka/Fixture.java tests/kafka/run.py tests/launch.mjs tests/live.mjs
tests/model.test.mjs tests/portable/main.go tests/portable/run.py tests/scale.mjs
ui/app.ts ui/model.ts web/index.html web/mark.svg web/styles.css
""".split()


def export():
    out = ROOT / "bin" / "source"
    out.mkdir(exist_ok=True, parents=True)
    archive = out / f"topictrail-{VERSION}-source.zip"
    with zipfile.ZipFile(archive, "w") as bundle:
        for name in sorted(FILES):
            path = ROOT / name
            if path.resolve() != path or not path.is_file():
                raise ValueError(f"Missing or linked source file: {name}")
            item = zipfile.ZipInfo(f"{archive.stem}/{name}", date_time=(2026, 1, 1, 0, 0, 0))
            item.create_system = 3
            item.external_attr = 0o100644 << 16
            bundle.writestr(item, path.read_bytes(), compress_type=zipfile.ZIP_DEFLATED, compresslevel=9)
    line = hashlib.sha256(archive.read_bytes()).hexdigest() + "  " + archive.name
    (out / "SHA256SUMS").write_text(line + "\n")
    print(line)


if __name__ == "__main__":
    export()
