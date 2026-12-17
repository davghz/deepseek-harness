---
description: "在采用无根越狱环境的 arm64 iPhone 上，用 Theos 构建、安装并测试 DeepSeek Harness 本地移植版。"
---

# iPhone 版 DSH Local

[English](README.md) | 中文

## 概述

DSH Local 在 UIKit 应用的 WebKit 视图中运行 Harness 的 Web 配置。应用会启动独立的 Node 进程，监听回环地址上的随机端口。独立命令 `dsh-theos` 用于运行命令行界面。

## 目录

- [构建与安装](#install)
- [使用应用](#usage)
- [在设备上运行检查](#checks)
- [开发说明](#development)

<a id="install"></a>
## 构建与安装

在手机上以 `mobile` 用户身份进入 `apps/ios` 目录，运行以下命令。已测试的环境为无根越狱的 iOS 15.6.1，使用 `/var/mobile/theos` 中的 Theos、`iPhoneOS15.6` SDK 路径、Clang 和 LLVM 16、GNU Make、Bash、Python 3、`ldid`、`dpkg-deb`、`uikittools` 以及 `26.13.0-2` 版 `node26`。文件搜索使用无根环境中的 `ripgrep`。

```sh
LC_ALL=C make package
python3 tools/install_mobile.py packages/com.davghz.dsh.theos_0.3.0~rc.3-1_iphoneos-arm64.deb
uiopen --bundleid com.davghz.dsh.theos
"$HOME/bin/dsh-theos" --version
```

替换前请关闭 DSH Local。安装脚本会注册 `/var/jb/var/mobile/Applications/DSHLocal.app`，并在 `/var/jb/var/mobile/bin` 下创建命令行快捷方式。该安装归 mobile 用户所有，不写入系统软件包数据库。命令行显示的版本为 `0.3.0-rc.3`。

<a id="usage"></a>
## 使用应用

选择工作区，然后在**设置 → 模型**中配置服务商。使用自定义网关时，请选择对应的 API 协议并填写准确的模型 ID。应用和命令行各自使用独立的配置。

应用将会话保存在 `/var/mobile/Library/Application Support/DSHLocal/.dsh` 下，起始目录是同级的 `Workspace` 文件夹。除非已设置 `DSH_HOME`，否则命令行默认使用 `$HOME/.dsh-theos`。

如果 iOS 回收了 WebKit 进程，应用会在回到前台时重新打开本地入口页面。若此时显示工作区页面，可从侧边栏重新打开已保存的会话。如果服务器退出或恢复失败，请轻点**重试**。

<a id="checks"></a>
## 在设备上运行检查

```sh
LC_ALL=C make test-host OFFLINE=1
LC_ALL=C make test-installed
```

第一条命令检查原生进程的启动、取消和子进程清理。第二条命令检查已安装的 Node 运行环境、文件锁、子进程、全新浏览器状态下的 Web 登录、流式响应和会话恢复。测试使用临时配置和回环地址上的模拟模型服务，无需服务商密钥。

<a id="development"></a>
## 开发说明

构建脚本会根据 `runtime.lock` 校验发布包，应用 `tools/adapt.mjs` 中的 iOS 适配，并为应用签名。发布包缓存在仓库的 `.cache/ios/npm` 目录下后，可运行 `LC_ALL=C make package OFFLINE=1` 离线构建。

该移植版使用越狱权限，尚无 iOS 进程沙盒后端。请使用可信工作区。当前不支持交互式 PTY 会话、Sharp 图片处理、本地 Sherpa 语音识别和 pnpm 插件管理。
