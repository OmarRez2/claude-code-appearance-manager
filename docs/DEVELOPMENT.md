# Development

Requirements: Node.js 22+ (24 is the target), Python 3.13+ for packaging and browser tests. No npm install.

```sh
node server.js                       # run the editor from the checkout (browser window)
node setup.js status                 # read-only connection diagnostics (add --json, --deep, --claude-version)
```

Running from a checkout uses your real Claude configuration unless you set `CLAUDE_CONFIG_DIR` and
`CAM_APP_HOME`. For experiments, always point both at a scratch folder:

```sh
CLAUDE_CONFIG_DIR="$PWD/.scratch/claude" CAM_APP_HOME="$PWD/.scratch/home" node server.js
```

## Tests

| Command | Covers |
| --- | --- |
| `node --test tests/core.test.js tests/connection.test.js` | renderer, storage, engine lifecycle, connect/disconnect/repair, runtime deploy and collection, migration from 1.0.x, Windows command form in every available shell, update checks against a local mock |
| `python tests/browser.py` | the editor in Chromium: first-run guide, editing, apply/undo, connect/disconnect, backups, settings, diagnostics |
| `python package.py --test` | builds portable archives and runs both suites from the extracted copy |
| `python tests/installer_windows.py <setup-test.exe>` | per-user install, shortcut AUMID, connect, shells, native self-test, uninstall, restore |

Shells that are not installed are reported as `SKIPPED` in the test output, never as passed.

## Building packages

| Target | Command | Where it can run |
| --- | --- | --- |
| Windows launcher | `pwsh -File windows/build.ps1` | Windows (.NET Framework `csc.exe`) |
| Windows installer | `python tools/build.py windows-installer --target win32-x64 --iscc <ISCC.exe>` | Windows with Inno Setup 6.4+ |
| Debian package | `python tools/build.py deb --target linux-x64` | any OS (pure Python) |
| AppImage | `installer/linux/build-appimage.sh x64` | Linux |
| macOS app + DMG | `installer/macos/build.sh arm64` | macOS with Xcode command line tools |

`tools/build.py runtime` downloads the pinned Node.js archive from nodejs.org, checks it against
`tools/runtime.json` and, when gpg is present, verifies the signed `SHASUMS256.txt` with the committed release
key. Downloads are cached in `dist/.cache`.
