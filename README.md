# Claude Code Appearance Manager

[![Release checks](https://github.com/OmarRez2/claude-code-appearance-manager/actions/workflows/test.yml/badge.svg)](https://github.com/OmarRez2/claude-code-appearance-manager/actions/workflows/test.yml)

Design a Claude Code status line in a local editor. Drag components into rows, tune context and usage meters, compare seven presets and see how the layout wraps before applying it. The editor and command line share one renderer.

![Status line editor showing draggable rows and a sample terminal](docs/editor.png)

## Start here

Download the [latest release](https://github.com/OmarRez2/claude-code-appearance-manager/releases/latest), verify its checksum, and extract it. Install [Node.js](https://nodejs.org/) 22 or newer. Node 24 is the tested target. Run these commands from the extracted directory.

```sh
node setup.js install
node setup.js start
```

Installation leaves Claude settings alone. To enable the status line, close the manager through **Help & support**, run `node setup.js connect` and restart Claude Code. **Connect replaces the current user status-line command** after backing it up. Apply writes the appearance and custom theme. **Activate theme** selects the applied theme. See [installation and recovery](docs/INSTALL.md) for native launchers, the optional permission hook, and rollback.

### Windows taskbar

The Windows ZIP includes a small native launcher with an embedded icon. It hosts the editor in the [WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/). The Desktop and Start Menu shortcuts and the running process share one [Windows application identity](https://learn.microsoft.com/en-us/windows/win32/shell/appids). Launch **Claude Code Appearance Manager** from Start and pin its own icon. A previous Edge pin still launches Edge. You can leave your normal browser pin in place.

Upgrading from 1.0.0? Close the old manager, extract the new ZIP and run `node setup.js update`. Your connection, palettes, layouts and saved themes remain in place. No need to reconnect.

## What changes on each platform

| Capability | Windows 10 and 11 targets | macOS target | Linux target |
| --- | --- | --- | --- |
| Status line, themes, presets, import and export | Local editor | Local editor | Local editor |
| Font discovery | PowerShell | AppKit via osascript | fontconfig |
| Window host | Native WinForms executable with WebView2 | open | xdg-open |
| Terminal font, ANSI colours and profile | Windows Terminal fragment if detected with Claude | Preview and export | Preview and export |

Enter a font manually when discovery is unavailable. The conversation is illustrative. Glyph width, font metrics, colour support and available session fields vary by terminal and Claude Code version. The editor runs without Claude Code. Integration needs a version supporting [custom themes](https://code.claude.com/docs/en/terminal-config) and [status lines](https://code.claude.com/docs/en/statusline).

![Seven built-in theme presets](docs/presets.png)

## Editing and sharing

- **Load** previews a preset. **Save as** creates a local copy. **Apply** writes the current design. **Undo apply** restores the last file snapshot.
- Ctrl or Command with Z, Y, S and Enter controls undo, redo, save and apply. Use the arrow controls to move rows without dragging.
- Exported JSON can include your profile name and starting directory. Check it before sharing.
- For a text preview, run `node server.js --print-preview 120 --sample busy`. To apply a built-in preset from this folder, run `node server.js --apply-preset compact`. Keep that folder in place if its icon is referenced by the terminal profile.

## Development and verification

The server uses Node built-ins. The Windows host uses .NET Framework, WinForms and the Microsoft WebView2 SDK. Source builds on Windows require PowerShell 7 and the .NET Framework compiler. Run `pwsh -File windows/build.ps1` to build the host. The script checks the SDK archive against a fixed SHA-256 digest. The Windows release ZIP includes the host and SDK notices. `server.js` handles the loopback API and adapters, `storage.js` owns file writes, `statusline.js` renders stdin and preview data, and `public/` contains the plain JavaScript editor. Regenerate icons with `node make-icon.js`.

```sh
node --test tests/core.test.js
python -m pip install playwright==1.64.0
python -m playwright install chromium
python package.py --test
```

Use Python 3.13 for the release tests. The matrix tests extracted archives on hosted Windows, macOS and Linux runners with temporary settings and synthetic sessions. Check the [workflow runs](https://github.com/OmarRez2/claude-code-appearance-manager/actions) for actual results. Hosted Windows runners do not certify Windows 10 or 11 desktops. Interactive Claude sessions, native terminal launch and actual taskbar pinning require separate desktop checks. The Windows host accepts `--self-test` to check its process identity and load the editor and preview without applying changes.

[Security review](security_best_practices_report.md) · [Troubleshooting](docs/TROUBLESHOOTING.md) · [Changes](CHANGELOG.md) · [MIT license](LICENSE)

Independent community software. No affiliation with Anthropic.

## Publishing

Update the version in `package.json` and the Windows assembly, update the changelog, and push the reviewed commit to main. Push a matching stable `vMAJOR.MINOR.PATCH` tag. GitHub Actions runs the platform checks, compares both Unix archives, validates the common files against the Windows ZIP and publishes the tested packages and SHA256SUMS. Only the tag publication job has write permission. Release files are unsigned.
