"""Install, use and uninstall the Windows installer built with --test-identity, fully isolated.

  python tests/installer_windows.py dist/claude-code-appearance-manager-<v>-windows-x64-setup-test.exe

The test identity has its own uninstall entry and folder names and puts shortcuts inside the install folder,
so the real Start menu, desktop, installed application and Claude Code settings are never touched.
"""
import json
import os
import subprocess
import sys
import tempfile
import time
from contextlib import contextmanager
import winreg
from pathlib import Path

TEST_ID = "{0A54AC90-2678-4856-A301-84091A363C7C}_is1"
UNINSTALL = r"Software\Microsoft\Windows\CurrentVersion\Uninstall"
sys.stdout.reconfigure(encoding="utf-8")


def registered():
    try:
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, UNINSTALL + "\\" + TEST_ID) as k:
            return winreg.QueryValueEx(k, "DisplayVersion")[0]
    except FileNotFoundError:
        return None


def run(args, env, ok=True, **kw):
    r = subprocess.run(args, env=env, capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=180, **kw)
    if ok and r.returncode != 0:
        raise AssertionError(f"{args}\n{r.stdout}\n{r.stderr}")
    return r


@contextmanager
def test_directory():
    # WebView2 may release its profile lock shortly after the host exits.
    # Retry only cleanup, and still fail on persistent errors.
    temp = tempfile.TemporaryDirectory(prefix="cam installer ")
    try:
        yield temp.name
    finally:
        deadline = time.monotonic() + 30
        while True:
            try:
                temp.cleanup()
                break
            except OSError as exc:
                if exc.winerror not in (5, 32, 145) or time.monotonic() >= deadline:
                    raise
                time.sleep(0.25)


def main(installer: Path):
    if not installer.name.endswith("-setup-test.exe"):
        raise ValueError("Only a --test-identity installer is allowed")
    arch = "arm64" if "-windows-arm64-" in installer.name else "x64"
    assert registered() is None, "a previous test install is still registered; uninstall it first"
    with test_directory() as tmp:
        root = Path(tmp) / "عربي it's"
        app, cfg, home = root / "App Folder", root / "claude config", root / "app home"
        cfg.mkdir(parents=True)
        (cfg / "settings.json").write_text(json.dumps({"model": "opus", "statusLine": {"type": "command", "command": "echo previous"}}), encoding="utf-8")
        env = dict(os.environ, CLAUDE_CONFIG_DIR=str(cfg), CAM_APP_HOME=str(home), LOCALAPPDATA=str(root / "local"))
        app.mkdir()
        keep = app / "unrelated.js"
        keep.write_bytes(b"keep")
        log = root / "install.log"
        run([str(installer), "/VERYSILENT", "/SUPPRESSMSGBOXES", "/NORESTART", "/CURRENTUSER", f"/DIR={app}", f"/LOG={log}"], env)
        try:
            assert registered() == json.loads(Path("package.json").read_text(encoding="utf-8"))["version"], "uninstall entry"
            dist = json.loads((app / "distribution.json").read_text(encoding="utf-8"))
            assert dist["kind"] == "windows-installer" and dist["arch"] == arch and dist["experimental"] == (arch == "arm64"), dist
            for f in ["native/Claude Code Appearance Manager.exe", "runtime/node.exe", "runtime/RUNTIME.json", "runtime/LICENSE", "server.js", "THIRD-PARTY-NOTICES.txt"]:
                assert (app / f).is_file(), f
            assert json.loads((cfg / "settings.json").read_text(encoding="utf-8"))["statusLine"]["command"] == "echo previous", "installing must not change Claude settings"
            # Shortcut identity, read back through the Windows shell.
            aumid = run(["powershell.exe", "-NoProfile", "-Command",
                         f"(New-Object -ComObject Shell.Application).NameSpace('{str(app / 'test-links').replace(chr(39), chr(39)*2)}').Items() | % {{ $_.ExtendedProperty('System.AppUserModel.ID') }}"], env).stdout.strip()
            assert aumid == "OmarRez2.ClaudeCode.AppearanceManager", aumid
            node, setup = str(app / "runtime" / "node.exe"), str(app / "setup.js")
            status = json.loads(run([node, setup, "status", "--json", "--full-paths"], env).stdout)
            assert status["app"]["distribution"] == "windows-installer" and status["health"] == "third-party", status["health"]
            refused = run([node, setup, "connect"], env, ok=False)
            assert refused.returncode != 0 and "--replace" in refused.stderr
            run([node, setup, "connect", "--replace"], env)
            status = json.loads(run([node, setup, "status", "--json", "--full-paths", "--deep"], env).stdout)
            assert status["health"] == "connected" and status["runtime"]["kind"] == "managed" and status["runtime"]["verified"], status
            command = json.loads((cfg / "settings.json").read_text(encoding="utf-8"))["statusLine"]["command"]
            sample = json.dumps({"model": {"display_name": "Opus"}, "workspace": {"current_dir": str(root)}})
            for shell in (["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", command], [r"C:\Program Files\Git\bin\bash.exe", "-c", command]):
                if Path(shell[0]).is_absolute() and not Path(shell[0]).exists():
                    print("SKIPPED", shell[0]); continue
                out = run(shell, env, input=sample).stdout
                assert "Opus" in out, out
            selftest = run([str(app / "native" / "Claude Code Appearance Manager.exe"), "--self-test"], env, ok=False)
            print("launcher self-test exit code:", selftest.returncode, selftest.stderr.strip())
            assert selftest.returncode == 0, "native window self-test"
        finally:
            uninstaller = app / "unins000.exe"
            if uninstaller.exists():
                run([str(uninstaller), "/VERYSILENT", "/SUPPRESSMSGBOXES", "/NORESTART"], env)
        assert keep.read_bytes() == b"keep"
        assert registered() is None, "uninstall entry removed"
        assert not (app / "server.js").exists(), "application files removed"
        # The status line keeps working after uninstalling: it runs from per-user copies.
        out = run(["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", command], env, input=sample).stdout
        assert "Opus" in out
        engine = cfg / "appearance-manager-data" / "app" / "setup.js"
        persistent = next((home / "runtime").glob(f"node24-win32-{arch}")) / "node.exe"
        run([str(persistent), str(engine), "disconnect"], env)
        settings = json.loads((cfg / "settings.json").read_text(encoding="utf-8"))
        assert settings == {"model": "opus", "statusLine": {"type": "command", "command": "echo previous"}}, settings
    print("Windows installer: install, connect, shells, self-test, uninstall and restore passed")


if __name__ == "__main__":
    main(Path(sys.argv[1]).resolve())
