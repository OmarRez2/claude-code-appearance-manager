# Installation and recovery

[Download v1.1.0 for your platform](https://github.com/OmarRez2/claude-code-appearance-manager/releases/tag/v1.1.0) · [Checksums](https://github.com/OmarRez2/claude-code-appearance-manager/releases/download/v1.1.0/SHA256SUMS) · [SBOM](https://github.com/OmarRez2/claude-code-appearance-manager/releases/download/v1.1.0/claude-code-appearance-manager-1.1.0.spdx.json)

ARM64 packages for Windows, Apple silicon and Linux are experimental pending independent real-hardware checks.

Installing or opening the manager never changes Claude Code settings. The status line is enabled only when you
choose **Connect** and confirm the change, and every change is backed up first.

Windows installers are unsigned. macOS apps use ad-hoc signatures without notarization. Each release lists SHA-256 checksums in `SHA256SUMS`: compare with
`Get-FileHash <file> -Algorithm SHA256` (PowerShell), `shasum -a 256 <file>` (macOS) or `sha256sum <file>`
(Linux). A checksum detects a damaged or swapped download; it does not prove who published the file.

## Windows 10 and 11

Download `…-windows-x64-setup.exe` (or `…-windows-arm64-setup.exe`, experimental) and run it. It installs for
your user only, needs no administrator rights and includes its own Node.js.

- SmartScreen may say *Windows protected your PC* because the installer is unsigned. Choose **More info → Run
  anyway** only if the checksum matches.
- The window uses the Microsoft Edge WebView2 Runtime, included in Windows 11. If it is missing, the installer
  offers to open Microsoft's download page; nothing is downloaded automatically.
- ARM64: the bundled Node.js is native ARM64; the window host runs under x86 emulation. Treat it as experimental.
- Uninstalling asks whether to restore the status line you had before connecting. If you keep it, it continues
  to work: it runs from per-user copies, not from the installation folder.

## macOS 13.5 or later (Apple silicon and Intel)

Open `…-macos-arm64.dmg` (Apple silicon) or `…-macos-x64.dmg` (Intel) and drag the app to Applications.

The app is not notarized by Apple. On first launch macOS refuses to open it. Open **System Settings → Privacy &
Security**, find the message about Claude Code Appearance Manager and choose **Open Anyway**, then confirm. The
app never removes quarantine flags or changes Gatekeeper settings. If you prefer not to approve an un-notarized
app, use the portable archive with your own Node.js.

## Linux (x64 and arm64)

- Debian / Ubuntu: `sudo apt install ./claude-code-appearance-manager-<version>-linux-amd64.deb` (or `arm64`).
  Requires glibc 2.28+. The package only installs files under `/opt`, `/usr/bin` and `/usr/share`; removing it
  never touches your home folder.
- AppImage: `chmod +x claude-code-appearance-manager-<version>-linux-x86_64.AppImage` and run it. It does not need
  libfuse2, but the kernel must allow FUSE mounts; otherwise run it with `--appimage-extract-and-run`.

The editor opens in your default browser.

## Portable archive (any platform, needs Node.js 22+)

Extract the Windows ZIP or macOS/Linux tar.gz to a new folder and open a terminal there.

| Action | Windows PowerShell | macOS or Linux |
| --- | --- | --- |
| Install | `.\install.cmd` | `sh install.sh` |
| Launch | `.\start.cmd` | `sh start.sh` |
| Update from new release | `.\install.cmd update` | `sh install.sh update` |
| Status | `node setup.js status` | `node setup.js status` |
| Connect | `node setup.js connect` | `node setup.js connect` |
| Disconnect | `node setup.js disconnect` | `node setup.js disconnect` |
| Repair | `node setup.js repair` | `node setup.js repair` |
| Swap with previous build | `node setup.js rollback` | `node setup.js rollback` |
| Restore everything | `node setup.js restore` | `node setup.js restore` |
| Restore and remove engine | `node setup.js uninstall` | `node setup.js uninstall` |

`connect` refuses to replace another program's status line unless you add `--replace`. `--permissions` also adds
the optional permission-mode hooks. `repair` shows its plan; `repair --yes` applies it.

## Connect, disconnect and repair

Use **Connection** in the app. Connect shows the settings file, your current status line, the new command and the
Node.js runtime before anything is written. If you run Claude Code with `CLAUDE_CONFIG_DIR`, choose the same
folder under **Connection → Configuration folder**. Disconnect restores the previous status line and hooks; if
they were changed by something else since, it stops and offers to leave them as they are.

## Upgrading from 1.0.x

Install 1.1 (installer or portable `update`). Nothing changes in your Claude settings until you act. Open
**Connection**: a 1.0.x connection is shown as connected with suggestions, because it uses a system Node.js and,
on Windows, a command form PowerShell cannot run. Choose **Repair** to switch to the bundled runtime and the
cross-shell form. Your appearance, saved themes and history are kept.

The Windows installer and a 1.0.1 portable installation use the same Start menu name; the installer's shortcut
replaces the old one. The 1.0.x engine folder stays in place and is refreshed when you connect or repair.

## Files and restoration

- `<config>/appearance-manager-data/app` holds the engine Claude Code runs; `previous` keeps one earlier build.
- `config.json` and `themes/appearance-manager.json` hold the applied layout and theme. Windows can also write a
  Windows Terminal fragment under local app data.
- `history` keeps up to 40 restore points (**Backups & recovery**). `backups` holds settings backups taken before
  every change, plus manual backups.
- The per-user app home (see [ARCHITECTURE.md](ARCHITECTURE.md)) holds preferences and the status-line runtime.
- To remove everything: Disconnect or **Restore original settings**, uninstall, then delete
  `appearance-manager-data` and the app home if you no longer want themes and backups. Never delete the parent
  Claude configuration folder.
