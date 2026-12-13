# Decisions

Short architecture decision records. Status: accepted unless noted.

## 1. Keep plain Node.js and browser JavaScript

No Electron, Tauri or front-end framework. The editor already works, has no dependencies to audit and loads
instantly; installers wrap it with a thin native host instead.

## 2. Bundle a pinned Node.js 24 LTS runtime in installed builds

Users should not need a system Node.js, and the status line must not break when one is upgraded or removed.
Node 24 is supported until April 2028. Archives are pinned by SHA-256 taken from a signature-verified
`SHASUMS256.txt`. Portable archives continue to use the system Node.js.

## 3. Persistent runtime outside every install location

Claude Code keeps running the status line between app updates and after uninstalling. Placing the runtime in the
install folder, a DMG or an AppImage mount would break it. The runtime lives in the per-user app home and is
replaced by stage-and-rename; referenced copies are never deleted.

## 4. Drive-letter-quoted Windows command form

`C:"/path"` is the only form found that Git Bash, PowerShell 5.1, PowerShell 7 and cmd.exe all parse as one
word, verified by execution. The call operator (`& "…"`) breaks Git Bash; plain quotes break PowerShell; 8.3 short
names are unreliable and can be disabled. Paths with shell-active characters are refused rather than escaped.

## 5. Inno Setup for Windows

Free for any use, per-user installs without elevation (`PrivilegesRequired=lowest`), AppUserModelID on
shortcuts, `AppMutex`, ARM64 support. The test identity (`/DTestIdentity`) gives automated tests a separate
uninstall entry and keeps shortcuts out of the real Start menu.

## 6. Debian package without maintainer scripts; AppImage with the static runtime

Package installation must never touch home folders or Claude settings, so the `.deb` has no maintainer
scripts. AppImages use the static type2 runtime (no libfuse2 dependency), with appimagetool and runtime pinned.

## 7. macOS: Swift WKWebView host, ad-hoc signing

A small native host gives a real app window without Electron. Without the paid Apple Developer Program the app
is ad-hoc signed and not notarized; Gatekeeper requires the user to approve it once. This is documented, never
bypassed.

## 8. Updates are opt-in and never silent

Off by default; downloads are verified against `SHA256SUMS` and only GitHub hosts are allowed; launching an
installer requires confirmation. Checksums are not presented as publisher authentication.

## 9. No settings changes without confirmation

Installing or launching never changes Claude settings. Connect, repair, disconnect and restore show what changes,
back up first, and stop on external edits rather than overwriting them.
