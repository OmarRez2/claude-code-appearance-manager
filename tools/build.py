"""Build installed-application packages. Standard library only; run from the repository root.

  python tools/build.py runtime  --target win32-x64 --out DIR      fetch, verify and extract the pinned Node.js
  python tools/build.py stage    --target win32-x64 --kind windows-installer --out DIR
  python tools/build.py windows-installer --target win32-x64 [--iscc ISCC.exe] [--test-identity]
  python tools/build.py deb      --target linux-x64
  python tools/build.py appdir   --target linux-x64 --out DIR      AppImage AppDir (appimagetool packs it in CI)
  python tools/build.py sums     [DIR]                              write SHA256SUMS for release files in DIR

Downloads are checked against the SHA-256 pins in tools/runtime.json. When gpg is available (or with
--require-signature), SHASUMS256.txt is also verified against the Node.js release key in tools/keys.
"""
from __future__ import annotations

import argparse
import gzip
import hashlib
import io
import json
import os
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile
import urllib.request
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PINS = json.loads((ROOT / "tools" / "runtime.json").read_text(encoding="utf-8"))
CACHE = ROOT / "dist" / ".cache" / "node"
VERSION = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))["version"]
NAME = "Claude Code Appearance Manager"
SLUG = "claude-code-appearance-manager"
STEM = f"{SLUG}-{VERSION}"
EXPERIMENTAL = {"win32-arm64"}  # x86 launcher under emulation with a native ARM64 Node.js


def sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def fetch(url: str, dest: Path) -> Path:
    if not url.startswith("https://nodejs.org/dist/"):
        raise SystemExit(f"refusing download outside nodejs.org: {url}")
    if dest.exists():
        return dest
    dest.parent.mkdir(parents=True, exist_ok=True)
    part = dest.with_suffix(dest.suffix + ".part")
    with urllib.request.urlopen(url, timeout=120) as r, part.open("wb") as out:
        shutil.copyfileobj(r, out)
    part.replace(dest)
    return dest


def verify_signature(required: bool) -> None:
    """Verify SHASUMS256.txt.asc with the committed release key and cross-check every pin against it."""
    gpg = shutil.which("gpg")
    if not gpg:
        if required:
            raise SystemExit("gpg is required for --require-signature")
        print("note: gpg not found; relying on the SHA-256 pins in tools/runtime.json", file=sys.stderr)
        return
    asc = fetch(PINS["base"] + "SHASUMS256.txt.asc", CACHE / PINS["version"] / "SHASUMS256.txt.asc")
    key = ROOT / "tools" / "keys" / f"nodejs-{PINS['signer']}.asc"
    with tempfile.TemporaryDirectory() as home:
        env = dict(os.environ, GNUPGHOME=home)
        # MSYS gpg on Windows expects POSIX paths.
        msys = os.name == "nt" and ("git" in gpg.lower() or "msys" in gpg.lower())
        conv = (lambda p: re.sub(r"^([A-Za-z]):", lambda m: "/" + m.group(1).lower(), str(p).replace("\\", "/"))) if msys else str
        env["GNUPGHOME"] = conv(home)
        subprocess.run([gpg, "--batch", "--quiet", "--import", conv(key)], env=env, check=True, capture_output=True)
        res = subprocess.run([gpg, "--batch", "--status-fd", "1", "--verify", conv(asc)], env=env, capture_output=True, text=True)
        if res.returncode != 0 or f"VALIDSIG {PINS['signer']}" not in res.stdout:
            raise SystemExit("SHASUMS256.txt.asc signature check failed:\n" + res.stderr)
    signed = asc.read_text(encoding="utf-8")
    for target in PINS["targets"].values():
        if not re.search(rf"^{target['sha256']}\s+{re.escape(target['file'])}$", signed, re.M):
            raise SystemExit(f"pin for {target['file']} does not match the signed SHASUMS256.txt")
    print("verified SHASUMS256.txt signature from", PINS["signer"])


def runtime(target: str, out: Path, archive: Path | None = None, require_signature: bool = False) -> Path:
    pin = PINS["targets"][target]
    if archive is None:
        verify_signature(require_signature)
        archive = fetch(PINS["base"] + pin["file"], CACHE / PINS["version"] / pin["file"])
    if sha256(archive) != pin["sha256"]:
        raise SystemExit(f"{archive.name}: SHA-256 does not match the pin")
    top = pin["file"].rsplit(".tar", 1)[0].removesuffix(".zip")
    wanted = {f"{top}/{pin['binary']}": pin["binary"], f"{top}/LICENSE": "LICENSE"}
    if out.exists():
        shutil.rmtree(out)
    out.mkdir(parents=True)
    found = set()
    if pin["file"].endswith(".zip"):
        with zipfile.ZipFile(archive) as z:
            for name, as_ in wanted.items():
                (out / as_).parent.mkdir(parents=True, exist_ok=True)
                (out / as_).write_bytes(z.read(name))
                found.add(name)
    else:
        with tarfile.open(archive) as t:
            for m in t.getmembers():
                if m.name in wanted and m.isfile():
                    dest = out / wanted[m.name]
                    dest.parent.mkdir(parents=True, exist_ok=True)
                    dest.write_bytes(t.extractfile(m).read())
                    found.add(m.name)
    if found != set(wanted):
        raise SystemExit(f"archive is missing {set(wanted) - found}")
    binary = out / pin["binary"]
    binary.chmod(0o755)
    plat, arch = target.split("-")
    manifest = {"node": PINS["version"], "platform": plat, "arch": arch, "binary": pin["binary"], "sha256": sha256(binary)}
    (out / "RUNTIME.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    return out


def payload_files(target: str) -> list[str]:
    env = dict(os.environ, CLAUDE_CONFIG_DIR=tempfile.gettempdir(), CAM_APP_HOME=tempfile.gettempdir())
    base = json.loads(subprocess.check_output(["node", "-p", "JSON.stringify(require('./engine').baseFiles)"], cwd=ROOT, env=env))
    native = json.loads(subprocess.check_output(["node", "-p", "JSON.stringify(require('./engine').nativeFiles)"], cwd=ROOT, env=env))
    return base + (native if target.startswith("win32") else [])


def stage(target: str, kind: str, out: Path, archive: Path | None = None, require_signature: bool = False) -> Path:
    files = payload_files(target)
    if target.startswith("win32") and (ROOT / "windows" / "build.ps1").exists():
        launcher = ROOT / files[-6]
        sources = [ROOT / "package.json", *(ROOT / "windows").glob("*.cs"), ROOT / "windows" / "build.ps1", ROOT / "icon.ico"]
        if not launcher.exists() or any(src.stat().st_mtime_ns > launcher.stat().st_mtime_ns for src in sources):
            subprocess.run(["pwsh", "-NoProfile", "-File", str(ROOT / "windows" / "build.ps1")], check=True)
    if out.exists():
        shutil.rmtree(out)
    for f in files:
        src = ROOT / f
        if src.is_symlink() or not src.resolve().is_relative_to(ROOT):
            raise SystemExit(f"refusing {f}")
        dest = out / f
        dest.parent.mkdir(parents=True, exist_ok=True)
        data = src.read_bytes()
        if src.suffix in (".js", ".json", ".html", ".css", ".sh", ".md") or f == "LICENSE":
            data = data.replace(b"\r\n", b"\n")
        dest.write_bytes(data)
        if f.endswith(".sh"):
            dest.chmod(0o755)
    runtime(target, out / "runtime", archive, require_signature)
    plat, arch = target.split("-")
    (out / "distribution.json").write_text(json.dumps({"kind": kind, "version": VERSION, "arch": arch, "platform": plat,
                                                        "experimental": target in EXPERIMENTAL}, indent=2) + "\n", encoding="utf-8")
    (out / "THIRD-PARTY-NOTICES.txt").write_text(notices(target), encoding="utf-8")
    return out


def notices(target: str) -> str:
    parts = [f"{NAME} {VERSION} bundles the following third-party software.\n",
             f"Node.js {PINS['version']} ({target}) — MIT License and bundled-dependency notices: runtime/LICENSE\n  Source: https://github.com/nodejs/node\n"]
    if target.startswith("linux"):
        parts.append("AppImage builds only: AppImage type2 runtime 20251108 — MIT; statically links libfuse3 (LGPL-2.1), squashfuse (BSD-2-Clause) and zstd (BSD).\n  Source: https://github.com/AppImage/type2-runtime\n")
    if target.startswith("win32"):
        parts.append("Microsoft Edge WebView2 SDK 1.0.4370.26 (loader and .NET wrappers) — BSD-3-Clause: native/WebView2-LICENSE.txt, native/WebView2-NOTICE.txt\n")
    return "\n".join(parts)


def windows_installer(target: str, iscc: str | None, test_identity: bool, archive: Path | None, require_signature: bool) -> Path:
    arch = target.split("-")[1]
    work = ROOT / "dist" / f"stage-{target}"
    stage(target, "windows-installer", work, archive, require_signature)
    iscc = iscc or shutil.which("ISCC.exe") or os.environ.get("ISCC")
    if not iscc:
        raise SystemExit("Inno Setup 6.4+ (ISCC.exe) is required; pass --iscc")
    out = ROOT / "dist"
    defines = [f"/DAppVersion={VERSION}", f"/DArch={arch}", f"/DPayload={work}", f"/DOutputDir={out}"]
    if test_identity:
        defines.append("/DTestIdentity")
    subprocess.run([iscc, "/Qp", *defines, str(ROOT / "installer" / "windows" / "setup.iss")], check=True)
    name = f"{STEM}-windows-{arch}-setup{'-test' if test_identity else ''}.exe"
    return out / name


# ── Linux .deb (ar archive of deterministic tarballs; no maintainer scripts) ──
def _tar(entries: list[tuple[str, bytes | None, int]]) -> bytes:
    buf = io.BytesIO()
    with gzip.GzipFile(fileobj=buf, mode="wb", mtime=0) as gz, tarfile.open(fileobj=gz, mode="w", format=tarfile.GNU_FORMAT) as t:
        for name, data, mode in entries:
            info = tarfile.TarInfo(name)
            info.mtime, info.uid, info.gid, info.uname, info.gname = 0, 0, 0, "root", "root"
            info.mode = mode
            if data is None:
                info.type = tarfile.DIRTYPE
                t.addfile(info)
            else:
                info.size = len(data)
                t.addfile(info, io.BytesIO(data))
    return buf.getvalue()


def _ar(members: list[tuple[str, bytes]]) -> bytes:
    out = bytearray(b"!<arch>\n")
    for name, data in members:
        out += f"{name:<16}{0:<12}{0:<6}{0:<6}{'100644':<8}{len(data):<10}`\n".encode()
        out += data + (b"\n" if len(data) % 2 else b"")
    return bytes(out)


LAUNCHER = """#!/bin/sh
# Opens the editor in the default browser through the bundled runtime. Exit code 75 means restart.
dir=/opt/claude-code-appearance-manager
while :; do
  "$dir/runtime/bin/node" "$dir/server.js" --restartable "$@"
  status=$?
  [ "$status" -eq 75 ] || exit "$status"
done
"""
DESKTOP = """[Desktop Entry]
Type=Application
Name=Claude Code Appearance Manager
Comment=Design the Claude Code status line and theme
Exec={exec}
Icon=claude-code-appearance-manager
Terminal=false
Categories=Development;Utility;
StartupNotify=false
"""


def deb(target: str, archive: Path | None, require_signature: bool) -> Path:
    arch = {"linux-x64": "amd64", "linux-arm64": "arm64"}[target]
    work = ROOT / "dist" / f"stage-{target}-deb"
    stage(target, "deb", work, archive, require_signature)
    prefix = "opt/claude-code-appearance-manager"
    entries: list[tuple[str, bytes | None, int]] = []
    dirs = set()

    def add(path: str, data: bytes, mode: int) -> None:
        parts = path.split("/")
        for i in range(1, len(parts)):
            d = "./" + "/".join(parts[:i]) + "/"
            if d not in dirs:
                dirs.add(d)
                entries.append((d, None, 0o755))
        entries.append(("./" + path, data, mode))

    size = 0
    for f in sorted(p for p in work.rglob("*") if p.is_file()):
        rel = f.relative_to(work).as_posix()
        data = f.read_bytes()
        size += len(data)
        add(f"{prefix}/{rel}", data, 0o755 if rel in ("runtime/bin/node", "start.sh") else 0o644)
    add("usr/bin/claude-code-appearance-manager", LAUNCHER.encode(), 0o755)
    add("usr/share/applications/claude-code-appearance-manager.desktop", DESKTOP.format(exec="claude-code-appearance-manager").encode(), 0o644)
    add("usr/share/icons/hicolor/256x256/apps/claude-code-appearance-manager.png", (ROOT / "public" / "icon.png").read_bytes(), 0o644)
    copyright_text = ("Format: https://www.debian.org/doc/packaging-manuals/copyright-format/1.0/\nUpstream-Name: claude-code-appearance-manager\n"
                      "Source: https://github.com/OmarRez2/claude-code-appearance-manager\n\nFiles: *\nLicense: MIT\n\n"
                      f"Files: {prefix}/runtime/*\nLicense: MIT and others, see /{prefix}/runtime/LICENSE\n\n"
                      + (ROOT / "LICENSE").read_text(encoding="utf-8"))
    add("usr/share/doc/claude-code-appearance-manager/copyright", copyright_text.encode(), 0o644)
    control = (f"Package: claude-code-appearance-manager\nVersion: {VERSION}\nArchitecture: {arch}\n"
               "Maintainer: OmarRez2 <OmarRez2@users.noreply.github.com>\nSection: devel\nPriority: optional\n"
               f"Installed-Size: {size // 1024 + 1}\nDepends: libc6 (>= 2.28), libstdc++6, xdg-utils\n"
               "Homepage: https://github.com/OmarRez2/claude-code-appearance-manager\n"
               "Description: Appearance editor for the Claude Code status line and theme\n"
               " Designs the Claude Code status line and colour theme with a live preview.\n"
               " Bundles its own Node.js runtime. Not affiliated with Anthropic.\n")
    md5 = "".join(f"{hashlib.md5(d).hexdigest()}  {n[2:]}\n" for n, d, _ in entries if d is not None)
    control_tar = _tar([("./", None, 0o755), ("./control", control.encode(), 0o644), ("./md5sums", md5.encode(), 0o644)])
    out = ROOT / "dist" / f"{STEM}-linux-{arch}.deb"
    out.write_bytes(_ar([("debian-binary", b"2.0\n"), ("control.tar.gz", control_tar), ("data.tar.gz", _tar(entries))]))
    return out


APPRUN = """#!/bin/sh
# AppImage entry point. The status line never runs from this read-only mount: connecting copies the runtime
# and renderer to per-user folders first.
here="$(dirname "$(readlink -f "$0")")"
while :; do
  "$here/usr/lib/claude-code-appearance-manager/runtime/bin/node" "$here/usr/lib/claude-code-appearance-manager/server.js" --restartable "$@"
  status=$?
  [ "$status" -eq 75 ] || exit "$status"
done
"""


def appdir(target: str, out: Path, archive: Path | None, require_signature: bool) -> Path:
    if out.exists():
        shutil.rmtree(out)
    stage(target, "appimage", out / "usr" / "lib" / SLUG, archive, require_signature)
    (out / "AppRun").write_text(APPRUN, encoding="utf-8", newline="\n")
    (out / "AppRun").chmod(0o755)
    (out / f"{SLUG}.desktop").write_text(DESKTOP.format(exec="AppRun"), encoding="utf-8", newline="\n")
    shutil.copyfile(ROOT / "public" / "icon.png", out / f"{SLUG}.png")
    icon = out / "usr" / "share" / "icons" / "hicolor" / "256x256" / "apps"
    icon.mkdir(parents=True)
    shutil.copyfile(ROOT / "public" / "icon.png", icon / f"{SLUG}.png")
    return out


def sums(directory: Path) -> Path:
    files = sorted(p for p in directory.iterdir() if p.is_file() and p.name.startswith(SLUG) and not p.name.endswith((".part", "-test.exe")))
    out = directory / "SHA256SUMS"
    out.write_text("".join(f"{sha256(p)}  {p.name}\n" for p in files), encoding="ascii", newline="\n")
    return out


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("command", choices=["runtime", "stage", "windows-installer", "deb", "appdir", "sums"])
    ap.add_argument("dir", nargs="?")
    ap.add_argument("--target", choices=sorted(PINS["targets"]))
    ap.add_argument("--kind", default="windows-installer")
    ap.add_argument("--out")
    ap.add_argument("--archive", help="use an already downloaded Node.js archive (still checked against its pin)")
    ap.add_argument("--iscc")
    ap.add_argument("--test-identity", action="store_true", help="separate app ID and name for isolated install tests")
    ap.add_argument("--require-signature", action="store_true")
    a = ap.parse_args()
    archive = Path(a.archive) if a.archive else None
    if a.command == "sums":
        print(sums(Path(a.dir or ROOT / "dist")))
        return
    if not a.target:
        ap.error("--target is required")
    if a.command == "runtime":
        print(runtime(a.target, Path(a.out), archive, a.require_signature))
    elif a.command == "stage":
        print(stage(a.target, a.kind, Path(a.out), archive, a.require_signature))
    elif a.command == "windows-installer":
        print(windows_installer(a.target, a.iscc, a.test_identity, archive, a.require_signature))
    elif a.command == "deb":
        print(deb(a.target, archive, a.require_signature))
    elif a.command == "appdir":
        print(appdir(a.target, Path(a.out), archive, a.require_signature))


if __name__ == "__main__":
    main()
