# Changelog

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
