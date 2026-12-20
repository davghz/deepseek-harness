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

Use a rootless arm64 iPhone running iOS 15 or later with `uikittools` and [node26 26.13.0-2](https://github.com/Justintunsday/opencode-ios/releases/tag/v2.2.5-ios.6-node26). The SHA-256 of `node26_26.13.0-2_iphoneos-arm64.deb` is `8e9979639645fb57263653c84dd705a0fab12acf3e8e4e8b9cb5f7ef793f63b9`. Keep this runtime installed. File search needs rootless `ripgrep`.

For every iOS release, merge the current `origin/master` into a worktree based on `origin/main`. The build checks the live master commit and rejects missing history or an outdated package cache. Prepare the workspace from the repository root with Git, Node 26.13.1 with headers and the pnpm version in `package.json`. The Mac build also needs Xcode 16.4, the 18.5 SDK, Theos, GNU Make, Python 3.10+, `ldid` and `dpkg-deb`.

```sh
pnpm install --frozen-lockfile
cd apps/ios
make prepare
make package
make test-package
```

For a phone build, transfer the same Git checkout with the fetched `origin/master` ref, `.cache/ios/workspace.json` and `.cache/ios/npm/` after a Mac build. Use `make package OFFLINE=1` from `apps/ios` as `mobile` with Theos at `/var/mobile/theos`, the `iPhoneOS15.6` SDK path, Clang and LLVM 16, Bash, Git and node26. Offline mode checks the last fetched master. Recheck the live branch before releasing.

Transfer `packages/` to the phone if you built on a Mac. Close any previous Harness app. On the phone check the archive and install it with dpkg. The package registers the icon automatically. For an earlier installation, follow the [upgrade guide](../../docs/upgrade-guide/v0.3.0-rc.3/ios-install/guide.md) to retire the old files after checking the new app.

```sh
(cd packages && sha256sum -c SHA256SUMS)
sudo dpkg -i packages/com.davghz.deepseekharness_0.3.0~rc.4-12_iphoneos-arm64.deb
```

For a [release download](https://github.com/davghz/deepseek-harness/releases/tag/ios-v0.3.0-rc.4-12), save both assets in the same directory. Run `sha256sum -c SHA256SUMS` there. GitHub changes the tilde in the local filename to a dot. Install the verified download with `sudo dpkg -i com.davghz.deepseekharness_0.3.0.rc.4-12_iphoneos-arm64.deb`.

<a id="usage"></a>
## Use the app

To sign in to DeepSeek, open the sidebar, tap the account menu and choose **Sign in**. The app opens the authorization page in the system browser (Safari by default). Keep Harness running so its local host can receive the callback. To stop, return to Harness and tap **Cancel**. Other external HTTPS links ask for confirmation.

On first launch, Harness uses the app’s existing `~/Workspace` directory as the default workspace. The app stores sessions in `/var/mobile/Library/Application Support/DeepSeekHarness/.dsh`. The CLI at `/var/jb/usr/bin/dsh` defaults to `$HOME/.dsh` unless you set `DSH_HOME`.

The chat background extends behind the status bar and home indicator. When the sidebar opens, its color and the dimmed chat background extend to both edges. Controls stay within the safe area.

Open a workspace and start or resume a session. In the chat composer, tap the current model name or **Select model**. If a menu opens first, tap **Model**. Choose a model from the list. You can also type `/model` and tap the **Model** suggestion. Configure providers under **Settings → Models**.

**Settings → Models** shows the number of models available from each configured provider. For built-in models that use a device login, the provider card shows the sign-in status. Saving a list of built-in Codex models keeps the existing device login. Claude versions appear newest first within each family. Dated snapshots keep their original model IDs.

If the saved default or a session’s model selection is `ios-claude/claude-code`, Harness reads it as `anthropic/claude-sonnet-4-6` (Claude Sonnet 4.6). This leaves session history and other provider settings unchanged.

Sign in to Claude Code or Codex as `mobile` and reopen Harness. Pick a model under **Anthropic** (`anthropic`) or **OpenAI Codex** (`openai-codex`). Harness preserves your provider settings and model list. Explicit Harness credentials take precedence. For a built-in model with no Harness credentials, the installed command uses its existing login and the selected model ID. Your account must have access to that model.

With device sign-in, Harness passes system instructions and conversation text to the selected CLI over standard input. The CLI sends them and any supported images to Anthropic or OpenAI and manages its own login. Harness copies no tokens. To troubleshoot, run `claude auth status` or `codex login status` as `mobile`. Harness checks `/var/jb/var/mobile` and then `/var/mobile`.

Claude Code streams text only when no tools are enabled. Codex returns completed replies. With tools enabled, either CLI can issue at most one structured Harness tool request per response. Harness validates the arguments, applies your approval settings and runs the tool.

Open **Terminal** in the sidebar. When the terminal accepts input, scroll the shortcut row horizontally to reach 13 touch keys and the **Type or dictate** field. Type one line or use iOS keyboard dictation, review the text and tap **Insert**. This sends the text without Return. At a shell prompt, press Return to run the command.

`dsh plugin` uses bundled pnpm 11.28.5 to manage iOS-compatible plugins. Check `DSH_HOME` and the profile name before installing a plugin. Running `dsh plugin --profile headless --version` initializes the headless profile if needed and prints the pnpm version. Plugins that depend on native desktop modules may fail.

The app can restart a lost host or reload a disconnected view when active. If recovery fails, tap **Try again** and reopen your conversation from the sidebar. The host exits when its owner closes the pipe or disappears.

<a id="checks"></a>
## Run device checks

Run these commands as `mobile` from the source directory on the phone. `make test-host` needs a populated archive cache. `make test-installed` checks terminal sessions, image processing and offline plugin installation and removal. It exercises the installed runtime with disposable profiles and a loopback model fixture, then opens the app to check registration, authentication, rendered content, a connected WebSocket and a single child process. No provider key is needed.

```sh
make test-host OFFLINE=1
make test-installed
```

Run `make test-picker` on a phone with Theos to open a disposable Web profile in WebKit. It checks first launch, the retired Claude setting, the visible model name, a selectable Claude row and the safe area colors in light and dark mode with the sidebar open and closed. It sends no prompt.

With both CLIs signed in, `make test-logins` sends each provider a text prompt and a separate prompt with a test image. It checks the resulting tool request without executing the tool. This optional test uses account quota and may incur charges.

With no work in progress and the workspace picker visible, run `python3 tests/app.py --lifecycle` to interrupt the host, force-quit and terminate the app, check cleanup and relaunch. The app writes only stages, codes, process IDs and readiness flags to `status.json` next to its workspace.

After migration, run `python3 tests/app.py --single` to check for leftover registrations, packages and launchers.

<a id="development"></a>
## Dev Note

This directory maintains the single iOS port. It combines DSH Local’s locked runtime, English and Simplified Chinese UI, compact layout, WebKit recovery and session tests with the standalone app’s identity, dpkg registration, stricter login checks, automatic host restart, Safari syntax checks and lifecycle tests. The package and bundle ID are `com.davghz.deepseekharness`. The app lives at `/var/jb/Applications/DeepSeekHarness.app`.

The build packs 380 workspace packages from the merged checkout and verifies 263 external dependencies against `runtime.lock`. The app records the master commit, source commit and client build digest in `Runtime/source.json`. The inventory in `Runtime/dependencies.json` includes archive hashes and applied runtime patches. Run `make prepare` again after merging a new master or changing Harness source.

The WebKit 15 checks cover 190 client scripts, 22 static blocks and five regex literals. The build converts 38 media queries across 19 bundles and three JavaScript media checks. Strict bounds move inward by 0.02 CSS pixels. The preset label, chat controls, appearance cards, model editor and task recommendations use viewport fallbacks on browsers without container queries. On iOS 15, the model menu uses fixed screen margins to stay in view.

The sidebar terminal uses an independent native pseudoterminal (PTY) implementation inspired by T3rm. Native ImageIO decodes, orients and resizes image attachments. iOS provides keyboard dictation. Local Sherpa speech recognition is unavailable.

Use trusted workspaces and plugins. The app has jailbreak entitlements. Harness has no local iOS process sandbox backend for agents. The experimental node26 runtime runs single-threaded with internal loader access. The WebKit tests check PDF script syntax only.
