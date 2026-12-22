# Agent.md — Linery 编程边界与工程规范

本文档定义在 **Linery**（Rust + Tauri v2 + React 19 + TypeScript）项目中进行代码编写、重构与功能扩展时必须遵守的**工程边界、架构约束与验证标准**。视觉与交互规范请同步遵循 [Design.md](Design.md)。

---

## 1. 项目定位与核心原则

- **定位**：**轻盈的创意写作工具**（本地优先 Markdown 桌面应用）。
- **命名边界**：产品统一命名 **Linery**，不引入中文产品别名。
- **版本单一真相**：发布升级版本号时，必须同步更新以下 4 处文件，并在 `CHANGELOG.md` 中补充对应版本变更说明：
  1. `package.json` (`version`)
  2. `src-tauri/Cargo.toml` (`package.version`)
  3. `src-tauri/tauri.conf.json` (`version`)
  4. `src/lib/appInfo.ts` (`APP_VERSION`)
  5. `CHANGELOG.md`（按 `## [x.y.z] - YYYY-MM-DD` 格式编写当前版本更新日志）

---

## 2. 技术栈与依赖边界

| 层级 | 选定技术 | 禁止 / 约束 |
|---|---|---|
| 桌面运行时 | Rust + Tauri v2 (`protocol-asset`, `plugin-dialog`, `plugin-opener`) | 禁止引入 Electron 或重量级常驻后台服务 |
| 前端框架 | React 19 + TypeScript (strict) + Vite + Tailwind CSS v4 + Zustand | 禁止关闭 `strict` 或引入冗余状态管理库 |
| 实时渲染编辑器 | `@milkdown/crepe` + `@milkdown/kit` | **严禁**单独安装 `prosemirror-*` npm 包（必须统一从 `@milkdown/kit/prose/*` 导入，避免多实例冲突） |
| 源码编辑器 | CodeMirror 6 (`@codemirror/*`) | 保持与 Milkdown 共享单一 Markdown 字符串状态源 |
| 本地数据库 | Rust `rusqlite` (`bundled` SQLite + FTS5 `trigram`) | 禁止引入外置数据库进程；中文短词（1-2 字）必须保留 `LIKE` 回退 |
| 凭据存储 | `keyring`（必须启用 `windows-native` / `apple-native` / `sync-secret-service`） | 禁止使用内存 mock 存储；写入后必须做回读校验并保留 SQLite 受限兜底 |

---

## 3. 前后端职责边界（Frontend vs Rust Core）

### Rust 后端 (`src-tauri/src/`) 负责：
- 所有本地文件系统操作（工作区扫描、原子写入、外部变动监听、冲突时间戳校验）；
- 所有外部 CLI 进程调用（Pandoc 探测与多格式导出，阻塞操作放 `spawn_blocking`）；
- SQLite 数据库迁移、FTS5 检索与事务写入；
- 所有第三方网络请求、OAuth 2.1 + PKCE 授权与远程 MCP Streamable HTTP 通信；
- 系统原生凭据库读写。

### 前端 (`src/`) 负责：
- 纸墨主题 UI 渲染、双模编辑器体验、状态协调与插件插槽渲染；
- 通过 `src/lib/tauri.ts` 的强类型 `api.*` 封装调用 Rust Tauri Commands。

### 明确禁止：
- **禁止**在前端直接绕过 Rust 发起第三方 OAuth / MCP 请求或直接操作敏感凭据；
- **禁止**在 Rust Tauri command 中使用 `.unwrap()` / `.expect()` 处理用户输入、IO 或网络结果（必须统一返回 `AppResult<T>` / `AppError`，向前端序列化 `{ code, message }`）；
- **禁止**在 `src-tauri` 中硬编码开发机绝对路径。

---

## 4. 数据安全、便携模式与防冲突边界

1. **原子写入与外部冲突乐观锁**：
   - 保存已打开的本地文件**必须**调用 `write_document_checked`，采用「同目录临时文件 + 原子替换」并校验 `expected_modified_ms`；
   - 当磁盘文件已被外部程序修改且本地存在未保存改动时，**必须**返回 `CONFLICT` 并暂停自动保存，由用户明确选择「重新加载 / 强制覆盖 / 另存为副本」——**严禁**静默覆盖用户文稿。
2. **便携模式契约（Portable Mode）**：
   - 应用启动时若检测到可执行文件同级存在 `data/` 目录，SQLite 数据库与插件附件目录**必须**落入该 `data/` 目录；否则使用系统标准 `app_data_dir()`。
   - 新增任何本地持久化文件必须基于 `app_data` 派生路径，不得破坏便携性。
3. **敏感信息边界**：
   - 任何 Token、Refresh Token、OAuth Secret **严禁**打印至 stdout/tracing 日志或提交进 Git 仓库。

---

## 5. 插件架构边界（Plugin System Boundary）

- **核心纯洁性**：核心层（`src/App.tsx`、`src/components/Topbar.tsx`、`src/components/Editor/*`、`src/components/Settings/SettingsModal.tsx`）**严禁**直接 `import` 任何具体插件目录（如 `src/plugins/flomo/*`），只能通过 `src/plugins/types.ts` 与 `src/plugins/registry.ts` 进行解耦装配。
- **插件封装规范**：
  - 所有第三方知识库、卡片笔记、云同步或扩展能力必须位于 `src/plugins/<plugin-id>/` 并实现 `LineryPlugin` 接口；
  - 新插件默认 `defaultEnabled: false`，启停状态持久化至 SQLite `app_settings`（键名 `plugin.<id>.enabled`）；
  - 插件停用时，必须自动关闭其侧栏与弹窗，且不渲染顶栏按钮、不拦截编辑器右键菜单、不触发其专属快捷键。

---

## 6. 编辑器与现代 Web 平台边界

1. **中文 IME 安全**：Milkdown 实时渲染、大纲解析与自动保存必须尊重 `compositionstart` / `compositionend`，严禁在中文输入法组合态期间触发破坏光标的同步更新。
2. **原生 Web 能力优先**（遵循 Modern Web Guidance）：
   - 模态弹窗一律使用原生 `<dialog className="ln-dialog">` + `showModal()` + `closedby="any"`（保留指针回退），**禁止**手写 `div` 伪遮罩或手动添加冗余 `role="dialog"` / `aria-modal`；
   - 主题切换通过 `<meta name="color-scheme">` + CSS `:root:has(...)` + `light-dark()` 实现，禁止依赖 JS `.dark` 类做唯一色彩分支；
   - 自定义滚动条优先使用标准 `scrollbar-width` / `scrollbar-color`，`::-webkit-scrollbar` 仅放在 `@supports not (scrollbar-color: auto)` 回退块内。
3. **右键菜单边界**：`EditorContainer` 仅在已启用插件确实提供了当前上下文操作项时才拦截 `onContextMenu`；否则放行系统原生右键菜单。
4. **界面文案边界（Copywriting）**：所有前端 UI 文案与 Rust 返回给用户的错误提示必须遵守 [Design.md](Design.md) 第 9 节「界面文案边界」五项原则：
   - **词汇统一**：同类对象用词统一，入口文案与二级页/弹窗 Title 保持一致；
   - **语法正确**：统计文案用「数字 + 单位 + 动词/名词」，操作文案用「动词 + 名词」；
   - **文案精炼**：语句简明书面，避免口语化；
   - **通俗易懂**：报错必须说明原因，避免暴露研发术语或原始英文错误前缀；
   - **语言友好**：不使用敬称「您」和性别歧义代词，默认状态避免「不要 / 不能 / 请勿」，避免过于绝对的表述。

---

## 7. 测试、构建与 Git 提交边界

### 强制验证门禁（提交前必跑）
- **改动 Rust 代码后**：运行 `cd src-tauri && cargo test`（全部测试通过）与 `cargo check`（零报错）。
- **改动前端代码后**：运行 `pnpm build`（即 `tsc && vite build`，严格模式 0 报错）。
- **测试隔离原则**：所有单元测试与集成测试必须可离线独立运行（使用 `tempfile`、内存 SQLite 与本地 Mock HTTP Server），**严禁**依赖真实用户账号或公网凭据。

### Git 与发布边界
- `.gitignore` 必须保持排除 `node_modules/`、`dist/`、`release/`、`src-tauri/target/`，**严禁**将编译产物或本地数据库提交至仓库。
- **每次发布必须更新 `CHANGELOG.md`**：在推送 `v*` 标签前，必须在 `CHANGELOG.md` 顶部补充对应版本的 `## [x.y.z] - YYYY-MM-DD` 更新说明（包含新增功能、体验优化、问题修复等）；`.github/workflows/release.yml` 会通过 `scripts/extract-changelog.mjs` 自动提取该段内容作为 GitHub Release 正文与应用内更新说明。
- 正式发布统一通过推送 `v*` 标签触发 `.github/workflows/release.yml` 自动构建各平台安装包及 Windows 绿色便携版 ZIP。
