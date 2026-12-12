# Installation and recovery

Use an ordinary user account and a trusted, private home directory. Install Node.js 22+ on PATH and a recent browser. The editor needs no npm install. Claude Code and Git are optional for preview. Git status needs Git on PATH and should only be enabled for trusted workspaces.

## Verify and install

Download the Windows ZIP or macOS/Linux tar.gz and SHA256SUMS from the same release. Compare `Get-FileHash .\*windows.zip -Algorithm SHA256` in PowerShell, `shasum -a 256 *tar.gz` on macOS or `sha256sum *tar.gz` on Linux with the matching line. A checksum detects damaged downloads. It is not a publisher signature.

Extract to a new folder, then open a terminal there. Keep the extracted folder for maintenance.

| Action | Windows PowerShell | macOS or Linux |
| --- | --- | --- |
| Install | `.\install.cmd` | `sh install.sh` |
| Launch | `.\start.cmd` | `sh start.sh` |
| Update from new release | `.\install.cmd update` | `sh install.sh update` |
| Swap with previous build | `node setup.js rollback` | `node setup.js rollback` |
| Restore configuration | `node setup.js restore` | `node setup.js restore` |
| Restore and remove managed binaries | `node setup.js uninstall` | `node setup.js uninstall` |

Close the manager via **Help & support → Close the manager** and stop active Claude sessions before maintenance. Ensure the same absolute `CLAUDE_CONFIG_DIR` is used by Claude and the manager. The default is `~/.claude`. Keep Node installed at the same path or reconnect after changing it.

## Windows shortcuts and pinning

The Windows download requires .NET Framework 4.6.2 or later and Microsoft Edge WebView2 Runtime. WebView2 uses an application-specific data folder. The launcher starts Node without a console and receives its access link through a private pipe. Your browser profile and default browser are unchanged.

1. Start the manager from the Desktop or Start Menu. Check the title and custom icon. Launching again brings the existing window forward.
2. Right-click the running **Claude Code Appearance Manager** button and choose **Pin to taskbar**. Close the window, then use the pin to reopen it. Windows controls which items are pinned.
3. Run `node setup.js verify-shortcuts` to verify the target executable, embedded icon location and AppUserModelID. Run `node setup.js shortcuts` with the manager closed to recreate the links. A custom configuration root skips the standard shortcuts to avoid changing the default installation.
4. Unpin the manager before removing it or rolling back to a pre-native version. Old Edge pins remain independent. The 1.0.0 launcher can still be started via its own extracted release after rollback.

## Connect

1. Run `node setup.js connect`. This backs up settings and sets `statusLine`. To also record permission mode, use `node setup.js connect --permissions`. It appends a local hook to SessionStart, UserPromptSubmit and Stop. The hook records the mode and timestamp. Mode can lag between events. Running connect later without the flag leaves existing hooks in place.
2. Launch and choose **Themes & presets**. Load a design, adjust it and apply. Restart Claude Code. Use **Claude Code theme → Activate theme** or select the custom theme in `/theme`. Project and managed settings can override preferences.
3. On Windows, review the starting directory before applying imported profiles. Restart Windows Terminal to reload fragments. On macOS and Linux use terminal preferences to copy simulated font and palette choices.

## Files and restoration

- `appearance-manager-data/app` holds installed code. An update stages files, checks syntax and hashes, then retains one previous build. Rollback swaps code only.
- `appearance-manager-data/config.json` and `themes/appearance-manager.json` hold the applied layout and theme. Windows can also write `Microsoft/Windows Terminal/Fragments/ClaudeAppearance/profile.json` under local app data.
- `appearance-manager-data/history` keeps up to 40 apply snapshots. Restore returns managed files and settings fields to their baseline and archives the history. It stops on conflicting external changes. Manual theme selection through Claude is an external edit.
- `appearance-manager-data/backups` holds private originals, including full settings backups. Saved themes, backups, cache, archived history and any browser profile remain after uninstall. After checking recovery, remove only the dedicated `appearance-manager-data` folder if you want to discard those records. Never remove the parent Claude directory.
- Existing standalone installations use separate files. Export themes in the old manager and import them into the new one. Connecting or activating changes shared Claude preferences. Restore before returning to an earlier manager.
