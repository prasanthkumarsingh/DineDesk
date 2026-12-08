# DineDesk Android Waiter

React Native / Expo SDK 55 development app, integrated with the existing SQLite hub and POS domain. Start here: [setup, phone pairing, demo and verification](../../docs/WAITER_APP.md).

From the repository root:

```powershell
pnpm.cmd install --frozen-lockfile
pnpm.cmd waiter
```

Install a development build on the Android phone first. Expo Go is not the native integration test target. Android SDK/JDK are required for `pnpm.cmd --filter @dinedesk/waiter-app android`; see the guide for EAS APK builds.

On Windows, the Android launcher detects OneDrive checkouts and builds from a generated, ordinary-file copy under `%LOCALAPPDATA%\DDAndroid`. This avoids Gradle's `Cannot snapshot ... not a regular file` errors for cloud reparse points. The original checkout stays in place. After building, Expo installs the resulting APK and runs Metro against the original source.

To compile without installing or launching an emulator for this OneDrive checkout:

```powershell
pnpm.cmd --filter @dinedesk/waiter-app android --build-only
```

The resulting APK is copied to `android/app/build/outputs/apk/debug/app-debug.apk`. The first run copies the dependency tree and can take several minutes. The staging directory is disposable generated build data; its source marker prevents the helper from overwriting an unrelated directory. It does not contain a separate Git repository or restaurant databases. Set `DINEDESK_ANDROID_BUILD_ROOT` to choose another ordinary local staging directory. Directly invoking the original OneDrive `gradlew.bat` bypasses this compatibility path.

The helper also materializes generated native `.so` libraries after CMake and before Gradle snapshots them. Android's native tools can otherwise preserve cloud attributes through hard links to SDK/cache libraries previously used inside OneDrive. Only managed build copies are replaced with byte-identical ordinary files; SDK and global cache files stay unchanged.

The debug APK needs Metro while developing. To reopen it without rebuilding:

```powershell
pnpm.cmd --filter @dinedesk/waiter-app android --binary android/app/build/outputs/apk/debug/app-debug.apk
```

For a single connected emulator, the launcher wakes its display, dismisses the nonsecure keyguard and forwards the Metro port with adb. Its development URL uses localhost through that forwarding; restaurant hub requests still use the separately configured HTTPS hub address. Keep Metro running while using this development APK. A release APK with embedded JavaScript is a separate build target.
