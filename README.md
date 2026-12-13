# Claude Code Appearance Manager

[![Release checks](https://github.com/OmarRez2/claude-code-appearance-manager/actions/workflows/test.yml/badge.svg)](https://github.com/OmarRez2/claude-code-appearance-manager/actions/workflows/test.yml)

Design a Claude Code status line in a local editor. Drag components into rows, tune context and usage meters, compare seven presets and see how the layout wraps before applying it. The editor and command line share one renderer.

![Status line editor showing draggable rows and a sample terminal](docs/editor.png)

## Start here

Download from the [latest release](https://github.com/OmarRez2/claude-code-appearance-manager/releases/latest) and verify the file against [SHA256SUMS](https://github.com/OmarRez2/claude-code-appearance-manager/releases/download/v1.1.0/SHA256SUMS). See the [SPDX SBOM](https://github.com/OmarRez2/claude-code-appearance-manager/releases/download/v1.1.0/claude-code-appearance-manager-1.1.0.spdx.json) for bundled components.

| Platform | Download | Notes |
| --- | --- | --- |
| Windows 10/11 x64 | [x64 installer](https://github.com/OmarRez2/claude-code-appearance-manager/releases/download/v1.1.0/claude-code-appearance-manager-1.1.0-windows-x64-setup.exe) | Per-user, no admin rights. Unsigned: SmartScreen may warn. |
| Windows on ARM | [ARM64 installer](https://github.com/OmarRez2/claude-code-appearance-manager/releases/download/v1.1.0/claude-code-appearance-manager-1.1.0-windows-arm64-setup.exe) | Experimental. |
| macOS 13.5+ | [Apple silicon](https://github.com/OmarRez2/claude-code-appearance-manager/releases/download/v1.1.0/claude-code-appearance-manager-1.1.0-macos-arm64.dmg) / [Intel](https://github.com/OmarRez2/claude-code-appearance-manager/releases/download/v1.1.0/claude-code-appearance-manager-1.1.0-macos-x64.dmg) | Not notarized: approve once in Privacy & Security. |
| Debian/Ubuntu | [amd64](https://github.com/OmarRez2/claude-code-appearance-manager/releases/download/v1.1.0/claude-code-appearance-manager-1.1.0-linux-amd64.deb) / [arm64](https://github.com/OmarRez2/claude-code-appearance-manager/releases/download/v1.1.0/claude-code-appearance-manager-1.1.0-linux-arm64.deb) | `sudo apt install ./<file>` |
| Other Linux | [x86_64](https://github.com/OmarRez2/claude-code-appearance-manager/releases/download/v1.1.0/claude-code-appearance-manager-1.1.0-linux-x86_64.AppImage) / [aarch64](https://github.com/OmarRez2/claude-code-appearance-manager/releases/download/v1.1.0/claude-code-appearance-manager-1.1.0-linux-aarch64.AppImage) | `chmod +x`, then run. |
| Any, with Node.js 22+ | [Windows ZIP](https://github.com/OmarRez2/claude-code-appearance-manager/releases/download/v1.1.0/claude-code-appearance-manager-1.1.0-windows.zip) / [macOS and Linux](https://github.com/OmarRez2/claude-code-appearance-manager/releases/download/v1.1.0/claude-code-appearance-manager-1.1.0-macos-linux.tar.gz) | `node setup.js install`, then `node setup.js start`. |

**ARM64 packages for Windows, Apple silicon and Linux are experimental** pending independent real-hardware validation.

Installers include Node.js. Opening the app leaves Claude Code settings alone. For a 1.0.x upgrade, choose **Connection → Repair** to migrate the status line. Connect shows the exact change, backs up `settings.json` and can be undone with **Disconnect**. The status line keeps working if you update or uninstall the app. See [installation and recovery](docs/INSTALL.md), including upgrading from 1.0.x.

![Connection page showing status, details and the optional permission hooks](docs/connection.png)

## What changes on each platform

| Capability | Windows 10 and 11 targets | macOS target | Linux target |
| --- | --- | --- | --- |
| Status line, themes, presets, import and export | Local editor | Local editor | Local editor |
| Font discovery | PowerShell | AppKit via osascript | fontconfig |
| Window host | Native WinForms executable with WebView2 | Native WKWebView app (DMG) or browser (portable) | Default browser |
| Terminal font, ANSI colours and profile | Windows Terminal fragment if detected with Claude | Preview and export | Preview and export |

Enter a font manually when discovery is unavailable. The conversation is illustrative. Glyph width, font metrics, colour support and available session fields vary by terminal and Claude Code version. The editor runs without Claude Code. Integration needs a version supporting [custom themes](https://code.claude.com/docs/en/terminal-config) and [status lines](https://code.claude.com/docs/en/statusline).

![Seven built-in theme presets](docs/presets.png)

## Editing and sharing

- **Load** previews a preset. **Save as** creates a local copy. **Apply** writes the current design. **Undo apply** restores the last file snapshot.
- Ctrl or Command with Z, Y, S and Enter controls undo, redo, save and apply. Use the arrow controls to move rows without dragging.
- Exported JSON can include your profile name and starting directory. Check it before sharing.
- For a text preview, run `node server.js --print-preview 120 --sample busy`. To apply a built-in preset from this folder, run `node server.js --apply-preset compact`. Keep that folder in place if its icon is referenced by the terminal profile.

## Development and verification

Node built-ins only; no npm install. See [development](docs/DEVELOPMENT.md), [architecture](docs/ARCHITECTURE.md), [decisions](docs/DECISIONS.md) and [releasing](docs/RELEASING.md).

```sh
node --test tests/core.test.js tests/connection.test.js
python -m pip install playwright==1.64.0 && python -m playwright install chromium
python tests/browser.py
python package.py --test
```

GitHub Actions builds every package and tests it in temporary configurations: Windows installers are installed and uninstalled under a separate test identity, `.deb` packages are installed in clean Debian and Ubuntu containers, AppImages run in Fedora and Ubuntu containers, and DMGs are mounted and self-tested on Apple silicon and Intel runners. Check the [workflow runs](https://github.com/OmarRez2/claude-code-appearance-manager/actions) for actual results. Real desktops, SmartScreen, Gatekeeper and live Claude Code sessions need the [manual checks](docs/DESKTOP-TESTING.md).

[Security review](security_best_practices_report.md) · [Troubleshooting](docs/TROUBLESHOOTING.md) · [Changes](CHANGELOG.md) · [MIT license](LICENSE)

Independent community software. No affiliation with Anthropic.

## Publishing

See [RELEASING.md](docs/RELEASING.md). A matching `vMAJOR.MINOR.PATCH` tag builds and tests all packages and creates a draft release with `SHA256SUMS` and an SBOM for manual review. Release files are unsigned.
