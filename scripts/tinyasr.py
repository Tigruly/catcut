"""Install the pinned Apache-2.0 TinyASR source and offline models (macOS / Windows)."""
import gzip
import hashlib
from pathlib import Path
import shutil
import json
from concurrent.futures import ThreadPoolExecutor
import time
import urllib.request

ROOT = Path(__file__).resolve().parents[1]
APP = ROOT / "app" / "src-tauri"
REV = "c2e03f26442ab2e4b9e14c3919a85eede2f86d84"
FILES = {
    "en-ru-uk.tzf": "78ab8bfdf294829dcc804ec9403283bb9ce4e69483ea59812c49ea5934b7ee69",
    "silero_vad.onnx": "f6f4407b41e05e277e7f5cfd9b9ae957b1dfe763c6076a934734c0b448e09b31",
    "tinylid.bin": "fd4535843d26625a3267b5ca269e145007c62188da718672930bb409653e64bc",
}

def download(name, dest, digest):
    if dest.exists() and hashlib.sha256(dest.read_bytes()).hexdigest() == digest:
        return
    url = f"https://raw.githubusercontent.com/dkaraush/tinyasr/{REV}/{name}"
    for attempt in range(3):
        try:
            with urllib.request.urlopen(url, timeout=120) as raw:
                data = raw.read()
            if name.endswith(".gz"):
                data = gzip.decompress(data)
            if hashlib.sha256(data).hexdigest() != digest:
                raise ValueError(f"TinyASR: incorrect checksum for {name}")
            dest.parent.mkdir(exist_ok=True, parents=True)
            dest.write_bytes(data)
            return
        except OSError:
            if attempt == 2:
                raise
            time.sleep(2**attempt)


def install():
    vendor = APP / "vendor" / "tinyasr"
    files = json.loads((ROOT / "scripts" / "tinyasr-files.json").read_text())
    with ThreadPoolExecutor(max_workers=4) as pool:
        tasks = [pool.submit(download, name, vendor/name, sha) for name, sha in files.items()]
        for task in tasks:
            task.result()
    models = APP / "resources" / "models"
    for name, digest in FILES.items():
        download(f"models/{name}.gz", models/name, digest)
    for license_path in (ROOT / "docs" / "licenses").glob("*-LICENSE.txt"):
        shutil.copyfile(license_path, models/license_path.name)

if __name__ == "__main__":
    install()
