# Connect waiter QR fix

Phone installation update: use the bundled `artifacts/DineDesk-Waiter.apk`, not the development-client APK described in the earlier build verification below. See [Standalone APK and offline startup verification](STANDALONE_WAITER_APK.md).

The original screen disabled its QR button whenever `HUB_PUBLIC_URL` was unset. On the actual running hub, `/v1/pairing` returned `ready:false`, so clicking could never create a QR. This was an incomplete setup flow rather than a camera problem.

The screen now offers **Set up & show QR**. Manager-authorized setup creates a local EC identity and starts a waiter-only HTTPS listener (default LAN port 4311). The POS/admin listener remains on loopback 4310. Generated QR codes carry the public certificate, LAN origin and one-use enrollment token. The Android module verifies the exact scanned certificate, its expiry, and the platform hostname check, only for requests to that paired origin. Redirects are disabled. Android global trust and unrelated HTTPS requests are untouched.

The updated Android APK is required. Its native module and package registration survive Expo prebuild via `plugins/withRestaurantHTTPS.cjs`; canonical Kotlin source lives in `native/android/RestaurantHTTPSModule.kt`. QR credentials/certificate persist in SecureStore. Pinned local connections recover state by six-second polling; publicly trusted deployments retain WSS.

Verification completed:

- All 82 repository tests passed, including real TLS setup, one-use redemption, staff login, menu fetch, admin-route blocking, rejection without the scanned trust anchor and restart recovery.
- Root and waiter TypeScript checks passed. POS and Electron builds passed.
- Android debug APK built successfully for arm64-v8a and x86_64; installed on the existing emulator without clearing app data.
- A temporary diagnostic screen invoked the actual Android native module against the live POS HTTPS endpoint. It displayed **PASS: Android pinned HTTPS connected to POS. Wrong certificate rejected.** Evidence: `artifacts/waiter-https-check.png`. The diagnostic route was removed after verification.
- Live hub initialized successfully at `https://192.168.31.21:4311`; all 30 existing menu items were retained. This IP is specific to the current computer/network.
- Emulator Metro initially listened only on IPv6 localhost, outside adb's IPv4 forwarding. Windows emulator launches now prefer IPv4 DNS resolution unless the user explicitly sets a DNS order.

Physical camera scanning and a real phone on the restaurant Wi-Fi remain unverified. Allow only port 4311 on Windows **Private** networks from LocalSubnet; do not disable the firewall. Default database and identity files remain under `%LOCALAPPDATA%\DineDesk\hub`. See README for backup, installation, firewall and alternative publicly trusted HTTPS setup.
