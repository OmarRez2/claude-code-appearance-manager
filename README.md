# Claude Code Appearance Manager

[![Release checks](https://github.com/OmarRez2/claude-code-appearance-manager/actions/workflows/test.yml/badge.svg)](https://github.com/OmarRez2/claude-code-appearance-manager/actions/workflows/test.yml)

Design a Claude Code status line in a local browser. Drag components into rows, tune context and usage meters, compare seven presets and see how the layout wraps before applying it. The editor and command line share one renderer.

![Status line editor showing draggable rows and a sample terminal](docs/editor.png)

## Start here

Download the [latest release](https://github.com/OmarRez2/claude-code-appearance-manager/releases/latest), verify its checksum, and extract it. Install [Node.js](https://nodejs.org/) 22 or newer. Node 24 is the tested target. Run these commands from the extracted directory.

```sh
node setup.js install
node setup.js start
```

Installation leaves Claude settings alone. To enable the status line, close the manager through **Help & support**, run `node setup.js connect` and restart Claude Code. **Connect replaces the current user status-line command** after backing it up. Apply writes the appearance and custom theme. **Activate theme** selects the applied theme. See [installation and recovery](docs/INSTALL.md) for native launchers, the optional permission hook, and rollback.

## What changes on each platform

| Capability | Windows 10 and 11 targets | macOS target | Linux target |
| --- | --- | --- | --- |
| Status line, themes, presets, import and export | Local editor | Local editor | Local editor |
| Font discovery | PowerShell | AppKit via osascript | fontconfig |
| Browser launch | Edge app window or default browser | open | xdg-open |
| Terminal font, ANSI colours and profile | Windows Terminal fragment if detected with Claude | Preview and export | Preview and export |

Enter a font manually when discovery is unavailable. The conversation is illustrative. Glyph width, font metrics, colour support and available session fields vary by terminal and Claude Code version. The editor runs without Claude Code. Integration needs a version supporting [custom themes](https://code.claude.com/docs/en/terminal-config) and [status lines](https://code.claude.com/docs/en/statusline).

![Seven built-in theme presets](docs/presets.png)

## Editing and sharing

- **Load** previews a preset. **Save as** creates a local copy. **Apply** writes the current design. **Undo apply** restores the last file snapshot.
- Ctrl or Command with Z, Y, S and Enter controls undo, redo, save and apply. Use the arrow controls to move rows without dragging.
- Exported JSON can include your profile name and starting directory. Check it before sharing.
- For a text preview, run `node server.js --print-preview 120 --sample busy`. To apply a built-in preset from this folder, run `node server.js --apply-preset compact`. Keep that folder in place if its icon is referenced by the terminal profile.

## Development and verification

The runtime uses Node built-ins. `server.js` handles the loopback API and adapters, `storage.js` owns file writes, `statusline.js` renders stdin and preview data, and `public/` contains the plain JavaScript editor. Regenerate icons with `node make-icon.js`.

```sh
node --test tests/core.test.js
python -m pip install playwright==1.64.0
python -m playwright install chromium
python package.py --test
```

Use Python 3.13 for the release tests. The matrix tests extracted archives on hosted Windows, macOS and Linux runners with temporary settings and synthetic sessions. Check the [workflow runs](https://github.com/OmarRez2/claude-code-appearance-manager/actions) for actual results. Hosted Windows runners do not certify Windows 10 or 11 desktops. Interactive Claude sessions, native terminal launch and browser handoff require separate verification.

[Security review](security_best_practices_report.md) · [Troubleshooting](docs/TROUBLESHOOTING.md) · [Changes](CHANGELOG.md) · [MIT license](LICENSE)

Independent community software. No affiliation with Anthropic.
