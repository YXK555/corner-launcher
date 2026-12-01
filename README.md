# 角落启动器 · Corner Launcher

把常用应用放进桌面左上角。点击小动物或按 **Alt + K**，展开带动画的应用面板；用拖动、分组和拼音搜索整理你的 Windows 快捷方式。

[下载 Windows 版](https://github.com/YXK555/corner-launcher/releases/latest) · [版本说明](docs/release-notes.md) · [反馈问题](https://github.com/YXK555/corner-launcher/issues)

## 安装与开始使用

适用于 **Windows 10 / 11 x64**。在 Releases 下载以下任一文件：

| 文件 | 用途 |
| --- | --- |
| `Corner-Launcher-0.1.0-x64.exe` | 安装版，可选择安装目录，以当前用户安装 |
| `Corner-Launcher-0.1.0-x64.zip` | 免安装版，解压后运行 `Corner Launcher.exe` |
| `SHA256SUMS.txt` | 对照下载文件的 SHA-256 校验值 |

首版安装包尚未进行代码签名，Windows 可能显示下载信誉或发布者提示。请核对本仓库来源与校验值，自行决定是否运行；无需关闭系统防护。ZIP 中的所有文件应放在同一目录。

1. 启动后，点击左上角的 64px 小动物入口，或按 **Alt + K**。
2. 点击 **＋**，扫描当前用户与公共桌面、开始菜单中的 `.lnk` / `.url`，勾选需要导入的项目。
3. 点击图标打开应用。也可添加文件、文件夹、HTTP/HTTPS 网址，或把文件拖入展开区域。
4. 在分组内点击空白处返回主界面；主界面点击空白处收起。**Esc** 关闭当前面板或收起启动器。要完全退出，请使用系统托盘菜单。

移除一个入口只会修改启动器布局，不会删除原文件。开机启动默认关闭，可在设置中自行开启。

## 使用方式

| 操作 | 效果 |
| --- | --- |
| 输入名称、全拼、拼音首字母或搜索简称 | 搜索应用及分组内成员 |
| 直接拖动图标 | 目标让位时松开，交换位置 |
| 拖动至较高重叠，目标缩小时松开 | 合并为分组；重叠阈值可调整 |
| 点击分组封面 / 编辑组名 | 进入分组 / 重命名 |
| 右键分组成员，选择移出分组 | 回到主界面；只剩一个成员时自动解散分组 |
| 右键应用 | 查看属性、设置搜索简称、管理员启动、打开文件位置 |
| **Ctrl + Z** / **Ctrl + Shift + Z** | 撤销 / 重做布局操作，保留本次运行最近 50 步 |

管理员启动仅适用于程序或程序快捷方式，由 Windows 显示权限提示。网址不支持管理员启动和本地文件位置。搜索状态下先清空搜索，再调整排序。

设置支持七种入口图案、透明度、入口置顶、图标尺寸、间距、文字、区域虚化、动画速度和分组封面。支持导出、导入 JSON 布局备份；导入会替换当前布局，可撤销。备份中的路径属于原电脑，换电脑后可能需要重新绑定。

在 **设置 → 背景效果** 中可切换“当前磨砂”和“Windows 原生磨砂（对比）”。默认保留当前磨砂的柔和边缘和虚化强度；原生模式使用 Windows Acrylic，支持 Windows 11 22H2 及以上，带有系统色调，外观受系统透明效果设置影响。两种模式都只覆盖启动器区域，切换立即生效；原生模式不可用时自动回到当前磨砂。

## 本地数据与工作边界

- 应用列表、布局、简称和设置保存在本机。配置通过临时文件替换写入，并保留上一份有效配置作为恢复备份。
- 应用没有账号、遥测或云端同步，不上传应用列表、路径或屏幕内容。打开网址会交给默认浏览器，目标应用自身的网络行为由其决定。
- 点击后立即展开图标，默认磨砂背景使用**每次展开时异步获取的屏幕内存快照**，随后淡入，不保存为截图文件。面板展开期间快照不持续刷新，下次展开时更新。选择原生磨砂时，由 Windows 合成背景，不再请求屏幕快照。
- 快捷方式修复检查真实目标，仅在找到唯一可信候选时自动更新。目标不明确、权限不足或特殊系统快捷方式会保留状态并允许手动重新绑定，不凭名称猜测替换。
- HTTP/HTTPS `.url` 作为网址导入；Steam 等自定义协议 `.url` 保留为本地快捷方式，由 Windows 打开。特殊系统目标不一定能直接验证。
- 首版面向 Windows x64；未提供 macOS、Linux 或 Windows ARM64 安装包，也没有自动更新器。

导出的 JSON 包含你选择的快捷方式路径和名称，分享前请检查内容。

## 从源码运行和构建

在 Windows x64 上安装 Node.js 24 与 npm，然后在仓库目录执行：

```powershell
npm ci
npm test
npm start
```

生成 NSIS 安装包和 ZIP：

```powershell
npm run dist
```

产物位于 `release/`。依赖版本记录在 `package-lock.json`，运行时为 Electron；首次安装依赖与构建需要下载相应工具。

GitHub Actions 会在 `main` 提交、Pull Request 和手动触发时测试并构建 Windows 产物。推送与 `package.json` 版本一致的 `v*` 标签后，工作流会发布安装包、ZIP 和 SHA-256 校验文件。发布说明维护在 [`docs/release-notes.md`](docs/release-notes.md)。构建与发布使用独立任务，发布任务才拥有写入 Release 的权限。

## 许可与素材

本项目原创程序代码以 [MIT License](LICENSE) 发布。第三方库及图像素材的来源与范围见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。MIT 声明不代表对用户提供图像、第三方商标或其他第三方素材拥有重新授权权利。

小猪图由项目发起者提供；另外六种动物为项目制作过程中生成的 AI 图像。图像来源说明与程序代码许可证分开记录。

---

A small Windows app launcher with animated groups, drag-to-swap organization, pinyin search, and a floating mascot entry. Runs locally; Windows 10/11 x64. See Releases for unsigned installer and ZIP builds.
