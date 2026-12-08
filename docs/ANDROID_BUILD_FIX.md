# Windows Android build repair — 18 October 2026

The original build failed during Kotlin input snapshots with `Cannot snapshot ... not a regular file`. React Native and Expo plugin files inside the OneDrive checkout had Windows cloud reparse attributes, despite being readable. A filesystem fallback alone did not fix it.

The Android launcher now detects OneDrive and refreshes a managed, ordinary-file copy under `%LOCALAPPDATA%\DDAndroid\<checkout-hash>`. Gradle builds that copy. The repository stays in place; no separate Git repository is created. Only source/dependency inputs are mirrored, and restaurant databases and environment files are excluded. A source marker and destination checks guard the generated copy.

Native CMake tasks exposed a related issue: SDK/cache `.so` libraries previously hard-linked into OneDrive retained cloud attributes. The helper materializes generated copies before Gradle's initial snapshots, and the scoped Gradle init script materializes native task outputs after CMake. This preserves binary contents while breaking those generated hard links. SDK and global cache files remain unchanged, and Gradle input/output checks remain active.

After compilation, the APK is copied to the original output directory. A normal `android` invocation then passes that APK to Expo using `--binary`, so installation and Metro still use the original checkout. The workaround is maintained under `apps/waiter-app/scripts`, so regenerating the ignored native Android project does not remove it.

## Verified

```powershell
pnpm.cmd --filter @dinedesk/waiter-app android --build-only
```

Result: **BUILD SUCCESSFUL in 6m 35s**, 377 actionable tasks (37 executed, 9 from cache, 331 up-to-date). Both `arm64-v8a` and `x86_64` were requested. The APK was produced at:

`apps/waiter-app/android/app/build/outputs/apk/debug/app-debug.apk`

Node syntax checks passed for both launcher modules. The copied APK matches the staging APK by SHA-256. This pass compiled a native debug APK; it did not install or exercise the app on a phone/emulator.

## Run

```powershell
# Build, install and launch using Expo's normal device selection:
pnpm.cmd --filter @dinedesk/waiter-app android

# Install the already-built APK without recompiling:
pnpm.cmd --filter @dinedesk/waiter-app android --binary android/app/build/outputs/apk/debug/app-debug.apk
```

The first copy and native compilation can take several minutes. The staging copy is reused. `DINEDESK_ANDROID_BUILD_ROOT` selects another ordinary local staging parent; SDK/JDK discovery continues to use the existing launcher. The staged helper currently targets debug builds. Directly running the OneDrive `gradlew.bat` bypasses this repair.

## Emulator launch verification

The installed APK was subsequently launched on `emulator-5554` (x86_64). The emulator display was asleep; waking it, forwarding TCP 8081 and opening the Expo development URL restored the app. The Tables screen rendered using the existing labelled demo session. No app data was cleared. This verifies native startup and React rendering in the emulator, not live hub pairing or real-phone ordering.

The Android launcher now performs that wake/keyguard/port-forward preparation automatically for a single connected emulator. Reopening the existing APK with `--no-bundler` against an already running Metro server was verified successfully. Keep Metro running for a debug development-client APK.
