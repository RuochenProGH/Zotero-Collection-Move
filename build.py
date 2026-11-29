"""Build a reproducible XPI without dependencies."""
import hashlib
import json
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parent
manifest = json.loads((ROOT / "manifest.json").read_text(encoding="utf-8"))
application = manifest["applications"]["zotero"]
for key in ("id", "update_url", "strict_min_version", "strict_max_version"):
    if not application.get(key):
        raise ValueError(f"Missing required applications.zotero.{key}")
output = ROOT / "dist" / f"zotero-collection-move-{manifest['version']}.xpi"
output.parent.mkdir(exist_ok=True)
with ZipFile(output, "w") as archive:
    for name in ("manifest.json", "bootstrap.js", "transaction-compat.js", "LICENSE"):
        entry = ZipInfo(name, date_time=(1980, 1, 1, 0, 0, 0))
        entry.create_system = 3
        entry.external_attr = 0o100644 << 16
        entry.compress_type = ZIP_DEFLATED
        archive.writestr(entry, (ROOT / name).read_bytes().replace(b"\r\n", b"\n"))
with ZipFile(output) as archive:
    assert archive.testzip() is None
updates = {"addons": {application["id"]: {"updates": [{
    "version": manifest["version"],
    "update_link": "https://github.com/RuochenProGH/Zotero-Collection-Move/releases/download/"
        f"v{manifest['version']}/{output.name}",
    "update_hash": "sha256:" + hashlib.sha256(output.read_bytes()).hexdigest(),
    "applications": {"zotero": {
        "strict_min_version": application["strict_min_version"],
        "strict_max_version": application["strict_max_version"],
    }},
}]}}}
(ROOT / "updates.json").write_text(json.dumps(updates, indent=2) + "\n", encoding="utf-8")
print(output)
