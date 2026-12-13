# Claude Code Appearance Manager — project instructions

Local editor for the Claude Code status line, Claude Code theme and Windows Terminal profile. Plain Node.js
(standard library only), plain browser JavaScript, a small native window host per OS. No npm dependencies.

## Layout

| Path | Role |
| --- | --- |
| `server.js` | Loopback HTTP server (token, Host/Origin/Sec-Fetch checks, CSP) and every UI endpoint |
| `statusline.js` | Renderer Claude Code runs; also used for previews |
| `storage.js` | Only module that writes user files: symlink guard, atomic writes, transactions, `restore.json` ledger |
| `connection.js` | Status-line command building/parsing and read-only `status()` diagnostics |
| `setup.js` | CLI and library: engine install/update/rollback, connect/disconnect/repair, restore |
| `engine.js` | File inventory and hash manifest of the managed engine in `<config>/appearance-manager-data/app` |
| `runtime.js` | Bundled Node.js: copy to the per-user runtime folder, verify, swap, collect |
| `platform.js` | Per-user app home, preferences, distribution identity, restart code 75 |
| `update.js` | Opt-in GitHub Releases check, verified download, hand-off to the OS |
| `public/` | Editor UI (`app.js` editor, `manage.js` overview/connection/backups/settings/guide) |
| `windows/`, `installer/` | Native hosts and installer definitions; `tools/build.py` builds packages |

Read `docs/ARCHITECTURE.md` before changing connection, runtime or storage behaviour.

## Commands

```sh
node --test tests/core.test.js tests/connection.test.js      # unit and integration
python tests/browser.py                                      # Playwright editor flow (needs playwright + chromium)
python package.py --test                                     # portable archives, extracted and tested
python tools/build.py windows-installer --target win32-x64 --test-identity --iscc <ISCC.exe>
python tests/installer_windows.py dist/<...>-setup-test.exe  # isolated install/uninstall test
```

## Rules

- Never touch a real Claude configuration or the installed application. Every test sets `CLAUDE_CONFIG_DIR`,
  `CAM_APP_HOME` and (Windows) `LOCALAPPDATA` to temporary folders. Installer tests use `--test-identity`.
- Claude settings change only after explicit confirmation (`confirm: true` in the API, `--replace` / `--yes`
  on the CLI) and always through `storage.settingsChange` / `restoreFields`, which back up and record originals.
- Status-line commands on Windows use the `C:"/path/node.exe" C:"/path/statusline.js"` form, which Git Bash,
  PowerShell 5.1/7 and cmd.exe parse identically. Never use 8.3 short paths. Refuse `$`, backtick, `%`, `"`,
  curly quotes, control characters and UNC paths (`connection.buildCommand`).
- The persistent runtime lives in the per-user app home, never inside an install folder, DMG or AppImage mount.
  Never delete a runtime referenced by a known Claude configuration (`setup.collectRuntimes`).
- No telemetry, no background network traffic by default, server bound to 127.0.0.1 only.
- New engine files must be added to `engine.baseFiles`; new static files to `STATIC` in `server.js`.
- No Codex/Gemini/other agent integrations, no framework migrations, no paid services or signing.
- Keep Windows launcher code C# 5 compatible (built with the .NET Framework `csc.exe`).
