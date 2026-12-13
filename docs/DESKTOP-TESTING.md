# Manual desktop checks

Automated tests cannot cover real desktops, operating-system trust prompts or live Claude Code sessions. Run
these on a real machine before publishing, with a test account or a backed-up Claude configuration. Record the
OS version, Claude Code version and result for each line.

## All platforms

- [ ] First launch shows the guide once; finishing it changes no file in the Claude configuration folder.
- [ ] Connection shows the existing status line; Connect shows the settings file and new command before writing.
- [ ] After connecting, a running Claude Code session shows the status line after its next refresh.
- [ ] Apply changes the status line in that session; Undo apply restores it.
- [ ] Disconnect restores the previous status line exactly; saved themes are still listed.
- [ ] Copy diagnostics: the pasted text contains no settings contents and shows the home folder as `~`.
- [ ] Settings → Check now reports the current release (network required); nothing downloads without asking.

## Windows 10 / 11

- [ ] Installer runs without an administrator prompt; SmartScreen may warn ("More info → Run anyway").
- [ ] Start menu entry opens one window; launching again focuses it. Pin to taskbar, close, reopen from the pin.
- [ ] Claude Code with Git Bash **and** with Git Bash absent (PowerShell) both show the status line.
- [ ] Install to a folder with spaces or non-Latin characters works; a user name containing `$` or `%` is refused with a clear message.
- [ ] Upgrade over a previous version while the app is open: the installer asks to close it.
- [ ] Uninstall while connected asks whether to restore the previous status line; choosing No keeps the status line working.
- [ ] Windows on ARM (experimental): installer, window and status line work.

## macOS 13.5+

- [ ] Opening the DMG app the first time is blocked by Gatekeeper; System Settings → Privacy & Security → Open Anyway allows it. The app never removes the quarantine attribute.
- [ ] After moving the app to Applications, connecting and ejecting the DMG, the status line still works.
- [ ] Changing the configuration folder restarts the app window on the new folder.

## Linux

- [ ] `sudo apt install ./…deb` adds a menu entry; the editor opens in the default browser.
- [ ] `sudo apt remove` leaves `~/.claude` untouched and the status line keeps working.
- [ ] The AppImage starts after `chmod +x` without installing libfuse2 (FUSE kernel support still required).
