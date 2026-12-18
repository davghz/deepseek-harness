---
kind: upgrade-guide
description: "Upgrade DSH Local or the standalone iOS packages to one DeepSeek Harness app and one dsh command."
---

# One DeepSeek Harness installation on iOS

English | [中文](guide.zh.md)

## Change

The package `com.davghz.deepseekharness` version `0.3.0~rc.3-2` includes the app, its runtime and `/var/jb/usr/bin/dsh`. It replaces the standalone app in place and takes ownership of the CLI from `dsh-ios`. It supersedes the per-user DSH Local installer and `dsh-theos`.

## Migration

1. Finish active work and close both apps. Keep `node26` installed. Follow the [iPhone installation steps](../../../../apps/ios/README.md#install) and open **DeepSeek Harness**.
2. From `apps/ios` on the phone run `make test-installed` as `mobile`. Check that `dpkg-query -S /var/jb/usr/bin/dsh` reports `com.davghz.deepseekharness`. Stop if either check fails.
3. If you installed `dsh-ios`, run `sudo dpkg -r dsh-ios`. If you installed DSH Local as `mobile`, leave the new app open and preview the cleanup with `python3 tools/retire_mobile.py`. Run `python3 tools/retire_mobile.py --apply` as `mobile` to retire the old bundle, its registration and the two `dsh-theos` paths. Check that `uicache -l` lists just one Harness entry.
4. Use `dsh` in scripts. To keep using the old CLI profile, set `DSH_HOME="$HOME/.dsh-theos"` for that command. The app keeps the standalone profile in `/var/mobile/Library/Application Support/DeepSeekHarness`. The old `DSHLocal` directory alongside it remains separate. The upgrade leaves those profiles and workspaces in place.
