# Standalone waiter APK

The real phone screenshot showed Expo's Development Build launcher reporting "This isn't a hierarchical URI." Its launcher QR scanner expects an Expo development-server URL. A restaurant enrollment QR contains JSON with the hub origin, short-lived device token and public certificate; it must be scanned by **Scan POS QR inside the waiter app**. Using the browser-based POS is supported and does not cause this error.

The phone deliverable is now a bundled **release-variant APK**, rather than a Metro-dependent development APK. Build it with:

```powershell
pnpm.cmd --filter @dinedesk/waiter-app apk
```

The Windows helper materializes the existing project outside OneDrive, runs `app:assembleRelease`, and copies the APK to both:

- `artifacts/DineDesk-Waiter.apk` (phone installation file)
- `apps/waiter-app/android/app/build/outputs/apk/release/app-release.apk`

The debug build command remains available for developers. Release and debug files are kept separate to prevent accidentally redistributing Expo's launcher.

The release variant bundles application JavaScript/assets and disables development support. It retains the same package ID and current internal development signing key so installation can update the existing app without deleting drafts. This is an internal restaurant build, not a store distribution signing setup. Do not uninstall the old app unless its existing data has been preserved.

After installation, open DineDesk Waiter, choose **Scan POS QR**, and scan a fresh QR from POS **Connect waiter**. Both devices must be on the restaurant LAN and the POS hub must be running. No Metro/Expo development server is needed. HTTPS certificate pinning and staff login remain enforced.

The current install file is `artifacts/DineDesk-Waiter.apk` (version **0.2.1**, version code **3**). It uses the same signing certificate as 0.2.0 for in-place updates. See [quick-order screens and verification](WAITER_QUICK_ORDER.md).

## Initial 0.1.0 verification

- `app:assembleRelease` completed successfully for arm64-v8a and x86_64. Windows CMake staging now uses a shorter managed `cxx/app` directory and hashes long object paths with `CMAKE_OBJECT_PATH_MAX=240`, avoiding the release codegen path limit.
- Deliverable: `artifacts/DineDesk-Waiter.apk`, 71,854,769 bytes. The APK contains `assets/index.android.bundle` (2,311,788 bytes).
- Installed over the previous debug build using `adb install -r`; Android accepted the update without clearing app data.
- Removed the emulator's Metro reverse connection, force-stopped the app, and cold-launched its launcher activity. The screen displayed **Connect to POS**, **Scan once. Start taking orders.**, and **Scan POS QR**, rather than Expo's Development Build screen.
- Android package flags omit `DEBUGGABLE`; package ID and version code remain unchanged for in-place internal updates.
- Real-phone installation and physical QR camera scanning of this standalone build still require the user's check. Previous TLS and backend workflow verification is recorded in `PAIRING_FIX.md`.
