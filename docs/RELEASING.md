# Releasing

1. Update `version` in `package.json` (the Windows assembly version is generated from it) and add a
   `## <version>` section to `CHANGELOG.md`.
2. If the bundled Node.js changes: pick the newest Node 24 LTS patch, download its `SHASUMS256.txt.asc`, verify
   it with a key listed in the [nodejs/node README](https://github.com/nodejs/node#release-keys), copy the six
   archive hashes into `tools/runtime.json`, update `version`, `base` and `signer`, and commit the signer's
   public key as `tools/keys/nodejs-<fingerprint>.asc`.
3. Run the local checks in [DEVELOPMENT.md](DEVELOPMENT.md) and the manual checklist in
   [DESKTOP-TESTING.md](DESKTOP-TESTING.md) for at least one platform.
4. Merge to `main`, then push a matching tag `vMAJOR.MINOR.PATCH`.
5. GitHub Actions builds and tests portable archives, Windows installers (x64; ARM64 experimental), `.deb` and
   AppImage (x64, arm64) and macOS DMGs (arm64, x64), then creates a **draft** release with `SHA256SUMS` and an
   SPDX SBOM. The job runs in the `release` environment; configure required reviewers for it in the repository
   settings.
6. Review the draft (assets, notes, checksums), then publish it manually.

Release files are not code-signed. Windows SmartScreen and macOS Gatekeeper warnings are expected and are
documented in [INSTALL.md](INSTALL.md). No paid certificates, notarization or services are used.
