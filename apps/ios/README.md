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
sudo dpkg -i packages/com.davghz.deepseekharness_0.3.0~rc.4-6_iphoneos-arm64.deb
```

For a [release download](https://github.com/davghz/deepseek-harness/releases/tag/ios-v0.3.0-rc.4-6), save both assets in the same directory. Run `sha256sum -c SHA256SUMS` there. GitHub changes the tilde in the local filename to a dot. Install the verified download with `sudo dpkg -i com.davghz.deepseekharness_0.3.0.rc.4-6_iphoneos-arm64.deb`.

<a id="usage"></a>
## Use the app

To sign in to DeepSeek, open the sidebar, tap the account menu and choose **Sign in**. The app opens the authorization page in the system browser (Safari by default). Keep Harness running so its local host can receive the callback. To stop, return to Harness and tap **Cancel**. Other external HTTPS links ask for confirmation.

Choose a workspace and configure a provider under **Settings → Models**. The app stores sessions under `/var/mobile/Library/Application Support/DeepSeekHarness/.dsh`. It starts in the adjacent `Workspace` directory. The CLI at `/var/jb/usr/bin/dsh` defaults to `$HOME/.dsh` unless you set `DSH_HOME`.

Sign in to Claude Code or Codex as `mobile` and reopen Harness. Pick a model under **Anthropic** (`anthropic`) or **OpenAI Codex** (`openai-codex`). Harness preserves your provider settings and model list. Explicit Harness credentials take precedence. For a built-in model with no Harness credentials, the installed command uses its existing login and the selected model ID. Your account must have access to that model.

With device sign-in, Harness passes conversation text, including system instructions and prior messages, to the selected command over standard input. The command contacts Anthropic or OpenAI and manages its own login. Harness copies no tokens. This path returns a complete text reply and does not support streaming, attachments or Harness tool calls. To troubleshoot, run `claude auth status` or `codex login status` as `mobile`. Harness checks `/var/jb/var/mobile` and then `/var/mobile`.

The app can restart a lost host or reload a disconnected view when active. If recovery fails, tap **Try again** and reopen your conversation from the sidebar. The host exits when its owner closes the pipe or disappears.

<a id="checks"></a>
## Run device checks

Run these commands as `mobile` from the source directory on the phone. The first needs a populated archive cache. The second exercises the installed runtime with disposable profiles and a loopback model fixture, then opens the installed app. It checks registration, the authenticated page, rendered content, a connected WebSocket and a single child process. No provider key is needed.

```sh
make test-host OFFLINE=1
make test-installed
```

With both commands signed in, run `make test-logins` to send a test prompt through each provider in a disposable profile. This optional test uses account quota and may incur charges.

With no work in progress and the workspace picker visible, run `python3 tests/app.py --lifecycle` to interrupt the host, force-quit and terminate the app, check cleanup and relaunch. The app writes only stages, codes, process IDs and readiness flags to `status.json` next to its workspace.

After migration, run `python3 tests/app.py --single` to check for leftover registrations, packages and launchers.

<a id="development"></a>
## Dev Note

This directory maintains the single iOS port. It combines DSH Local’s locked runtime, English and Simplified Chinese UI, compact layout, WebKit recovery and session tests with the standalone app’s identity, dpkg registration, stricter login checks, automatic host restart, Safari syntax checks and lifecycle tests. The package and bundle ID are `com.davghz.deepseekharness`. The app lives at `/var/jb/Applications/DeepSeekHarness.app`.

The build verifies 640 archives against the 647 entries in `runtime.lock`, then adapts the published 0.3.0-rc.4 CLI and Web assets. It checks 191 client scripts, converts 22 static blocks and five regex literals, and loads feature checks before Web boot. WebKit 15 ignores range syntax such as `(width<=767px)`. The build checks and converts 37 media queries across 20 bundles and three JavaScript media checks. Strict bounds move inward by 0.02 CSS pixels. On browsers without container queries, the preset label, appearance cards, model editor and task recommendations use viewport fallbacks. With the archives in the checkout’s `.cache/ios/npm`, run `make -B package OFFLINE=1` for a fresh build. Compare checksums within the same toolchain. The Mac and phone use different SDKs and signers.

Use trusted workspaces. The app uses jailbreak entitlements and has no iOS process sandbox backend. The experimental node26 runtime runs single-threaded with internal loader access. Interactive PTYs, Sharp image processing, local Sherpa speech recognition and pnpm plugin management are unavailable. The WebKit tests check PDF script syntax only.
