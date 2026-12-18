---
kind: upgrade-guide
description: "将 DSH Local 或独立版 iOS 软件包升级为一个 DeepSeek Harness 应用和一条 dsh 命令。"
---

# 在 iOS 上统一安装 DeepSeek Harness

[English](guide.md) | 中文

## 变更

`com.davghz.deepseekharness` 软件包从 `0.3.0~rc.3-2` 版起包含应用、运行时和 `/var/jb/usr/bin/dsh`。它原位升级独立版应用，从 `dsh-ios` 接管命令行工具，取代按用户安装 DSH Local 的脚本和 `dsh-theos` 命令。

## 迁移

1. 完成手头的工作，关闭两个应用。保留 `node26`。按 [iPhone 安装步骤](../../../../apps/ios/README.zh.md#install)安装软件包，打开 **DeepSeek Harness**。
2. 在手机的 `apps/ios` 目录下以 `mobile` 身份执行 `make test-installed`。确认 `dpkg-query -S /var/jb/usr/bin/dsh` 返回 `com.davghz.deepseekharness`。若任一检查失败，请停止迁移。
3. 如果曾安装 `dsh-ios`，执行 `sudo dpkg -r dsh-ios`。如果曾以 `mobile` 身份安装 DSH Local，请保持新应用打开，先用 `python3 tools/retire_mobile.py` 预览清理范围，再以 `mobile` 身份执行 `python3 tools/retire_mobile.py --apply`，清理旧应用、注册信息和两个 `dsh-theos` 路径。确认 `uicache -l` 中只有一条 Harness 记录。
4. 将脚本中的命令改为 `dsh`。如需沿用旧命令行配置，为该命令设置 `DSH_HOME="$HOME/.dsh-theos"`。应用沿用独立版在 `/var/mobile/Library/Application Support/DeepSeekHarness` 下的配置。同级的旧 `DSHLocal` 目录仍然独立。升级会保留这些配置和工作区。
