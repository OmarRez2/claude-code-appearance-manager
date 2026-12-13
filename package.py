"""Reproducible source distributions. No recursive collection from a user's machine."""
from hashlib import sha256
from io import BytesIO
import gzip
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tarfile
import tempfile
import zipfile

version = json.loads(Path("package.json").read_text())["version"]
stem = "claude-code-appearance-manager-" + version
files = json.loads(subprocess.check_output(["node", "-p", "JSON.stringify(require('./setup').baseFiles)"]))
native = []
if sys.platform == "win32":
    native = json.loads(subprocess.check_output(["node","-p","JSON.stringify(require('./setup').nativeFiles)"]))
    if Path("windows/build.ps1").exists():
        subprocess.run(["pwsh","-NoProfile","-File","windows/build.ps1"],check=True)
files += ["install.cmd","install.sh","README.md","CHANGELOG.md","docs/INSTALL.md","docs/TROUBLESHOOTING.md",
          "docs/ARCHITECTURE.md","docs/editor.png","docs/presets.png","docs/connection.png","security_best_practices_report.md"]
dist = Path("dist")
dist.mkdir(exist_ok=True)
windows = dist / (stem+"-windows.zip")
unix = dist / (stem+"-macos-linux.tar.gz")
with zipfile.ZipFile(windows,"w") as z, unix.open("wb") as out, \
        gzip.GzipFile(filename="", mode="wb", fileobj=out, mtime=0) as gz, \
        tarfile.open(mode="w",fileobj=gz) as tar:
    for file in sorted(files + native):
        source = Path(file)
        if source.is_symlink() or not source.resolve().is_relative_to(Path.cwd()):
            raise ValueError(file)
        data = source.read_bytes()
        if file not in native and source.suffix not in (".png",".ico"):
            data = data.replace(b"\r\n",b"\n")
            if file.endswith(".cmd"):
                data = data.replace(b"\n",b"\r\n")
        name = stem+"/"+file
        entry_zip = zipfile.ZipInfo(name)
        entry_zip.create_system = 0
        z.writestr(entry_zip,data)
        if file in native:
            continue
        entry = tarfile.TarInfo(name)
        entry.size = len(data)
        entry.mode = 0o755 if file.endswith(".sh") else 0o644
        tar.addfile(entry, BytesIO(data))

with (dist/"SHA256SUMS").open("w",encoding="ascii",newline="\n") as sums:
    for archive in ([windows,unix] if native else [unix]):
        sums.write(sha256(archive.read_bytes()).hexdigest()+"  "+archive.name+"\n")

with tempfile.TemporaryDirectory() as temp:
    root = Path(temp)
    with zipfile.ZipFile(windows) as z, tarfile.open(unix) as tar:
        assert set(z.namelist()) == {stem+"/"+f for f in files+native}
        assert set(tar.getnames()) == {stem+"/"+f for f in files}
        for name in tar.getnames():
            assert z.read(name) == tar.extractfile(name).read()
        if "--test" in sys.argv:
            if sys.platform == "win32":
                z.extractall(root)
            else:
                tar.extractall(root,filter="data")
    if not native:
        windows.unlink()
    if "--test" in sys.argv:
        app = root/stem
        shutil.copytree("tests",app/"tests")
        subprocess.run(["node","--test","tests/core.test.js","tests/connection.test.js"],cwd=app,check=True)
        subprocess.run([sys.executable,"tests/browser.py"],cwd=app,check=True)
print((dist/"SHA256SUMS").read_text())
