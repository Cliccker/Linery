# FullHouse Design System

> **克制、优雅、高效的本地优先 Markdown 创作空间。**
> 视觉气质：**纸墨人文（Paper & Ink）**——让界面退居文字之后，在长时间写作与阅读中保持呼吸感与平静专注。

---

## 1. 设计原则（Design Principles）

1. **内容即界面（Content-First）**
   - 编辑器正文占据绝对视觉中心；工具栏、边界线与元信息保持低对比、低饱和度，绝不与文字争夺注意力。
2. **纸感层次而非重阴影（Tonal Surfaces over Heavy Shadows）**
   - 通过微暖纸底、侧栏素灰与极细 `1px` 分隔线建立清晰空间层级；仅在弹出菜单与原生 `<dialog>` 上使用极轻柔的环境阴影。
3. **无感切换（Frictionless Modes）**
   - 实时渲染（WYSIWYG）与纯源码模式共享相同的阅读列宽（`68ch`）、居中节奏与纸墨配色，按 `Ctrl/Cmd + /` 切换时视线零跳跃。
4. **灵感随手可达（Ambient Inspiration）**
   - 右侧 flomo 卡片侧栏平时可完全收纳，需要引用历史闪念时一键呼出（`Ctrl/Cmd + Shift + F`），支持毫秒级中文检索与一键插入光标处。
5. **键盘优先与无障碍（Keyboard-First & Accessible）**
   - 所有核心操作均有直觉快捷键；遵守 `prefers-reduced-motion`；所有可交互元素具备清晰的 `:focus-visible` 焦点环。

---

## 2. 色彩系统（Color Tokens）

采用 CSS 原生 `color-scheme` 与语义化变量，完整支持 **日间「宣纸素墨」** 与 **夜间「夜读松烟」** 双主题（默认跟随系统，支持手动覆写并持久化）。

### 2.1 日间模式 · 宣纸素墨（Light）

| Token | Value | 用途 |
|---|---|---|
| `--bg-canvas` | `#FAF8F4` | 主写作纸面背景 |
| `--bg-sidebar` | `#F3EFE8` | 左右侧栏底色 |
| `--bg-elevated` | `#FFFFFF` | 卡片、原生弹窗、浮动工具栏 |
| `--bg-subtle` | `#ECE7DE` | 代码块底色、悬停态、标签底色 |
| `--bg-active` | `#E4DDD1` | 当前选中文件 / 激活项 |
| `--ink-primary` | `#23211E` | 主正文、标题（对比度 > 13:1） |
| `--ink-secondary` | `#666057` | 次要文本、时间戳、面包屑 |
| `--ink-muted` | `#9A9389` | 占位符、Markdown 弱化语法符号、图标默认态 |
| `--border-hairline` | `rgba(35, 33, 30, 0.08)` | 极细分隔线、卡片描边 |
| `--border-strong` | `rgba(35, 33, 30, 0.16)` | 输入框焦点外框、按钮描边 |
| `--accent` | `#9C4A3B` | 朱砂印泥：光标、激活指示、主要操作 |
| `--accent-soft` | `rgba(156, 74, 59, 0.10)` | 选中文字底色、标签激活背景 |
| `--accent-hover` | `#843B2E` | 主按钮悬停态 |
| `--sage` | `#4E6E58` | 松绿：已保存、同步成功指示 |
| `--amber` | `#A67533` | 赭黄：未保存改动、温和提示 |
| `--danger` | `#B23A32` | 危险操作（删除确认、导出失败） |

### 2.2 夜间模式 · 夜读松烟（Dark）

| Token | Value | 用途 |
|---|---|---|
| `--bg-canvas` | `#191816` | 深炭纸面（避免纯黑刺眼） |
| `--bg-sidebar` | `#141311` | 左右侧栏底色 |
| `--bg-elevated` | `#22201D` | 卡片、原生弹窗、浮动工具栏 |
| `--bg-subtle` | `#2A2724` | 代码块底色、悬停态、标签底色 |
| `--bg-active` | `#332F2B` | 当前选中文件 / 激活项 |
| `--ink-primary` | `#E7E2D8` | 温润米白主正文（对比度 > 11:1） |
| `--ink-secondary` | `#9E978C` | 次要文本、时间戳 |
| `--ink-muted` | `#6E685F` | 占位符、Markdown 弱化语法符号 |
| `--border-hairline` | `rgba(231, 226, 216, 0.08)` | 极细分隔线 |
| `--border-strong` | `rgba(231, 226, 216, 0.18)` | 焦点边框 |
| `--accent` | `#CE7E6D` | 暖朱砂强调色 |
| `--accent-soft` | `rgba(206, 126, 109, 0.14)` | 选中底色、激活背景 |
| `--accent-hover` | `#DC9181` | 主按钮悬停态 |
| `--sage` | `#74A383` | 同步成功 / 已保存 |
| `--amber` | `#D4A159` | 未保存改动 |
| `--danger` | `#D96B63` | 危险操作 |

---

## 3. 排版规范（Typography）

为中文长文与中英混排深度调优，提供 **人文衬线（Serif，默认）** 与 **现代无衬线（Sans）** 两种正文阅读字体偏好，源码与代码块统一使用等宽字体。

```css
:root {
  --font-ui: "Inter", "PingFang SC", "Microsoft YaHei UI", system-ui, sans-serif;
  --font-serif: "Newsreader", "Source Serif 4", "Noto Serif SC", "Songti SC", "STSong", Georgia, serif;
  --font-sans: "Inter", "Noto Sans SC", "PingFang SC", "Microsoft YaHei UI", system-ui, sans-serif;
  --font-mono: "JetBrains Mono", "Cascadia Code", "Fira Code", "Noto Sans Mono CJK SC", monospace;
}
```

### 3.1 正文与标题层级

| 元素 | 字号 | 字重 | 行高 | 间距与细节 |
|---|---|---|---|---|
| **H1（文章主标题）** | `1.85rem` (29.6px) | `650` | `1.32` | `margin: 0 0 1.1em`，字距 `-0.02em` |
| **H2（一级节标题）** | `1.40rem` (22.4px) | `620` | `1.38` | `margin: 1.9em 0 0.65em`，底部极细虚/实线可选 |
| **H3（二级节标题）** | `1.16rem` (18.6px) | `600` | `1.45` | `margin: 1.5em 0 0.5em` |
| **H4** | `1.02rem` (16.3px) | `600` | `1.5` | `margin: 1.25em 0 0.4em`，次墨色 |
| **Body（正文）** | `1.03rem` (16.5px) | `400` | `1.82` | `margin: 0 0 1.05em`，最佳行宽 `68ch` (`~720px`) |
| **Blockquote（引用）** | `0.98rem` | `400` | `1.75` | 左侧 `2.5px solid var(--accent)`，内边距 `0.25em 0 0.25em 1.15em`，次墨色 |
| **Inline Code** | `0.875em` | `450` | `1.4` | `--bg-subtle` 底色，`0.12em 0.38em` 圆角 `4px` |
| **Code Block** | `0.875rem` | `400` | `1.65` | `--bg-subtle` 底色、`1px solid var(--border-hairline)`、圆角 `8px` |
| **UI Label / Sidebar** | `0.8125rem` (13px) | `450` | `1.45` | 清晰紧凑、支持 `tabular-nums` |
| **Status / Meta** | `0.75rem` (12px) | `450` | `1.35` | `tabular-nums` 用于字数与时间戳 |

---

## 4. 空间结构与布局几何（Spatial Architecture）

```text
+-----------------------------------------------------------------------------+
|  Topbar (42px, 极简克制：左栏开关 | 当前文档名·未保存点 | 模式切换 | 导出 | 右栏) |
+-------------------+-------------------------------------+-------------------+
|  Left Sidebar     |                                     |  Right Sidebar    |
|  (240px, 可折叠)   |        Writing Canvas               |  (320px, 可折叠)   |
|  [文件] [大纲]     |        max-width: 720px (68ch)      |  flomo 灵感卡片    |
|                   |        居中留白、独立滚动            |  [搜索框] [同步]   |
|  - 工作区根目录    |                                     |  [标签胶囊筛选]    |
|    - chapter1.md  |   Milkdown WYSIWYG  <->  CodeMirror |  +-------------+  |
|    - notes.md     |   (Ctrl + /)                        |  | 卡片内容...  |  |
|                   |                                     |  | [引用][插入] |  |
|  [+ 新建] [打开]   |                                     |  +-------------+  |
+-------------------+-------------------------------------+-------------------+
|  StatusBar (28px): 字数/阅读时长 | 保存状态 | 字体/主题 | 实时渲染/源码 | 专注  |
+-----------------------------------------------------------------------------+
```

- **留白原则**：编辑器正文容器上下留白 `48px` ~ `96px`（底部留白 `35vh` 方便在屏幕中段舒适打字），左右最小内边距 `32px`。
- **专注模式（Focus Mode）**：隐藏左右侧栏、将顶栏与底栏透明化至悬停才浮现，让窗口化为一张纯粹的宣纸。
- **自定义滚动条**：使用标准 `scrollbar-width: thin` 与 `scrollbar-color: var(--border-strong) transparent`，并在高对比度模式下自动还原系统默认以保障无障碍。

---

## 5. 双模编辑器交互规范（Dual-Mode Editor UX）

### 5.1 实时渲染模式（Milkdown WYSIWYG）
- **所见即所得**：输入 `# `、`> `、`- `、`- [ ] `、` ``` `、`---` 即刻转换为优雅的块级元素。
- **选中浮动条（Bubble Toolbar）**：仅在选中文本时轻柔浮现（加粗、斜体、行内代码、删除线、链接），绝不在顶部常驻臃肿的 Word 风格图标栏。
- **斜杠命令（`/` Menu）**：空行输入 `/` 唤起精简块插入菜单（标题、引用、代码块、表格、分隔线、图片、公式）。
- **本地图片无缝显示**：文档中的相对图片路径在前端映射为 Tauri Asset URL 实时渲染，写入磁盘仍保留干净的相对路径。

### 5.2 纯源码模式（CodeMirror 6）
- 与实时渲染模式保持相同的 `720px` 居中阅读列宽与纸面背景。
- 语法标记（`#`、`**`、`` ` ``、`>`）使用 `--ink-muted` 弱化，正文保持 `--ink-primary`，标题适当加大字号与字重，兼顾精准控制与阅读美感。
- 内置 `Ctrl/Cmd + F` 查找替换面板，使用 Paper & Ink 配色统一风格。

### 5.3 切换与保存保障
- `Ctrl/Cmd + /` 在两种模式间即时切换；仅当实时渲染模式实际发生编辑时才回写序列化后的 Markdown，避免无意义改写原文格式。
- 自动保存：编辑停止 `1200ms` 后静默原子写入磁盘；中文 IME 组合态（`compositionstart` ~ `compositionend`）期间暂停自动保存与大纲重解析，杜绝卡顿或吞字。

---

## 6. 核心功能模块交互设计

### 6.1 Pandoc 导出弹窗（原生 `<dialog>`）
- 使用原生 HTML `<dialog>`（`showModal()`）+ `closedby="any"`（附 backdrop 点击关闭回退），天然支持 `Esc` 关闭与焦点陷阱。
- 结构紧凑克制：
  1. 目标格式网格：Word (`.docx`)、HTML (`.html`)、PDF (`.pdf`)、EPUB (`.epub`)、LaTeX (`.tex`)、RTF (`.rtf`)；
  2. 常用开关：包含目录（`--toc`）、章节编号（`--number-sections`）、HTML 内置纸墨样式；
  3. 仅在选中 PDF 时显示本地探测到的 PDF 引擎下拉框（如 `typst` / `xelatex`），若未安装则给出温和提示；
  4. 折叠式高级选项：自定义 `pandoc` 路径、Reference Docx、额外 CLI 参数；
  5. 底部环境状态提示（如 `Pandoc 3.8.3 已就绪`）与主操作「选择保存位置并导出」。

### 6.2 flomo 灵感卡片侧栏
- **视觉定位**：温润卡片流（`--bg-elevated` 底色、`1px solid var(--border-hairline)` 描边、`8px` 圆角），与主写作区自然区隔但同属纸墨色系。
- **顶部操作区**：
  - 即时搜索框（FTS5 中文子串匹配，输入即搜）；
  - 一键增量同步按钮（连接 `https://flomoapp.com/mcp`，同步中旋转并显示反馈）；
  - 更多入口：导入 flomo 导出包（`.zip` / `.html`）、配置 MCP（Token / OAuth 2.1）。
- **标签筛选区**：水平折叠/展开的精简标签胶囊（支持 `#一级/二级` 层级展示与计数）。
- **写作联动（卡片悬停操作）**：
  - **引用插入**：以 `> 卡片内容\n> — flomo · 2026-xx-xx` 插入编辑器光标处；
  - **正文插入**：将卡片干净的 Markdown 正文直接并入光标处；
  - **复制**：复制到剪贴板。

---

## 7. 快捷键地图（Keyboard Shortcuts）

| 快捷键（Windows / macOS） | 功能 |
|---|---|
| `Ctrl/Cmd + /` | 切换「实时渲染模式」与「纯源码模式」 |
| `Ctrl/Cmd + S` | 立即保存当前文档 |
| `Ctrl/Cmd + N` | 新建空白文档 |
| `Ctrl/Cmd + O` | 打开本地文件 |
| `Ctrl/Cmd + Shift + O` | 打开本地文件夹工作区 |
| `Ctrl/Cmd + P` | 快速切换工作区文件 |
| `Ctrl/Cmd + \` | 折叠/展开左侧栏（文件树 / 大纲） |
| `Ctrl/Cmd + Shift + F` | 折叠/展开右侧栏（flomo 卡片与搜索） |
| `Ctrl/Cmd + E` | 打开 Pandoc 导出弹窗 |
| `Ctrl/Cmd + Shift + J` | 切换专注模式（Focus Mode） |
| `Esc` | 关闭当前弹窗 / 退出专注模式 |

---

## 8. 动效与克制细节（Motion & Craft）

- **过渡时长**：侧栏展开/收起 `180ms cubic-bezier(0.2, 0.8, 0.2, 1)`，按钮与悬停 `120ms ease`。
- **减少动态偏好**：`@media (prefers-reduced-motion: reduce)` 下全局关闭位移动画，仅保留瞬时状态切换。
- **微交互细节**：
  - 文档未保存时，顶栏文件名旁显示一枚柔和的赭黄色 `6px` 圆点；保存完成后平滑淡出。
  - 状态栏数字使用 `font-variant-numeric: tabular-nums`，打字时字数变化不引起布局抖动。
