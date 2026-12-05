# 0029. Maru.app bundles the pinned cua-driver and runs it embedded

- Status: accepted
- Date: 2026-12-05
- Issue: #1421

## Context

Mac computer use (spec [0046](../specs/0046-mac-computer-use.md)) ran a cua-driver that upstream's installer put in `/Applications/CuaDriver.app`. Accessibility and Screen Recording then belonged to CuaDriver, the background install (#1384, #1420) ran an installer script on the person's Mac, and each Mac could run a different release.

The standalone cua-driver only works from `/Applications/CuaDriver.app`: `bundle.rs` hard-codes that path, and a daemon started from anywhere else is refused background input. Upstream's supported way to ship it inside another app is embedded mode: the host app spawns `cua-driver serve --embedded --socket <private socket>` itself, and macOS charges every permission check to the host.

## Decision

1. **Bundle the upstream release binary (option A).** `afterPack` downloads `cua-driver-rs-<version>-darwin-arm64.tar.gz` from the `trycua/cua` tag `cua-driver-rs-v<version>`, checks it against the SHA-256 in `apps/desktop/build/cua-driver.json`, and puts `cua-driver`, its `LICENSE`, and its `THIRD_PARTY_NOTICES.md` in `Maru.app/Contents/Resources/cua-driver/`. `CuaDriver.app` from the archive is not shipped: its provisioning profile names upstream's team. Building from source (a subtree) waits until Maru has to patch cua-driver.
2. **Sign it with Maru's Developer ID.** `sign-mac-with-hash.cjs` signs it with the hardened runtime, identifier `com.chaeyn.maru.cua-driver`, and `entitlements.cua-driver.plist` (Apple events), and it is notarized with the app.
3. **Run it embedded under Maru Server.** When `/Applications/Maru.app` or `~/Applications/Maru.app` holds a copy that passes `codesign --verify --strict --test-requirement==<Developer ID requirement>`, the server runs that copy with `CUA_DRIVER_EMBEDDED=1` and keeps one daemon on `<data dir>/cua-driver.sock`. The grants belong to Maru Server.
4. **Keep the hash-checked install for Macs without the app.** A server-only Mac still gets the installer files pinned in `mac-pin.ts` (#1424).
5. **One version.** `cua-driver.json` names the same release as `CUA_DRIVER_PIN` and holds exactly one hash, keyed by that release's archive name, so a bump has to change the version and the hash together.

## Consequences

- A cua-driver update reaches people only with a Maru release.
- Maru now owns the permission prompts. In embedded mode cua-driver never prompts, so Grant asks macOS from Maru Server (an Accessibility check with prompt through `osascript`, and one `screencapture` for Screen Recording).
- On a Mac that used `CuaDriver.app`, the first run with the bundled copy asks once more, under Maru Server. Maru does not remove `CuaDriver.app`.
- The app grows by about 54 MB (the arm64 binary).
- Upstream's `.sigstore.json` attestation is not checked. The pinned SHA-256 was taken from the release's `checksums.txt` and matches the asset digest GitHub reports.
- The design is in spec [0058](../specs/0058-mac-server-helper-app.md#bundled-cua-driver).
