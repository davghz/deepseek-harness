---
description: "在无根越狱的 arm64 iPhone 上构建、安装并测试 DeepSeek Harness 应用及其内置命令行工具。"
---

# iPhone 版 DeepSeek Harness

[English](README.md) | 中文

## 概述

在主屏幕上打开 **DeepSeek Harness**。UIKit 应用会启动 Harness，自动登录仅监听回环地址的本地主机，在 WKWebView 中显示工作区选择器。一个 Debian 软件包安装应用和可选的 `dsh` 命令，两者共用同一份 Harness。

## 目录

- [构建与安装](#install)
- [使用应用](#usage)
- [在设备上运行检查](#checks)
- [开发说明](#development)

<a id="install"></a>
## 构建与安装

使用运行 iOS 15 或更高版本的无根越狱 arm64 iPhone，安装 `uikittools` 和 [node26 26.13.0-2](https://github.com/Justintunsday/opencode-ios/releases/tag/v2.2.5-ios.6-node26)。`node26_26.13.0-2_iphoneos-arm64.deb` 的 SHA-256 为 `8e9979639645fb57263653c84dd705a0fab12acf3e8e4e8b9cb5f7ef793f63b9`。请保留此运行时。文件搜索需要无根版 `ripgrep`。

每次发布 iOS 版前，在基于 `origin/main` 的工作树中合并最新的 `origin/master`。构建时检查远端 master 提交，缺少历史记录或缓存过期时将停止。请在仓库根目录准备工作区，使用 Git、带头文件的 Node 26.13.1 和 `package.json` 指定版本的 pnpm。Mac 上还需 Xcode 16.4、18.5 SDK、Theos、GNU Make、Python 3.10+、`ldid` 和 `dpkg-deb`。

```sh
pnpm install --frozen-lockfile
cd apps/ios
make prepare
make package
make test-package
```

如需在手机上构建，请在 Mac 构建完成后，把同一份 Git 工作树（含已获取的 `origin/master` 引用）、`.cache/ios/workspace.json` 和 `.cache/ios/npm/` 复制到手机。以 `mobile` 身份在 `apps/ios` 目录运行 `make package OFFLINE=1`，使用 `/var/mobile/theos` 下的 Theos、`iPhoneOS15.6` SDK 路径、Clang 和 LLVM 16、Bash、Git 及 node26。离线模式检查上次获取的 master。发布前请再次检查远端分支。

如果在 Mac 上构建，请将 `packages/` 复制到手机。关闭旧版 Harness 应用，在手机上校验安装包并用 dpkg 安装。软件包会自动注册图标。已有旧版的用户请在验证新应用后按[升级指南](../../docs/upgrade-guide/v0.3.0-rc.3/ios-install/guide.zh.md)清理旧文件。

```sh
(cd packages && sha256sum -c SHA256SUMS)
sudo dpkg -i packages/com.davghz.deepseekharness_0.3.0~rc.4-12_iphoneos-arm64.deb
```

如果从[发布页](https://github.com/davghz/deepseek-harness/releases/tag/ios-v0.3.0-rc.4-12)下载，请将两个文件保存到同一目录，并在该目录中执行 `sha256sum -c SHA256SUMS`。GitHub 会把本地文件名中的波浪号替换为点。校验通过后，执行 `sudo dpkg -i com.davghz.deepseekharness_0.3.0.rc.4-12_iphoneos-arm64.deb` 安装下载的软件包。

<a id="usage"></a>
## 使用应用

要登录 DeepSeek，请打开侧边栏，轻点账号菜单并选择**登录**。应用会在系统浏览器（默认为 Safari）中打开授权页面。请保持 Harness 运行，以便本地主机接收回调。要停止登录，请回到 Harness 并轻点**取消**。打开其他外部 HTTPS 链接时，应用会先请求确认。

首次启动时，Harness 会将应用已有的 `~/Workspace` 目录用作默认工作区。应用将会话保存在 `/var/mobile/Library/Application Support/DeepSeekHarness/.dsh`。命令行工具 `/var/jb/usr/bin/dsh` 默认使用 `$HOME/.dsh`，可通过 `DSH_HOME` 指定其他目录。

聊天背景延伸到状态栏和主屏幕指示条后方。打开侧边栏后，侧边栏的底色和变暗的聊天背景都会延伸到屏幕上下边缘。操作控件仍位于安全区域内。

打开工作区，新建或继续一个会话。在聊天输入框中轻点当前模型名称或**请选择模型**。如果先弹出菜单，请轻点**模型**。从列表中选择所需的模型。也可以在输入框中键入 `/model`，再轻点建议列表中的**模型**。如需配置提供商，请打开**设置 → 模型**。

**设置 → 模型** 会显示每个已配置提供商的可用模型数量。内置模型使用设备登录时，提供商卡片会显示登录状态。保存内置 Codex 模型列表后，仍会使用设备上的现有登录。各系列 Claude 模型按版本从新到旧排列，带日期的快照保留原有模型 ID。

如果保存的默认模型或会话所选模型为 `ios-claude/claude-code`，Harness 会在读取时将其识别为 `anthropic/claude-sonnet-4-6`（Claude Sonnet 4.6）。会话历史记录和其他提供商设置保持不变。

以 `mobile` 身份登录 Claude Code 或 Codex 后，重新打开 Harness。在 **Anthropic**（`anthropic`）或 **OpenAI Codex**（`openai-codex`）下选择模型。Harness 保留已有的服务提供商设置和模型列表，优先使用显式配置的 Harness 凭据。如果内置模型没有配置 Harness 凭据，已安装的命令将使用现有登录状态和所选模型 ID。账号需要有权访问该模型。

使用设备登录时，Harness 通过标准输入将系统指令和对话文本传给所选命令。该命令将这些内容和支持的图片发送给 Anthropic 或 OpenAI，并自行管理登录状态。Harness 不复制令牌。如遇问题，请以 `mobile` 身份运行 `claude auth status` 或 `codex login status`。Harness 先检查 `/var/jb/var/mobile`，再检查 `/var/mobile`。

Claude Code 仅在未启用工具时逐段返回文本。Codex 在回复完成后返回结果。启用工具时，两者每次回复最多可以用结构化数据请求调用一个 Harness 工具。Harness 校验参数、按配置请求批准并执行工具。

在侧边栏打开**终端**。当终端可输入时，横向滑动快捷键栏可查看 13 个按键和**输入或听写**文本框。在框内键入一行文字或使用 iOS 键盘听写，检查后轻点**插入**。插入时不会发送回车，在 shell 提示符下按回车才会运行命令。

`dsh plugin` 使用内置的 pnpm 11.28.5 管理与 iOS 兼容的插件。安装插件前请核对 `DSH_HOME` 和配置名称。运行 `dsh plugin --profile headless --version` 会在需要时初始化 headless 配置并显示 pnpm 版本。依赖桌面端原生模块的插件可能无法运行。

应用在前台可以重启意外退出的主机进程，或重新加载连接中断的页面。若恢复失败，请轻点**重试**，从侧边栏重新打开会话。当应用关闭管道或退出时，主机进程随之退出。

<a id="checks"></a>
## 在设备上运行检查

在手机源码目录下以 `mobile` 身份运行以下命令。`make test-host` 需要已缓存的依赖归档。`make test-installed` 检查终端会话、图片处理及离线安装和移除插件的功能。它用临时配置和回环地址上的模拟模型服务测试已安装的运行时，随后打开应用，检查注册信息、页面认证、内容渲染、WebSocket 连接及唯一的子进程。测试无需提供商密钥。

```sh
make test-host OFFLINE=1
make test-installed
```

在装有 Theos 的手机上运行 `make test-picker`，即可在 WebKit 中打开临时 Web 配置。测试会检查首次启动、旧版 Claude 设置、模型名称是否可见、Claude 选项能否选中以及浅色和深色主题下打开和关闭侧边栏时的安全区域背景，不会发送提示。

如果两个命令都已登录，运行 `make test-logins` 会向每个提供商分别发送一条纯文本提示和一条带测试图片的提示。测试会检查返回的工具调用请求，不会执行该工具。此检查会占用账号额度，可能产生费用。

确保没有任务正在运行，且工作区选择器可见，再执行 `python3 tests/app.py --lifecycle`。测试会中断主机进程，分别强制退出和终止应用，检查清理结果并重新启动。工作区旁的 `status.json` 只记录阶段、状态码、进程 ID 和就绪标志。

迁移后，运行 `python3 tests/app.py --single`，检查遗留的注册信息、软件包和启动器。

<a id="development"></a>
## 开发说明

本目录维护唯一的 iOS 移植版。它沿用 DSH Local 锁定的运行时、英文和简体中文界面、紧凑布局、WebKit 恢复机制和会话测试，整合独立版的应用标识、dpkg 注册、严格的登录检查、主机自动重启、Safari 语法检查和生命周期测试。包名和应用标识均为 `com.davghz.deepseekharness`，安装路径为 `/var/jb/Applications/DeepSeekHarness.app`。

构建脚本从合并后的工作树打包 380 个工作区包，按 `runtime.lock` 校验 263 个外部依赖。应用在 `Runtime/source.json` 中记录 master 提交、源码提交和客户端构建摘要。`Runtime/dependencies.json` 列出归档哈希和已应用的运行时补丁。合并新版 master 或修改 Harness 源码后请重新运行 `make prepare`。

WebKit 15 检查覆盖 190 个客户端脚本、22 个静态块和五个正则表达式字面量。构建脚本转换 19 个客户端包中的 38 条媒体查询和三处 JavaScript 媒体条件判断。严格不等式的边界向内偏移 0.02 个 CSS 像素。在不支持容器查询的浏览器中，预设标签、聊天控件、外观卡片、模型编辑器和任务推荐会改用视口宽度判断布局。在 iOS 15 上，模型菜单通过固定边距保持在屏幕可见范围内。

侧边栏终端使用独立实现的原生伪终端（PTY），设计灵感来自 T3rm。图片附件由 iOS 原生 ImageIO 解码、校正方向并缩放。键盘听写由 iOS 提供。Harness 不支持本地 Sherpa 语音识别。

只使用可信的工作区和插件。应用具备越狱权限，Harness 没有可供 agent（智能体）使用的 iOS 本地进程沙箱后端。实验性 node26 运行时以单线程模式运行并访问内部加载器。WebKit 测试对 PDF 脚本只检查语法。
