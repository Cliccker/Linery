<div align="center">

<img src="public/icon.png" width="84" alt="FullHouse" />

# FullHouse

**一款克制、优雅、高效的本地优先 Markdown 编辑器**

基于 **Rust + Tauri v2 + React + TypeScript** 构建，融合「纸墨人文（Paper & Ink）」设计体系、双模 Markdown 编辑、Pandoc 多格式导出与 flomo 卡片笔记检索同步。

[![Release](https://img.shields.io/github/v/release/Cliccker/FullHouse?color=9C4A3B)](https://github.com/Cliccker/FullHouse/releases)
[![Rust](https://img.shields.io/badge/Rust-1.80%2B-orange?logo=rust)](https://www.rust-lang.org/)
[![Tauri](https://img.shields.io/badge/Tauri-v2-24C8DB?logo=tauri)](https://v2.tauri.app/)
[![React](https://img.shields.io/badge/React-19-61DAFB?logo=react)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6?logo=typescript)](https://www.typescriptlang.org/)
[![License: MIT](https://img.shields.io/badge/License-MIT-4E6E58.svg)](LICENSE)

</div>

---

## 核心特性

- **纸墨人文（Paper & Ink）克制美学**
  - 完整规范见 [Design.md](Design.md)。内置日间「宣纸素墨」与夜间「夜读松烟」双主题（默认跟随系统并支持手动切换）、人文衬线 / 现代无衬线字体切换，以及一键专注写作模式（`Ctrl/Cmd + Shift + J`）。
- **双模无缝 Markdown 编辑器**
  - **实时渲染模式**：基于 [Milkdown v7](https://milkdown.dev/)（ProseMirror + Remark），提供 Typora 风格的所见即所得块级编辑、`/` 斜杠插入菜单、选中浮动格式条、GFM 表格、任务列表、代码块语法高亮、LaTeX 公式、本地相对图片实时渲染以及中文 IME 组合态防护。
  - **纯源码模式**：基于 [CodeMirror 6](https://codemirror.net/)，纸墨语法弱化高亮 + 内置查找替换（`Ctrl/Cmd + F`）。
  - 按 `Ctrl/Cmd + /` 在两种模式间瞬时切换，保持相同 `68ch` 居中阅读列宽与零格式漂移。
- **本地文件夹工作区与防冲突保存**
  - 直接打开任意本地目录作为工作区（不锁定数据格式），支持顶栏与子文件夹一键新建 `.md` 文档、文档树管理、实时标题大纲跳转、`Ctrl/Cmd + P` 快速文件切换。
  - 已打开的本地文件支持 **1.2 秒防抖自动保存** 与原子文件写入防丢稿；内置**外部更改检测与乐观锁冲突保护**——本地无未保存改动时自动同步外部修改，存在冲突时暂停自动保存并提供「重新加载外部版本 / 保留并覆盖 / 另存为副本」三选一处理。
- **Pandoc 多格式导出**
  - 自动探测本机 `pandoc` 与 PDF 引擎（`typst` / `xelatex` / `lualatex` / `weasyprint` / `wkhtmltopdf`）。
  - 支持导出 **Word (`.docx`)**、**内嵌纸墨阅读样式的独立 HTML (`.html`)**、**PDF (`.pdf`)**、**EPUB (`.epub`)**、**LaTeX (`.tex`)** 与 **RTF (`.rtf`)**，自动处理文档相对图片资源路径。
- **flomo 卡片笔记深度接入**
  - **本地全文数据库**：解析 flomo 导出的 `.zip` / `.html` 文件及 `file/` 附件，构建本地 **SQLite + FTS5（trigram 分词）** 数据库，毫秒级中英文检索与层级标签筛选。
  - **Remote MCP 增量同步**：内置 Rust **MCP Streamable HTTP** 客户端对接 `https://flomoapp.com/mcp`，同时支持 **OAuth 2.1 + PKCE（含 Refresh Token 自动刷新与系统原生凭据库安全存储）** 与 **Bearer Token** 连接，支持基于水位线与内容指纹去重的增量更新，以及云端已删笔记核对清理。
  - **写作联动**：右侧「flomo 灵感卡片」侧栏（`Ctrl/Cmd + Shift + F`）支持一键将历史闪念以引用块或纯 Markdown 插入当前文章光标处。

---

## 架构概览

```text
FullHouse/
├── Design.md                 # 纸墨人文设计规范（色彩、排版、布局、交互）
├── src/                      # React 19 + TypeScript + Tailwind v4 前端
│   ├── components/
│   │   ├── Editor/           # Milkdown 实时渲染 + CodeMirror 6 源码双模编辑器
│   │   ├── Sidebar/          # 本地工作区文档树与大纲导航
│   │   ├── Export/           # Pandoc 多格式导出弹窗
│   │   └── Flomo/            # flomo 灵感卡片侧栏与 MCP 设置弹窗
│   ├── stores/               # Zustand 应用状态管理
│   └── styles/               # Paper & Ink CSS Tokens & 主题覆写
└── src-tauri/                # Rust + Tauri v2 桌面核心
    └── src/
        ├── workspace.rs      # 工作区扫描、原子写入、文件系统监听
        ├── pandoc.rs         # Pandoc 环境探测与多格式导出执行器
        └── flomo/
            ├── db.rs         # SQLite + FTS5 trigram 全文索引与跨源去重
            ├── importer.rs   # flomo ZIP / HTML 解析与附件持久化
            ├── mcp_client.rs # MCP Streamable HTTP 客户端 + OAuth 2.1 PKCE
            └── sync.rs       # 增量拉取同步与云端已删笔记核对清理
```

---

## 快捷键一览

| 快捷键（Windows / macOS） | 功能 |
|---|---|
| `Ctrl/Cmd + /` | 切换「实时渲染模式」与「纯源码模式」 |
| `Ctrl/Cmd + S` | 保存当前文档 |
| `Ctrl/Cmd + N` | 新建空白文档 |
| `Ctrl/Cmd + O` | 打开单个 Markdown 文件 |
| `Ctrl/Cmd + Shift + O` | 打开本地文件夹工作区 |
| `Ctrl/Cmd + P` | 快速切换工作区文件 |
| `Ctrl/Cmd + \` | 折叠 / 展开左侧栏（文档树 / 大纲） |
| `Ctrl/Cmd + Shift + F` | 折叠 / 展开右侧栏（flomo 灵感卡片） |
| `Ctrl/Cmd + E` | 打开 Pandoc 导出弹窗 |
| `Ctrl/Cmd + Shift + J` | 切换专注写作模式（`Esc` 退出） |

---

## 快速开始

### 环境要求

- **Rust**（稳定版，建议 1.80+）
- **Node.js** 20+ 与 **pnpm** 9+
- **Pandoc**（可选，用于多格式文档导出；PDF 导出另需 `typst` 或 `xelatex`）

### 本地开发

```bash
# 1. 克隆仓库
git clone https://github.com/Cliccker/FullHouse.git
cd FullHouse

# 2. 安装前端依赖
pnpm install

# 3. 启动 Tauri 桌面端开发模式
pnpm tauri dev
```

### 测试与打包

```bash
# 运行 Rust 后端单元测试与集成测试
cd src-tauri && cargo test

# 构建前端并打包桌面端安装包（NSIS / MSI）
pnpm tauri build
```

### 下载与自动发布

可直接前往 [GitHub Releases](https://github.com/Cliccker/FullHouse/releases) 下载对应平台的安装包（Windows NSIS/MSI、macOS DMG、Linux AppImage/DEB）或 Windows 绿色便携版（`*_portable.zip`）。

推送符合 `v*` 规则的版本标签（如 `git tag v0.1.0 && git push origin v0.1.0`）将自动触发 GitHub Actions 构建并发布对应版本。

> **便携模式说明**：将编译产物 `FullHouse.exe` 复制到任意目录并在同级新建 `data/` 文件夹，应用启动后会自动将 SQLite 数据库与 flomo 附件保存在 `data/` 目录内，实现免安装绿色便携使用。

---

## License

本项目基于 [MIT License](LICENSE) 开源。
