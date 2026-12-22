<div align="center">

<img src="public/icon.png" width="84" alt="Linery" />

# Linery

**轻盈的创意写作工具**

我们认为，在创意写作的过程中工具应该回归其本质。

[![Release](https://img.shields.io/github/v/release/Cliccker/Linery?color=9C4A3B)](https://github.com/Cliccker/Linery/releases)
[![License: MIT](https://img.shields.io/badge/License-MIT-4E6E58.svg)](LICENSE)

</div>

---

## 为什么用 Linery

- **把界面还给文字**
  采用纸墨配色，内置日间「宣纸素墨」与夜间「夜读松烟」双主题，支持人文衬线与现代无衬线字体切换。界面精简掉常驻的繁杂按钮栏，支持一键进入专注模式，也可以对照正文实时调节行距与页宽，让长时间写作保持轻松专注。

- **所见即所得，也保留源码掌控**
  日常写作可以在实时渲染模式下直接输入，空行输入 `/` 快速插入标题、引用、列表、表格、代码块、公式与本地图片，选中文字时轻柔浮现格式条。需要精细调整结构时，按 `Ctrl/Cmd + /` 即可切换至纯源码模式，两种模式保持一致的阅读列宽与节奏。

- **文档始终属于你**
  直接打开电脑上的任意文件夹作为工作区，读写通用 Markdown 文件，没有私有格式锁定。支持实时大纲跳转、快速切换文档与自动保存；当文档在外部被其他程序改动时，会主动提示并提供「加载外部版本」「覆盖外部文件」「另存为副本」三种选择，避免内容被静默覆盖。

- **写完即可交付多种格式**
  配合 Pandoc，一键将文档导出为 **Word（`.docx`）**、自带纸墨阅读样式的**独立网页（`.html`）**、**PDF（`.pdf`）**、**EPUB 电子书（`.epub`）**、**LaTeX（`.tex`）** 与 **RTF 富文本（`.rtf`）**，并自动处理文档中的本地图片路径。

---

## 插件

默认界面纯净克制，只保留写作本身。如有更多创作需求，可在「设置 → 插件」中按需开启，所有插件的本地数据均支持统一查看与清理。

### flomo 笔记插件
连接 flomo，将你日常记录的零散灵感无缝融入创作工作流。
- 写作时随时检索历史卡片，一键引用或插入正文；
- 选中正文段落可右键直发 flomo，也支持在侧栏直接编辑卡片内容与 `#标签`；
- 支持离线导入导出包，或配置云端同步保持灵感实时更新。

> 注：笔记云端同步功能需要 **flomo 会员**（本地导入导出包不受限制）。

### 语音转文字插件
将你的录音或音视频素材直接转为带标点的 Markdown 文稿，轻松把口述、访谈与现场记录沉淀为写作素材。
- **完全离线部署**：语音识别模型与推理引擎均部署在本机，音视频文件与转写数据全程留存在本地，不上传任何云端服务器；
- **多场景声音优化**：内置「标准清晰」「现场演出」「嘈杂/远场」等识别模式，支持自然分段与带时间戳两种排版；
- **无缝衔接写作**：转写结果支持实时预览与微调，完成后可一键插入当前文档或新建独立文稿。

---

## 下载与安装

前往 [GitHub Releases](https://github.com/Cliccker/Linery/releases) 下载对应版本：

- **Windows**：提供安装程序（`.exe` / `.msi`）与免安装绿色便携版（`*_portable.zip`），默认使用简体中文安装与界面。
- **macOS**：提供 `.dmg` 安装包。
- **Linux**：提供 `.AppImage` 与 `.deb` 安装包。

> **便携模式说明**：解压 Windows 绿色便携版后直接运行 `Linery.exe` 即可使用；或将 `Linery.exe` 与同级 `data/` 文件夹放在一起，个人数据与插件附件会集中保存在 `data/` 中，方便随身携带。

> **多格式导出说明**：导出功能需要本机已安装 [Pandoc](https://pandoc.org/)（也可在「设置 → Pandoc 导出」中指定程序路径）；如需直接导出 PDF，还需安装本地 PDF 排版引擎（如 Typst 或 XeLaTeX）。

> **macOS 首次打开提示「已损坏」或「无法验证开发者」**：由于安装包尚未经过 Apple 公证，将 `Linery.app` 拖入「应用程序」后，在终端执行一次：
> ```bash
> xattr -cr /Applications/Linery.app
> ```
> 如果下载的是 v0.3.1 及更早版本，还需补充执行一次：
> ```bash
> codesign --force --deep --sign - /Applications/Linery.app
> ```

---

## 常用快捷键

| 快捷键（Windows / macOS） | 功能 |
|---|---|
| `Ctrl/Cmd + ,` | 打开设置 |
| `Ctrl/Cmd + /` | 切换编辑模式（实时渲染 / 纯源码） |
| `Ctrl/Cmd + S` | 保存文档 |
| `Ctrl/Cmd + Shift + S` | 另存为文档 |
| `Ctrl/Cmd + N` | 新建文档 |
| `Ctrl/Cmd + O` | 打开文档 |
| `Ctrl/Cmd + Shift + O` | 打开工作区 |
| `Ctrl/Cmd + P` | 切换文档 |
| `Ctrl/Cmd + \` | 切换左侧栏（文档 / 大纲） |
| `Ctrl/Cmd + E` | 导出文档 |
| `Ctrl/Cmd + Shift + J` | 切换专注模式（`Esc` 退出） |
| `Ctrl/Cmd + Shift + F` | 切换 flomo 侧栏（启用插件时） |

---

## 参与贡献与从源码构建

Linery 以开源方式持续演进。设计规范见 [Design.md](Design.md)，工程约定见 [Agent.md](Agent.md)。

<details>
<summary>展开查看本地构建步骤</summary>

### 环境要求

- **Rust**（稳定版，建议 1.80+）
- **Node.js** 20+ 与 **pnpm** 9+
- **Pandoc**（可选，用于多格式导出；PDF 导出另需 `typst` 或 `xelatex`）

### 本地开发

```bash
git clone https://github.com/Cliccker/Linery.git
cd Linery
pnpm install
pnpm tauri dev
```

### 测试与打包

```bash
# 运行后端测试
cd src-tauri && cargo test

# 构建前端并打包桌面端安装包
pnpm tauri build
```

</details>

---

## License

本项目基于 [MIT License](LICENSE) 开源。
