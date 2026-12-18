---
description: "Build, install and test the DeepSeek Harness app and its bundled CLI on a rootless arm64 iPhone."
---

# DeepSeek Harness for iPhone

English | [中文](README.zh.md)

## Summary

Open **DeepSeek Harness** on the Home Screen. The UIKit app starts Harness, signs in to its private loopback host and displays the workspace picker in WKWebView. One Debian package installs the app and the optional `dsh` command. Both use the same copy of Harness.

## Table of Contents

- [Build and install](#install)
- [Use the app](#usage)
- [Run device checks](#checks)
- [Dev Note](#development)

<a id="install"></a>
## Build and install

Use a rootless arm64 iPhone running iOS 15 or later with `uikittools` and [node26 26.13.0-2](https://github.com/Justintunsday/opencode-ios/releases/tag/v2.2.5-ios.6-node26). The SHA-256 of `node26_26.13.0-2_iphoneos-arm64.deb` is `8e9979639645fb57262653c84dd705a0fab12acf3e8e4e8b9cb5f7ef793f63b9`. Keep this runtime installed. File search needs rootless `ripgrep`.

Build from `apps/ios` with Theos, GNU Make, Python 3.10+, `ldid` and `dpkg-deb`. On macOS use Xcode 16.4, the 18.5 SDK and Node 22.22 or later. On the phone build as `mobile` with Theos at `/var/mobile/theos`, the `iPhoneOS15.6` SDK path, Clang and LLVM 16, Bash and node26.

```sh
make package
make test-package
```

Transfer `packages/` to the phone if you built on a Mac. Close any previous Harness app. On the phone check the archive and install it with dpkg. The package registers the icon automatically. For an earlier installation, follow the [upgrade guide](../../docs/upgrade-guide/v0.3.0-rc.3/ios-install/guide.md) to retire the old files after checking the new app.

```sh
(cd packages && sha256sum -c SHA256SUMS)
sudo dpkg -i packages/com.davghz.deepseekharness_0.3.0~rc.3-5_iphoneos-arm64.deb
```

For a [release download](https://github.com/davghz/deepseek-harness/releases/tag/ios-v0.3.0-rc.3-5), save both assets in the same directory. Run `sha256sum -c SHA256SUMS` there. GitHub changes the tilde in the local filename to a dot. Install the verified download with `sudo dpkg -i com.davghz.deepseekharness_0.3.0.rc.3-5_iphoneos-arm64.deb`.

<a id="usage"></a>
## Use the app

To sign in to DeepSeek, open the sidebar, tap the account menu and choose **Sign in**. The app opens the authorization page in the system browser (Safari by default). Keep Harness running so its local host can receive the callback. To stop, return to Harness and tap **Cancel**. Other external HTTPS links ask for confirmation.

Choose a workspace and configure a provider under **Settings → Models**. The app stores sessions under `/var/mobile/Library/Application Support/DeepSeekHarness/.dsh`. It starts in the adjacent `Workspace` directory. The CLI at `/var/jb/usr/bin/dsh` defaults to `$HOME/.dsh` unless you set `DSH_HOME`.

The app can restart a lost host or reload a disconnected view when active. If recovery fails, tap **Try again** and reopen your conversation from the sidebar. The host exits when its owner closes the pipe or disappears.

<a id="checks"></a>
## Run device checks

Run these commands as `mobile` from the source directory on the phone. The first needs a populated archive cache. The second exercises the installed runtime with disposable profiles and a loopback model fixture, then opens the installed app. It checks registration, the authenticated page, rendered content, a connected WebSocket and a single child process. No provider key is needed.

```sh
make test-host OFFLINE=1
make test-installed
```

With no work in progress and the workspace picker visible, run `python3 tests/app.py --lifecycle` to interrupt the host, force-quit and terminate the app, check cleanup and relaunch. The app writes only stages, codes, process IDs and readiness flags to `status.json` next to its workspace.

After migration, run `python3 tests/app.py --single` to check for leftover registrations, packages and launchers. On an iPhone X running rootless iOS 15.6.1, the installed app reached the workspace picker and recovered from host termination. Both forced and graceful exits left zero app-owned hosts. The installed tests loaded 93 entries and three plugin batches, then streamed and resumed a session against the fixture. They did not contact a live provider. Two macOS builds produced the same 24,943,904-byte archive with SHA-256 `87e1b7ccb34ed8b78ee243a606a6bdcfbdcb9c2de4545ffd81463edb6d8b7ab3`.

Revision 5 handles the blank window the client opens while it requests authorization. On the iPhone X, tapping **Sign in** in a disposable profile put the host in `waiting-browser` and brought MobileSafari to the foreground. Returning to Harness and tapping **Cancel** changed the attempt to `cancelled` and cleared the destination. The test stopped before entering credentials or completing sign-in.

Revision 4 restores the compact Settings layout on iOS 15. Open **Settings**, swipe the tab strip to **Remote connection**, then go back to **Models** and open **Add model provider**. Only the tabs should scroll sideways. On the iPhone X at 375 CSS pixels, the dialog grew from 327 to 375 pixels and the options pane from 115 to 375. The configuration button and Close had a 10-pixel gap. The account card check used sample text with the shipped styles, without signing in.

Revision 3 restores plain drafts longer than 512 lines in one pre-wrapped text node. To check recovery in a disposable workspace, paste a long multiline draft, reload the view and verify that all lines remain editable. Open the sidebar, search for a session and dismiss the search repeatedly. On WebKit 15 the workspace and sidebar opener should stay onscreen.

<a id="development"></a>
## Dev Note

This directory maintains the single iOS port. It combines DSH Local’s locked runtime, English and Simplified Chinese UI, compact layout, WebKit recovery and session tests with the standalone app’s identity, dpkg registration, stricter login checks, automatic host restart, Safari syntax checks and lifecycle tests. The package and bundle ID are `com.davghz.deepseekharness`. The app lives at `/var/jb/Applications/DeepSeekHarness.app`.

The build verifies 640 archives against the 647 entries in `runtime.lock`, then adapts the published 0.3.0-rc.3 CLI and Web assets. It checks 191 client scripts, converts 22 static blocks and five regex literals, and loads feature checks before Web boot. WebKit 15 ignores range syntax such as `(width<=767px)`. The build checks and converts 37 media queries across 20 bundles and three JavaScript media checks. Strict bounds move inward by 0.02 CSS pixels. On browsers without container queries, the preset label, appearance cards, model editor and task recommendations use viewport fallbacks. With the archives in the checkout’s `.cache/ios/npm`, run `make -B package OFFLINE=1` for a fresh build. Compare checksums within the same toolchain. The Mac and phone use different SDKs and signers.

Use trusted workspaces. The app uses jailbreak entitlements and has no iOS process sandbox backend. The experimental node26 runtime runs single-threaded with internal loader access. Interactive PTYs, Sharp image processing, local Sherpa speech recognition and pnpm plugin management are unavailable. The WebKit tests check PDF script syntax only.
