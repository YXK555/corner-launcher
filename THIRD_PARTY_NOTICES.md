# 第三方组件与素材说明

仓库根目录的 MIT 许可证适用于本项目原创程序代码和文档。第三方组件继续受其各自许可证约束；图像来源说明不等同于第三方著作权转让或再授权。

## pinyin-pro 3.18.2

- 项目：<https://github.com/zh-lx/pinyin-pro>
- 作者：zh-lx，Copyright (c) 2022-present zh-lx
- 许可：MIT
- 内置文件：`desktop/renderer/assets/pinyin-pro-3.18.2.js`
- 完整许可证：[`desktop/renderer/assets/pinyin-pro-LICENSE.txt`](desktop/renderer/assets/pinyin-pro-LICENSE.txt)

此库在本地生成中文全拼及首字母搜索索引，无需在线拼音服务。

## Electron 与构建工具

Electron 由 Electron contributors 与 GitHub Inc. 等贡献，采用 MIT 许可；其随附的 Chromium、Node.js 和其他组件有各自许可证。发布包保留 Electron 的 `LICENSE.electron.txt` 与 `LICENSES.chromium.html` 等随附声明。复制、修改或重新分发二进制包时请保留这些文件。

构建使用 [electron-builder](https://github.com/electron-userland/electron-builder)，其许可证为 MIT，Copyright (c) 2015 Loopline Systems。开发与构建依赖的精确版本记录于 `package-lock.json`，各依赖的完整许可随 npm 包提供。

## 入口图像

| 文件 | 来源与范围 |
| --- | --- |
| `pig-user-transparent.png` | 由项目发起者提供并用于该项目。其上游作者和原始许可尚未核实；不纳入本项目 MIT 代码许可，也不对其单独再分发或商用权利作保证。 |
| `mascot-rabbit.png`、`mascot-cat.png`、`mascot-bear.png`、`mascot-duck.png`、`mascot-panda.png`、`mascot-fox.png` | 为本项目制作的 AI 生成图像。此处记录来源，不对生成图像的独占著作权或第三方权利作保证；不将其作为第三方品牌授权。 |

上述文件位于 `desktop/renderer/assets/`。用于应用图标的衍生素材继承其来源说明。需要单独使用图像时，应自行核实相应权利；可在 [Issues](https://github.com/YXK555/corner-launcher/issues) 联系维护者补充来源或提出替换请求。

## 用户应用图标及名称

启动器从用户选择的本地快捷方式、可执行文件或系统图标中读取应用图标。相关名称、商标和图标属于各自权利人；本项目不主张所有权，也不附带用户的应用列表、个人路径或扫描结果。
