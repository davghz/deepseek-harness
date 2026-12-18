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

使用运行 iOS 15 或更高版本的无根越狱 arm64 iPhone，安装 `uikittools` 和 [node26 26.13.0-2](https://github.com/Justintunsday/opencode-ios/releases/tag/v2.2.5-ios.6-node26)。`node26_26.13.0-2_iphoneos-arm64.deb` 的 SHA-256 为 `8e9979639645fb57262653c84dd705a0fab12acf3e8e4e8b9cb5f7ef793f63b9`。请保留此运行时。文件搜索需要无根版 `ripgrep`。

在 `apps/ios` 目录下用 Theos、GNU Make、Python 3.10+、`ldid` 和 `dpkg-deb` 构建。macOS 上使用 Xcode 16.4、18.5 SDK 和 Node 22.22 或更高版本。手机上以 `mobile` 身份构建，使用 `/var/mobile/theos` 下的 Theos、`iPhoneOS15.6` SDK 路径、Clang 和 LLVM 16、Bash 及 node26。

```sh
make package
make test-package
```

如果在 Mac 上构建，请将 `packages/` 复制到手机。关闭旧版 Harness 应用，在手机上校验安装包并用 dpkg 安装。软件包会自动注册图标。已有旧版的用户请在验证新应用后按[升级指南](../../docs/upgrade-guide/v0.3.0-rc.3/ios-install/guide.zh.md)清理旧文件。

```sh
(cd packages && sha256sum -c SHA256SUMS)
sudo dpkg -i packages/com.davghz.deepseekharness_0.3.0~rc.3-5_iphoneos-arm64.deb
```

如果从[发布页](https://github.com/davghz/deepseek-harness/releases/tag/ios-v0.3.0-rc.3-5)下载，请将两个文件保存到同一目录，并在该目录中执行 `sha256sum -c SHA256SUMS`。GitHub 会把本地文件名中的波浪号替换为点。校验通过后，执行 `sudo dpkg -i com.davghz.deepseekharness_0.3.0.rc.3-5_iphoneos-arm64.deb` 安装下载的软件包。

<a id="usage"></a>
## 使用应用

要登录 DeepSeek，请打开侧边栏，轻点账号菜单并选择**登录**。应用会在系统浏览器（默认为 Safari）中打开授权页面。请保持 Harness 运行，以便本地主机接收回调。要停止登录，请回到 Harness 并轻点**取消**。打开其他外部 HTTPS 链接时，应用会先请求确认。

选择工作区，在**设置 → 模型**中配置服务提供商。应用将会话保存在 `/var/mobile/Library/Application Support/DeepSeekHarness/.dsh`，启动目录为同级的 `Workspace`。命令行工具 `/var/jb/usr/bin/dsh` 默认使用 `$HOME/.dsh`，可通过 `DSH_HOME` 指定其他目录。

应用在前台可以重启意外退出的主机进程，或重新加载连接中断的页面。若恢复失败，请轻点**重试**，从侧边栏重新打开会话。当应用关闭管道或退出时，主机进程随之退出。

<a id="checks"></a>
## 在设备上运行检查

在手机源码目录下以 `mobile` 身份运行以下命令。第一条命令需要已缓存的依赖归档。第二条命令用临时配置和回环地址上的模拟模型服务测试已安装的运行时，随后打开应用，检查注册信息、页面认证、内容渲染、WebSocket 连接及唯一的子进程。测试无需提供商密钥。

```sh
make test-host OFFLINE=1
make test-installed
```

确保没有任务正在运行，且工作区选择器可见，再执行 `python3 tests/app.py --lifecycle`。测试会中断主机进程，分别强制退出和终止应用，检查清理结果并重新启动。工作区旁的 `status.json` 只记录阶段、状态码、进程 ID 和就绪标志。

迁移后运行 `python3 tests/app.py --single` 检查残留的注册信息、软件包和启动脚本。在运行无根越狱 iOS 15.6.1 的 iPhone X 上，已安装的应用显示了工作区选择器，主机进程被终止后自动恢复。强制退出和正常终止应用后均未残留主机进程。安装测试加载了 93 个入口和三个插件批次，使用模拟服务完成流式响应和会话恢复，未连接真实模型服务。两次 macOS 构建均生成了 24,943,904 字节的相同归档，SHA-256 为 `87e1b7ccb34ed8b78ee243a606a6bdcfbdcb9c2de4545ffd81463edb6d8b7ab3`。

修订版 5 支持客户端在请求授权时预先打开的空白窗口。在 iPhone X 上使用临时配置轻点**登录**后，主机进入 `waiting-browser` 状态，MobileSafari 切换到前台。回到 Harness 并轻点**取消**后，登录状态变为 `cancelled`，授权地址随之清除。测试未输入凭据，也未完成登录。

修订版 4 恢复了 iOS 15 上的紧凑设置布局。打开**设置**，横滑标签栏到**远程连接**，再回到**模型**并打开**添加模型提供商**。只有标签栏应能横向滚动。在视口宽度为 375 个 CSS 像素的 iPhone X 上，对话框宽度从 327 增至 375 像素，选项区宽度从 115 增至 375 像素。配置文件按钮和关闭按钮之间有 10 像素的间距。账号卡片测试使用应用自带的样式和示例文字，未登录账号。

修订版 3 将超过 512 行的纯文本草稿恢复到同一个保留换行的文本节点中。在临时工作区粘贴较长的多行草稿，重新加载页面，检查每行文本是否仍可编辑。反复打开侧边栏、搜索会话并关闭搜索框。在 WebKit 15 上，工作区和侧边栏按钮都应留在屏幕内。

<a id="development"></a>
## 开发说明

本目录维护唯一的 iOS 移植版。它沿用 DSH Local 锁定的运行时、英文和简体中文界面、紧凑布局、WebKit 恢复机制和会话测试，整合独立版的应用标识、dpkg 注册、严格的登录检查、主机自动重启、Safari 语法检查和生命周期测试。包名和应用标识均为 `com.davghz.deepseekharness`，安装路径为 `/var/jb/Applications/DeepSeekHarness.app`。

构建脚本根据 `runtime.lock` 中的 647 条记录校验 640 个归档，适配已发布的 0.3.0-rc.3 CLI 和网页资源。它会检查 191 个客户端脚本，转换 22 个静态块和五个正则表达式字面量，在网页启动前加载特性检测脚本。WebKit 15 会忽略 `(width<=767px)` 等范围语法。构建脚本会检查并转换 20 个客户端包中的 37 条媒体查询和三处 JavaScript 媒体条件判断。严格不等式的边界向内偏移 0.02 个 CSS 像素。在不支持容器查询的浏览器中，预设标签、外观卡片、模型编辑器和任务推荐会改用视口宽度判断布局。归档缓存到仓库的 `.cache/ios/npm` 后，可用 `make -B package OFFLINE=1` 重新构建。请在同一工具链下比较校验值。Mac 和手机使用不同的 SDK 和签名工具。

只使用可信的工作区。应用具备越狱权限，缺少 iOS 进程沙箱支持。实验性 node26 运行时以单线程模式运行并访问内部加载器。交互式 PTY、Sharp 图像处理、本地 Sherpa 语音识别和 pnpm 插件管理不可用。WebKit 测试对 PDF 脚本只检查语法。
