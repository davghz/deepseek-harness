---
description: "Build, install and test the local DeepSeek Harness port on an arm64 iPhone with Theos and a rootless bootstrap."
---

# DSH Local for iPhone

English | [中文](README.zh.md)

## Summary

DSH Local runs the Harness Web profile in a UIKit app with a WebKit view. The app starts its own Node process on a random loopback port. The separate `dsh-theos` command runs the CLI.

## Table of Contents

- [Build and install](#install)
- [Use the app](#usage)
- [Run device checks](#checks)
- [Dev Note](#development)

<a id="install"></a>
## Build and install

Run these commands as `mobile` in `apps/ios` on the phone. The tested setup uses rootless iOS 15.6.1, Theos at `/var/mobile/theos`, the `iPhoneOS15.6` SDK path, Clang and LLVM 16, GNU Make, Bash, Python 3, `ldid`, `dpkg-deb`, `uikittools` and `node26` version `26.13.0-2`. File search uses rootless `ripgrep`.

```sh
LC_ALL=C make package
python3 tools/install_mobile.py packages/com.davghz.dsh.theos_0.3.0~rc.3-1_iphoneos-arm64.deb
uiopen --bundleid com.davghz.dsh.theos
"$HOME/bin/dsh-theos" --version
```

Close DSH Local before replacing it. The installer registers `/var/jb/var/mobile/Applications/DSHLocal.app` and creates the CLI shortcut under `/var/jb/var/mobile/bin`. This installation belongs to the mobile account and stays outside the system package database. The CLI reports `0.3.0-rc.3`.

<a id="usage"></a>
## Use the app

Choose a workspace and configure a provider under **Settings → Models**. For a custom gateway, choose its API protocol and exact model ID. The app and CLI use separate profiles.

The app stores sessions under `/var/mobile/Library/Application Support/DSHLocal/.dsh`. Its starting folder is the adjacent `Workspace` directory. The CLI defaults to `$HOME/.dsh-theos` unless `DSH_HOME` is set.

If iOS discards the WebKit process, the app reopens its local entry page when active. Reopen a saved conversation from the sidebar if the workspace screen appears. If the server exits or recovery fails, tap **Try again**.

<a id="checks"></a>
## Run device checks

```sh
LC_ALL=C make test-host OFFLINE=1
LC_ALL=C make test-installed
```

The first command checks native startup, cancellation and child cleanup. The second checks the installed Node runtime, file locking, subprocesses, Web login with fresh browser state, streaming and session resume. These tests use disposable profiles and a loopback model fixture. They require no provider key.

<a id="development"></a>
## Dev Note

The build checks release archives against `runtime.lock`, applies the iOS changes in `tools/adapt.mjs` and signs the app. With the archives in the checkout’s `.cache/ios/npm` directory, rebuild with `LC_ALL=C make package OFFLINE=1`.

The port uses jailbreak entitlements and has no iOS process sandbox backend. Use trusted workspaces. Interactive PTY sessions, Sharp image processing, local Sherpa speech recognition and pnpm plugin management are unavailable.
