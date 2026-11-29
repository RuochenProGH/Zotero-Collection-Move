"""Verify the release archive is deterministic and contains only release files."""
import hashlib
import json
from pathlib import Path
import subprocess
import sys
from zipfile import ZipFile

root = Path(__file__).resolve().parents[1]
manifest = json.loads((root / "manifest.json").read_text(encoding="utf-8"))
output = root / "dist" / f"zotero-collection-move-{manifest['version']}.xpi"
subprocess.run([sys.executable, str(root / "build.py")], check=True, capture_output=True)
first = output.read_bytes()
subprocess.run([sys.executable, str(root / "build.py")], check=True, capture_output=True)
assert first == output.read_bytes(), "Build is not reproducible"
with ZipFile(output) as archive:
    assert archive.testzip() is None
    assert set(archive.namelist()) == {"manifest.json", "bootstrap.js", "transaction-compat.js", "LICENSE"}
    packaged = json.loads(archive.read("manifest.json"))
    assert packaged == manifest
    for key in ("id", "update_url", "strict_min_version", "strict_max_version"):
        assert packaged["applications"]["zotero"][key]
    assert packaged["applications"]["zotero"]["update_url"].startswith("https://")
    assert archive.read("bootstrap.js") == (root / "bootstrap.js").read_bytes().replace(b"\r\n", b"\n")
    assert archive.read("transaction-compat.js") == (root / "transaction-compat.js").read_bytes().replace(b"\r\n", b"\n")
    for name in archive.namelist():
        data = archive.read(name)
        assert b".local-test" not in data and b"R:\\" not in data and b"C:\\Users" not in data
update = json.loads((root / "updates.json").read_text(encoding="utf-8"))["addons"][manifest["applications"]["zotero"]["id"]]["updates"][0]
assert update["version"] == manifest["version"]
assert update["update_hash"] == "sha256:" + hashlib.sha256(first).hexdigest()
assert update["update_link"].endswith(f"/v{manifest['version']}/{output.name}")
assert update["applications"]["zotero"]["strict_max_version"] == manifest["applications"]["zotero"]["strict_max_version"]
print("PASS: deterministic archive, required manifest fields, matching sources, clean release contents")
print("SHA256:", hashlib.sha256(first).hexdigest())
