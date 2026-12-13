# Security and production review

The original app combined a loopback server with writable Claude settings and a renderer loaded from outside the distribution. The new build separates executable code from user settings, narrows preview data and records recovery information before changes. References below locate fixes in the release source.

| ID | Severity | Finding and response |
| --- | --- | --- |
| CAM-01 | High | Any local client could read the API token from the landing page. `server.js:294–340` uses a random bearer token, exact host and origin checks, constant-time comparison, static routes, no-store and a restrictive CSP. `public/app.js:3–4` reads and clears the launch fragment. |
| CAM-02 | High | Full session JSON in a shared temporary location exposed private metadata and let preview follow cached paths. `statusline.js:418–422,734–751` separates preview from Git and transcript access and caches selected display fields in a private directory. |
| CAM-03 | High | A textual theme replacement could affect a nested key without a backup. `storage.js:89–139` parses the root object, saves originals, tracks changed fields and checks conflicts. Invalid settings fail closed. |
| CAM-04 | Medium | Predictable temporary names, unchecked history paths and partial writes increased data-loss risk. `storage.js:20–88` checks links, stages exclusive writes, serializes changes and attempts rollback on errors. `server.js:104–148` uses fixed output keys and constrained history filenames. |
| CAM-05 | Medium | External script loading, unbounded transcript reads and control characters in rendered data increased risk. `server.js:37–41` uses the packaged renderer. `statusline.js:200–220,319–361` filters controls and reads transcripts in bounded chunks. |
| CAM-06 | Medium | An updater could erase local changes. `setup.js:14–74` checks file inventories and hashes before replacing or removing managed code. |

## Remaining boundaries

- Trust the OS account, browser, local PATH, Node installation, release source and workspaces. Same-account processes may read command lines, the lock file or configuration. Windows inherits directory ACLs. No remote access or network forwarding is intended.
- Settings backups can contain credentials. Keep them private. The last display snapshot can contain a project name, branch, session label and usage. It stops being selected after 24 hours. Set `CAM_NO_PREVIEW=1` for both Claude and the manager to disable capture and replay. Delete the cache after closing both to erase existing display data.
- Writes are atomic per file. A power loss, external editor race or hostile filesystem can interrupt a multi-file operation. Retain independent backups. Settings must be ordinary JSON with unique keys and safely representable numbers. Re-saving normalizes formatting.
- The Windows host uses an isolated WebView2 profile, restricts navigation to its local origin and denies popup and permission requests. The host receives the access URL via a pipe. Browser fallback links printed by `--no-open` remain private. Windows SDK binaries are included under their own license and notices. Source builds verify the SDK archive hash.
- No runtime npm dependencies. Browser testing uses Python Playwright only in development and CI. Actions are pinned to commit hashes with read-only verification jobs and a tag-only release job with contents write access. Archive checksums provide integrity, not signing.
- The tests use temporary directories, synthetic sessions and local HTTP checks. This review is not an independent penetration test or certification of Claude or the terminal.

## 1.1 review (static; no active testing)

| ID | Severity | Finding and response |
| --- | --- | --- |
| CAM-07 | High | The 1.0.x Windows status-line command (`"node" "script"`) is a PowerShell parse error, and naive escaping invites injection. `connection.js` emits `C:"/path"` words verified in Git Bash, PowerShell 5.1/7 and cmd.exe, and refuses `$`, backtick, `%`, `"`, curly quotes, control characters and UNC paths instead of escaping them. POSIX uses single-quoted words. Tests run the written command through every installed shell from a folder with spaces, Arabic text and an apostrophe. |
| CAM-08 | Medium | Diagnostics could have echoed a third-party command's leading `VAR=secret` as its "program". `connection.status` reports only plain program names and masks token-like strings; a regression test covers bearer tokens, API keys and `--token=` arguments. Diagnostics never include settings contents and show the home folder as `~`. |
| CAM-09 | Medium | Connecting could silently replace another tool's status line. Replacement now requires explicit consent (`--replace` or the confirmation dialog); every write is preceded by a backup and recorded for Disconnect, which stops on external edits. |
| CAM-10 | Medium | A status line pointing into an install folder breaks on update or uninstall, and a writable runtime could be swapped. The runtime is copied to the per-user app home (0700 on POSIX), verified by SHA-256 before use, replaced by stage-and-rename, and never removed while any known configuration references it. Symlinked runtime folders are refused. |
| CAM-11 | Medium | Update downloads are a code-execution path. Checks are off by default; only `https` GitHub hosts are accepted across redirects; size is bounded; the file must match `SHA256SUMS` from the same release; opening it requires confirmation and is limited to files in the app's updates folder. Same-release checksums are integrity checks, not publisher authentication. |
| CAM-12 | Low | New UI actions that open links or folders could be abused to launch arbitrary targets. `/api/open-link` and `/api/reveal` accept only fixed keys mapped to fixed destinations. All new endpoints sit behind the existing token, host, origin and `Sec-Fetch-Site` checks; state-changing ones also require `confirm: true`. |
| CAM-13 | Low | Packaging supply chain. Node.js archives are pinned by SHA-256 taken from a signature-verified `SHASUMS256.txt` (key committed in `tools/keys`), Inno Setup is pinned by hash and Authenticode status in CI, appimagetool and the AppImage runtime are pinned by hash, the `.deb` has no maintainer scripts, CI actions are pinned to commits, and releases are drafts that need manual publication. |

Residual risks: release files are not code-signed (SmartScreen and Gatekeeper warnings are expected); a process running as the same user can still modify the app home, the engine or settings; the Windows ARM64 window host runs under x86 emulation; AppImage and macOS packages are built and tested only in CI.
