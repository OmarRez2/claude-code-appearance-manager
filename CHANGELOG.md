# Changelog

## 1.1.0

- ARM64 packages on all platforms are experimental pending independent hardware validation. Windows installers are unsigned. macOS apps use ad-hoc signatures without notarization.
- Added installers that bundle Node.js 24 LTS: a per-user Windows installer (x64; ARM64 experimental), macOS DMGs for Apple silicon and Intel, and Linux `.deb` packages and AppImages for x64 and arm64. Portable archives remain available.
- Fixed the Windows status line under PowerShell: commands now use a form that Git Bash, PowerShell 5.1, PowerShell 7 and cmd.exe all run, including paths with spaces, apostrophes and non-Latin characters.
- The status line now runs from a persistent per-user runtime, so updating, moving or uninstalling the application no longer breaks it.
- Added a Connection page with status, connect, repair, disconnect, configuration-folder selection and optional permission hooks (off by default). Replacing another status line requires confirmation, and external edits are never overwritten.
- Added `node setup.js status [--json]`, `disconnect`, `repair`, `cleanup` and `--replace`; `install.sh` now forwards all arguments.
- Added a first-run guide, an overview page, grouped navigation, preview width presets with overflow warnings, an applied/preview indicator and a warning before exporting personal paths.
- Added Backups & recovery (restore points, manual backups, engine rollback, restore originals) and sanitized Copy diagnostics.
- Added optional update checks (off by default) with checksum-verified downloads that install only after confirmation.
- Release builds are produced and tested by GitHub Actions as a draft release with SHA256SUMS and an SPDX SBOM.

## 1.0.1

- Added a Windows executable with its own application identity, embedded icon, native window and matching Desktop and Start Menu links.
- Replaced the Edge app window with the system WebView2 Runtime. The local access link travels through a pipe and stays out of shortcut arguments.
- Preserved existing settings on upgrade from 1.0.0 and added retries for temporary Windows file locks.
- Added shortcut verification and automated package publication on stable version tags. macOS and Linux keep their browser launchers.

## 1.0.0

- Bundled the renderer, optional permission hook, local editor and seven presets.
- Added platform-aware launchers, font discovery and Windows Terminal detection.
- Isolated managed data, protected local API access, limited preview capture and added recoverable configuration changes.
- Fixed downward row reordering, invalid component handling, system time zone defaults and responsive toolbar layout.
- Added package checksums, lifecycle tests and a three-OS Chromium workflow.
