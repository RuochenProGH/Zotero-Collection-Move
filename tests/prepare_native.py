"""Prepare an isolated Zotero runtime/profile. Never uses the real library."""
import json
from pathlib import Path
import shutil
import sys
from zipfile import ZipFile

root = Path(__file__).resolve().parents[1]
base = root / ".local-test"
if len(sys.argv) != 2:
    raise SystemExit("Usage: python tests/prepare_native.py <Zotero-installation-directory>")
source = Path(sys.argv[1]).resolve()
runtime = base / "runtime"
runtime.mkdir(parents=True, exist_ok=True)
for file in source.iterdir():
    if file.is_file() and not (runtime / file.name).exists():
        shutil.copy2(file, runtime / file.name)
if not (runtime / "app").exists():
    shutil.copytree(source / "app", runtime / "app")
runner = (root / "tests" / "native.js").as_uri()
hook = """
window.addEventListener('load', () => {
 const scope = { Zotero, Services, Ci, Cc, ChromeUtils, IOUtils, PathUtils };
 Services.scriptloader.loadSubScript(%s, scope);
}, {once:true});
""" % json.dumps(runner)
with ZipFile(source / "app" / "omni.ja") as original:
    with ZipFile(runtime / "app" / "omni.ja", "w") as target:
        for entry in original.infolist():
            data = original.read(entry.filename)
            if entry.filename == "chrome/content/zotero/standalone/standalone.js":
                data += hook.encode("utf-8")
            target.writestr(entry, data)
for directory in ("profile", "data"):
    (base / directory).mkdir(exist_ok=True)
prefs = {
    "extensions.zotero.useDataDir": True,
    "extensions.zotero.dataDir": str(base / "data"),
    "extensions.zotero.firstRun": False,
    "extensions.zotero.sync.autoSync": False,
    "extensions.zotero.httpServer.enabled": False,
    "extensions.zotero.automaticScraperUpdates": False,
    "app.update.enabled": False,
    "extensions.update.enabled": False,
    "browser.shell.checkDefaultBrowser": False,
    "extensions.autoDisableScopes": 0,
    "extensions.enabledScopes": 15,
    "extensions.logging.enabled": True,
    "extensions.startupScanScopes": 15,
}
(base / "profile" / "user.js").write_text("\n".join(
    f"user_pref({json.dumps(key)}, {json.dumps(value)});" for key, value in prefs.items()
), encoding="utf-8")
print(runtime / "zotero.exe")
