# Troubleshooting

**Windows shows Edge on the taskbar.** Check that the shortcut target ends in `native\Claude Code Appearance Manager.exe` and has no arguments. Use the new Start Menu entry. An old Edge pin cannot be converted automatically. The Windows host embeds WebView2, so WebView2 helper processes in Task Manager are expected.

**The Windows host fails to open.** Verify the WebView2 Runtime and Node.js are installed. Run `node setup.js start` to refresh the Node path after moving Node. If a shortcut has another target, preserve it under a different name before creating the manager shortcut. The Windows ZIP includes its native dependencies. Source checkouts require a local build.

**No browser or a refreshed page asks to reopen.** Run `node setup.js start --no-open` and open the entire printed address in a local browser. Keep the link private. The editor clears the fragment after launch. A stale tab can lose access after the idle timeout.

**Missing Claude or fonts.** Check `claude --version`, `node --version` and your PATH. Restart after changing PATH. Linux font discovery uses `fc-list`. Type a family name when enumeration fails. Fonts are cached for a day. Use ASCII glyphs or 256 colours for older terminals.

**No live metrics.** Connect and restart Claude Code, then run a prompt. Some fields arrive only after a turn or on certain plans. Session token estimates use assistant usage records, including cache reads and creation. Duplicate IDs are tracked over the latest 64 messages. Oversized records may suppress totals. Percentages come from Claude and the effective context limit may be estimated. Sample data does not measure your account.

**Settings refused.** Strict JSON objects are required. Preserve the original before correcting malformed JSON. Linked managed files are rejected. If restore detects external changes, compare `restore.json` and `backups` locally against current values. Preserve newer work and reconcile conflicting managed fields before retrying. Avoid concurrent writers. If a crash leaves `writing.lock`, verify the recorded process has exited and inspect backups before removing just that lock.

**Modified installation.** The updater refuses to remove unexpected files. Preserve the directory and compare it with the matching trusted release. Restore the original app files before retrying. A failed staging directory may remain after an interrupted install.

**Security reports.** Contact the repository owner privately. Include the version, OS and minimal synthetic reproduction. Omit launch URLs, exported personal themes, settings, session input, transcripts and backups.
