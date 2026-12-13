"""Validate a tagged build's assets without executing archived code."""
from hashlib import sha256
import json
from pathlib import Path
import re
import sys
import tarfile
import zipfile

tag, folder = sys.argv[1:]
version = json.loads(Path("package.json").read_text())["version"]
if tag != "v"+version or not re.fullmatch(r"v\d+\.\d+\.\d+",tag):
    raise SystemExit("Expected a stable tag matching the package version")
root = Path(folder)
stem = "claude-code-appearance-manager-"+version
win = root/"package-Windows"/(stem+"-windows.zip")
mac = root/"package-macOS"/(stem+"-macos-linux.tar.gz")
linux = root/"package-Linux"/mac.name
if mac.read_bytes() != linux.read_bytes():
    raise SystemExit("Unix archive mismatch")
native = {stem+"/native/"+f for f in (
    "Claude Code Appearance Manager.exe","WebView2Loader.dll",
    "Microsoft.Web.WebView2.Core.dll","Microsoft.Web.WebView2.WinForms.dll",
    "WebView2-LICENSE.txt","WebView2-NOTICE.txt")}
with zipfile.ZipFile(win) as z, tarfile.open(linux) as t:
    if set(z.namelist()) != set(t.getnames()) | native or z.testzip():
        raise SystemExit("Unexpected Windows package contents")
    if len(set(z.namelist())) != len(z.namelist()) or len(set(t.getnames())) != len(t.getnames()):
        raise SystemExit("Duplicate archive entry")
    for member in t:
        if not member.isfile() or not member.name.startswith(stem+"/") or ".." in member.name.split("/"):
            raise SystemExit("Unexpected archive entry")
        if t.extractfile(member).read() != z.read(member.name):
            raise SystemExit("Common package files differ")
out = root/"verified"
out.mkdir(exist_ok=True)
with (out/"SHA256SUMS").open("w",encoding="ascii",newline="\n") as sums:
    for file in (win,linux):
        data=file.read_bytes()
        (out/file.name).write_bytes(data)
        sums.write(sha256(data).hexdigest()+"  "+file.name+"\n")
notes = Path("CHANGELOG.md").read_text(encoding="utf8").split("## "+version+"\n",1)[1].split("\n## ",1)[0]
(root/"notes.md").write_text(notes.strip()+"\n\nDownload the installer or portable archive for your platform and verify SHA256SUMS. "
    "See the [installation guide](https://github.com/OmarRez2/claude-code-appearance-manager/blob/"+tag+"/docs/INSTALL.md). "
    "Upgrading from 1.0.x? Open Connection and choose Repair to migrate your status line. "
    "Hosted tests cover isolated profiles. Desktop trust prompts, taskbar pinning and live sessions require manual verification.\n",encoding="utf8")
print((out/"SHA256SUMS").read_text())
