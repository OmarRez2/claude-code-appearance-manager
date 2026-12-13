# Architecture

## Three layers

```
 Distribution (replaceable)           Managed engine (per Claude config)          Persistent runtime (per user)
 ───────────────────────────          ───────────────────────────────────         ─────────────────────────────
 Windows: %LOCALAPPDATA%\Programs\…   <config>/appearance-manager-data/app/        <app home>/runtime/node24-<os>-<arch>/
 macOS:   /Applications/….app         <config>/appearance-manager-data/previous/     node(.exe), LICENSE, RUNTIME.json
 Linux:   /opt/… (.deb) or AppImage     statusline.js  ← Claude Code runs this
 Portable: any extracted folder         permission.js, setup.js, …
   window host + server.js + UI       restore.json, backups/, history/, themes
   runtime/  (bundled Node.js)
```

Claude Code's `statusLine.command` points at **persistent** copies only: the runtime in the per-user app home
and the renderer in the managed engine. The distribution can therefore be updated, moved, unmounted (DMG,
AppImage) or uninstalled without breaking the status line. Uninstalling never edits Claude settings unless the
user chooses *Disconnect* in the uninstaller prompt (Windows) or in the app.

| App home | Location (override: `CAM_APP_HOME`) |
| --- | --- |
| Windows | `%LOCALAPPDATA%\ClaudeCodeAppearanceManager` |
| macOS | `~/Library/Application Support/ClaudeCodeAppearanceManager` |
| Linux | `$XDG_DATA_HOME/claude-code-appearance-manager` or `~/.local/share/claude-code-appearance-manager` |

It holds `prefs.json` (onboarded, updateCheck, claudeConfigDir, known config folders, last update check),
`runtime/`, `updates/` and (Windows installer) the WebView2 profile.

## Identity

`distribution.json` beside `server.js` identifies an installed copy: `kind` is `windows-installer`,
`macos-app`, `deb` or `appimage`, plus version, arch and an `experimental` flag (Windows ARM64). Portable
archives and the managed engine have none. Installed copies carry `runtime/RUNTIME.json` describing the pinned
Node.js binary (`node`, `platform`, `arch`, `binary`, `sha256`).

## Configuration folder

`CLAUDE_CONFIG_DIR` (absolute) wins; otherwise the folder chosen in the app (`prefs.claudeConfigDir`);
otherwise `~/.claude`. `platform.applyConfigDir()` runs before `storage.js` resolves any path. Changing the
folder in an installed app makes the server exit with code **75**; every window host restarts it.

## Connecting

1. `setup.planConnect()` reads settings (refusing invalid JSON), builds the command and reports what would
   change. Nothing is written.
2. After confirmation, `setup.connect()` installs or refreshes the engine (staged copy, hash manifest, syntax
   check, previous build kept), deploys the runtime (`runtime.deploy`), then writes `statusLine` (and hooks only
   with `--permissions`) through `storage.settingsChange`, which backs up `settings.json` and records the
   original and the written value of every field in `restore.json`.
3. Replacing another program's status line requires explicit consent (`--replace` / UI confirmation).

`connection.status()` classifies the configured command (managed, third-party, invalid), checks runtime and
renderer presence and integrity, PowerShell compatibility of the command form, external edits (current value
differs from the recorded value) and outdated engines, and reports a health value: `connected`,
`needs-attention`, `not-connected`, `third-party`, `conflict`, `broken` or `settings-invalid`. It never writes
and, sanitized, replaces the home folder with `~` and masks token-like strings.

Disconnect restores only `statusLine` and `hooks` to their recorded originals. If either was edited elsewhere it
stops (conflict); *Stop managing* (`--forget`) drops tracking and leaves the values as they are. Saved themes,
appearance, backups and preferences are never removed.

## Windows command form

Claude Code runs status-line commands through Git Bash when present, otherwise PowerShell. The 1.0.x form
`"C:/…/node.exe" "C:/…/statusline.js"` is a parse error in PowerShell. 1.1 writes
`C:"/…/node.exe" C:"/…/statusline.js"`: one word per path in Git Bash, PowerShell 5.1, PowerShell 7 and cmd.exe,
with spaces, apostrophes and non-Latin text intact. Characters those shells interpret inside double quotes
(`$`, backtick, `%`, `"`, curly quotes, control characters) and UNC paths are refused with a clear message.
POSIX systems use single-quoted words.

## Runtime replacement

Deploy copies to `<runtime>/.stage-<uuid>`, verifies SHA-256, probes `node -p process.version`, renames the
current folder to `.old-<uuid>` (allowed on Windows even while a status line runs from it), renames the stage
into place and deletes the old folder best-effort. `collectRuntimes()` later removes stages, `.old-*` folders and
versioned folders not referenced by any known Claude configuration. If any known settings file cannot be read,
nothing is removed.

## Window hosts

| Platform | Host | Notes |
| --- | --- | --- |
| Windows | `native/…exe` (.NET Framework 4.6.2 WinForms + WebView2, x86) | AUMID `OmarRez2.ClaudeCode.AppearanceManager`, single instance, mutex for the installer, restarts on 75 |
| macOS | Swift `WKWebView` app | non-persistent web data, navigation locked to the local origin, restarts on 75 |
| Linux | default browser via `xdg-open` | launcher loop restarts on 75 |

Each host reads the one-time local URL from the server's stdout (`--native`) and validates it against
`^http://127\.0\.0\.1:\d{1,5}/#[0-9a-f]{48}$`. The server exits when the host closes its stdin.

## Updates

Off by default. A manual or opt-in daily check reads the latest GitHub release, selects the asset matching the
installation kind and architecture, and downloads only after the user asks. The file must match the release's
`SHA256SUMS`; only GitHub hosts are accepted. Installation is always a separate, confirmed step that hands the
file to the operating system. A checksum from the same release detects corrupted or swapped downloads in transit;
it does not authenticate the publisher, because release files are not code-signed.

## Security model

Server on 127.0.0.1 only; 48-hex token per launch; Host, Origin and `Sec-Fetch-Site` checks; strict CSP; the
UI can open only allowlisted links and folders. All settings writes go through `storage.js`, which refuses
symlinked targets, writes atomically and serializes writers with `writing.lock`. Diagnostics omit settings
contents, commands of other programs (summarized and masked), tokens, transcripts and the home folder name.
