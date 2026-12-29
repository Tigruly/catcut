"""Install the pinned Apache-2.0 TinyASR source and offline models (macOS / Windows)."""
import gzip
import hashlib
from pathlib import Path
import shutil
import subprocess
import tempfile
import urllib.request

ROOT = Path(__file__).resolve().parents[1]
APP = ROOT / "app" / "src-tauri"
REV = "c2e03f26442ab2e4b9e14c3919a85eede2f86d84"
FILES = {
    "en-ru-uk.tzf": "78ab8bfdf294829dcc804ec9403283bb9ce4e69483ea59812c49ea5934b7ee69",
    "silero_vad.onnx": "f6f4407b41e05e277e7f5cfd9b9ae957b1dfe763c6076a934734c0b448e09b31",
    "tinylid.bin": "fd4535843d26625a3267b5ca269e145007c62188da718672930bb409653e64bc",
}

def install():
    vendor = APP / "vendor" / "tinyasr"
    if not (vendor / "VERSION").exists() or (vendor / "VERSION").read_text() != REV:
        with tempfile.TemporaryDirectory() as work:
            def git(*args):
                subprocess.run(["git", *args], cwd=work, check=True)
            git("init", "-q")
            git("remote", "add", "origin", "https://github.com/dkaraush/tinyasr.git")
            git("config", "remote.origin.promisor", "true")
            git("config", "remote.origin.partialclonefilter", "blob:none")
            git("fetch", "--depth=1", "--filter=blob:none", "origin", REV)
            git("checkout", "FETCH_HEAD", "--", "src", "Cargo.toml", "LICENSE")
            shutil.copytree(Path(work)/"src", vendor/"src", dirs_exist_ok=True)
            for name in ("Cargo.toml", "LICENSE"):
                shutil.copyfile(Path(work)/name, vendor/name)
            (vendor/"VERSION").write_text(REV)
    models = APP / "resources" / "models"
    models.mkdir(exist_ok=True, parents=True)
    for name, digest in FILES.items():
        dest = models / name
        if dest.exists() and hashlib.sha256(dest.read_bytes()).hexdigest() == digest:
            continue
        url = f"https://raw.githubusercontent.com/dkaraush/tinyasr/{REV}/models/{name}.gz"
        with urllib.request.urlopen(url, timeout=120) as raw:
            data = gzip.decompress(raw.read())
        if hashlib.sha256(data).hexdigest() != digest:
            raise ValueError(f"TinyASR: incorrect checksum for {name}")
        dest.write_bytes(data)
    for license_path in (ROOT / "docs" / "licenses").glob("*-LICENSE.txt"):
        shutil.copyfile(license_path, models/license_path.name)

if __name__ == "__main__":
    install()
