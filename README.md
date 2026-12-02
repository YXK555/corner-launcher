<div align="center">

<img src="desktop/renderer/assets/pig-user-transparent.png" width="88" alt="瞌睡小猪">

# 角落启动器
### 常用应用，住进桌面的一角。

一个带小动物入口的 Windows 快捷方式工具。<br>
轻点展开，拖动整理，用拼音快速找到想打开的应用。

[**下载 Windows 版**](https://github.com/YXK555/corner-launcher/releases/latest) · [使用指南](docs/usage.md) · [反馈问题](https://github.com/YXK555/corner-launcher/issues)

![平台](https://img.shields.io/badge/Windows-10%20%2F%2011%20x64-285b54?style=flat-square)
![版本](https://img.shields.io/github/v/release/YXK555/corner-launcher?style=flat-square&color=285b54)
![代码许可](https://img.shields.io/badge/Code-MIT-285b54?style=flat-square)

</div>

![展开后的启动器：小猪入口、搜索、应用图标与分组](docs/images/launcher-overview.png)

> 截图来自实际应用界面，使用独立演示布局与示例壁纸，没有包含个人桌面内容。图标和名称随你导入的快捷方式变化。

## 留在角落，随时打开

| 轻点即达 | 顺手整理 | 按习惯使用 |
| --- | --- | --- |
| 入口支持置顶，其他窗口最大化时也能唤起；支持 **Alt + K**。 | 直接拖动两两换位，高度重叠时合并分组，无需进入整理模式。 | 名称、全拼、拼音首字母和自定义简称，都能用来查找应用。 |
| 无边框图标与柔和边缘的磨砂背景，展开、收起都有动画。 | 撤销与重做保留最近 50 步，单个成员可移出分组。 | 本地保存布局，支持备份、恢复与快捷方式检查修复。 |

## 把相关应用放在一起

![系统工具分组的实际界面](docs/images/launcher-group.png)

点击分组封面进入，直接编辑组名。组内点击空白处回到主界面；右键成员可移出分组。只剩一个应用时，分组自动解散。

## 给你的角落一点个性

![右侧设置面板与图标布局](docs/images/launcher-settings.png)

七种小动物可选，还能调整入口透明度、图标大小、间距、文字、虚化强度和动画速度。设置固定在屏幕右侧。

<p align="center">
<img src="desktop/renderer/assets/pig-user-transparent.png" height="55" alt="小猪">
<img src="desktop/renderer/assets/mascot-rabbit.png" height="55" alt="兔子">
<img src="desktop/renderer/assets/mascot-cat.png" height="55" alt="猫咪">
<img src="desktop/renderer/assets/mascot-bear.png" height="55" alt="小熊">
<img src="desktop/renderer/assets/mascot-duck.png" height="55" alt="小鸭">
<img src="desktop/renderer/assets/mascot-panda.png" height="55" alt="熊猫">
<img src="desktop/renderer/assets/mascot-fox.png" height="55" alt="狐狸">
</p>

## 三步开始使用

**① 下载并启动**

适用于 **Windows 10 / 11 x64**。在 [Releases](https://github.com/YXK555/corner-launcher/releases/latest) 选择：

| 文件 | 使用方式 |
| --- | --- |
| [安装版 · EXE](https://github.com/YXK555/corner-launcher/releases/download/v0.1.0/Corner-Launcher-0.1.0-x64.exe) | 运行安装程序，可选择安装目录 |
| [免安装版 · ZIP](https://github.com/YXK555/corner-launcher/releases/download/v0.1.0/Corner-Launcher-0.1.0-x64.zip) | 完整解压后运行 `Corner Launcher.exe` |
| [SHA-256 校验文件](https://github.com/YXK555/corner-launcher/releases/download/v0.1.0/SHA256SUMS.txt) | 核对下载文件完整性 |

当前安装包尚未签名，Windows 可能显示发布者或下载信誉提示；请核对来源与校验值，无需关闭系统防护。

**② 收进常用入口**

首次启动可扫描桌面和开始菜单，勾选需要的快捷方式。以后点击 **＋** 继续添加，也支持文件、文件夹和网址。

**③ 按你的方式整理**

拖到另一图标附近，看到目标让位后松手即可交换；高度重叠、目标缩小时松手即可成组。

## 常用操作速查

| 想做什么 | 怎么操作 |
| --- | --- |
| 展开 / 收起 | 点击左上角小动物，或按 **Alt + K** |
| 搜索 | 输入名称、全拼、首字母或自定义简称 |
| 管理员启动 / 打开文件位置 | 右键应用，选择对应操作 |
| 从组中移出一个图标 | 在组内右键，选择「移出分组」 |
| 撤销 / 重做 | **Ctrl + Z** / **Ctrl + Shift + Z** |
| 返回 / 关闭面板 | 点击空白处；**Esc** 关闭当前面板或收起 |
| 备份 / 恢复布局 | 设置中导出 / 导入 JSON |
| 完全退出 | 右键系统托盘图标，选择退出 |

移除入口**不会删除原文件**。开机启动默认关闭，可在安装版设置中开启。

[阅读完整使用指南 →](docs/usage.md)

<details>
<summary><strong>使用前了解：磨砂、数据与当前边界</strong></summary>

- 磨砂使用每次展开时异步获取的屏幕内存快照，随后淡入；不写入截图文件，展开期间不持续刷新。
- 应用列表、设置和布局保存在本机。工具没有账号、遥测或云端同步；不上传应用列表、路径或屏幕内容。
- 导出的 JSON 包含快捷方式名称和路径，分享前请检查；换电脑后部分路径需要重新绑定。
- 自动修复仅采用唯一可信候选；无法确认时允许手动重新绑定。
- 当前没有自动更新器，仅提供 Windows x64 安装包。
- [版本说明](docs/release-notes.md) · [性能对照与测量限制](docs/performance-report.md)

</details>

<details>
<summary><strong>开发者：从源码运行与构建</strong></summary>

Windows x64，Node.js 24：

```powershell
npm ci
npm test
npm start
```

使用 `npm run dist` 生成安装包和 ZIP，产物位于 `release/`。GitHub Actions 会测试并构建；推送与包版本一致的 `v*` 标签后自动发布。

</details>

## 分享与反馈

喜欢这种桌面整理方式，可以把 [下载页](https://github.com/YXK555/corner-launcher/releases/latest) 分享给朋友，或点一个 **Star**。

遇到问题，请在 [Issues](https://github.com/YXK555/corner-launcher/issues) 附上 Windows 版本、启动器版本和复现步骤；截图前请遮住私人信息。

程序代码采用 [MIT](LICENSE) 许可。小猪为用户提供的素材，其余六种动物为项目制作时生成的 AI 图像；素材与第三方组件的来源及权利范围见 [素材说明](THIRD_PARTY_NOTICES.md)。

---

<div align="center">
A small Windows launcher with a floating mascot, animated groups and pinyin search.<br>
Built for a quieter desktop.
</div>
