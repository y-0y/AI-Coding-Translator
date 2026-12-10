# UI_REFACTOR_AUDIT — AI Coding Translator 全面 UI 审计报告

> 阶段：Phase 1（项目审计）  
> 目标：升级为 Apple macOS Tahoe Liquid Glass Design System（Windows & macOS 跨平台统一体验）

## 1. 技术栈与架构识别

| 维度 | 实际现状 |
| --- | --- |
| 桌面框架 | Electron 45（`electron-vite` 6 + `electron-builder` 26） |
| 前端框架 | Vue 3.5（`<script setup lang="ts">`，无外部路由，单窗口多状态视图） |
| 图标库 | `lucide-vue-next`（统一线性图标） |
| 样式组织 | 原生 CSS + CSS Custom Properties（`src/renderer/src/style.css` 基础层 + `src/renderer/src/macos.css` 默认主题覆写层） |
| 主题管理 | `src/renderer/src/appearance.ts`（`data-theme`: `macos` / `warm` / `neutral` / `blue`；`data-scheme`: `light` / `dark`；支持系统跟随、自定义颜色与字体，本地持久化于 `localStorage`） |
| 窗口与标题栏 | `src/main/index.ts`（`titleBarStyle: 'hidden'` + `titleBarOverlay`）+ `src/main/window-chrome.ts`（HEX 与高度校验）+ `src/renderer/src/title-bar.ts`（动态同步 `--titlebar-bg` / `--titlebar-fg` / `--titlebar-h` 及弹窗遮罩混色） |
| IPC 通信 | `src/preload/index.ts` 暴露类型化 `window.act`（`API_VERSION` 校验），本次 UI 重构无需修改任何 IPC 契约 |
| 保护与回滚 | 工作区无 `.git` 仓库；采用「新增独立 Design System 样式模块 + 保留 `warm`/`neutral`/`blue` 主题与全部业务逻辑」的非破坏性演进方式，不删除任何已有文件或业务功能 |

## 2. 页面与视图完整覆盖清单

| # | 页面 / 视图 / 弹窗 | 源文件 | 现存视觉痛点 | 改造优先级 | 状态 |
| --- | --- | --- | --- | --- | --- |
| 1 | 应用窗口框架与三栏布局 | `src/main/index.ts`, `App.vue`, `style.css`, `macos.css` | 传统 1px 竖线硬切分，缺少 Tahoe 悬浮岛空间层次；主进程未区分 macOS `hiddenInset` 交通灯与 Windows `titleBarOverlay` | P0 | 已完成 |
| 2 | 顶部工具栏 / 一体化标题栏 | `App.vue` (`.main-head`), `title-bar.ts` | 扁平通栏横条与正文的层次偏硬，缺少悬浮玻璃胶囊轻盈感 | P0 | 已完成 |
| 3 | 左侧导航侧栏与右键菜单 | `components/Sidebar.vue` | 实心纯蓝选中块过重抢夺阅读注意力；侧栏与画布仅靠 1px 线分割，缺乏 Primary Glass 材质层次 | P0 | 已完成 |
| 4 | Codex 用量面板 | `components/QuotaIndicator.vue` | 进度条默认灰黑偏沉闷，缺少清晰的语义渐进色彩与内嵌分组质感 | P1 | 已完成 |
| 5 | 欢迎页（Welcome View） | `App.vue` (`.welcome`) | 卡片较平，缺少 Apple 原生欢迎窗体的柔和阴影与内嵌分组层次 | P1 | 已完成 |
| 6 | 空状态 / 加载 / 断连视图 | `App.vue` (`.empty`, `.alert`) | 状态提示与警告条视觉偏生硬 | P1 | 已完成 |
| 7 | 主时间线（提问/回答/步骤/审批） | `TimelineCard.vue`, `StepGroup.vue`, `MarkdownView.vue`, `PromptImages.vue` | 提问气泡尾部伪元素在深浅切换/长文下略繁复；步骤组折叠行缺少胶囊边界；审批等待卡视觉层次可更接近 Apple Alert Sheet | P0 | 已完成 |
| 8 | 右边缘提问目录导航 | `components/TurnNav.vue` | 刻度与悬浮预览卡需统一到 Floating Glass 材质与主题强调色 | P1 | 已完成 |
| 9 | 底部双层中英输入框 | `components/Composer.vue` | 传统底部通栏贴边，缺少 Floating Glass 悬浮感；中文输入与英文审核槽区分度不够直观 | P0 | 已完成 |
| 10 | 右侧文件预览检视面板 | `components/FilePreview.vue` | 左侧硬切边框；顶部控件密度偏挤，需改为对称 Floating Inspector 风格 | P1 | 已完成 |
| 11 | 后台命令条与可缩放弹窗 | `App.vue` (`.bg-command-bar`), `BackgroundCommandsDialog.vue` | `macos.css` 未对其做专项精修，仍沿用基础样式，风格与主界面割裂 | P1 | 已完成 |
| 12 | 设置弹窗（翻译 / 外观 / 关于） | `components/SettingsDialog.vue` | 需升级至 Modal Glass、柔和激活态与更清晰的 Tahoe 分组表单与模式缩略图 | P1 | 已完成 |
| 13 | 新对话启动弹窗 | `components/NewChatDialog.vue` | 文件夹选中态为过重实心蓝块，需升级为柔和透蓝描边选中态与 Modal Glass 材质 | P1 | 已完成 |
| 14 | 图片灯箱查看器 | `PromptImages.vue` (`.image-viewer`) | 需统一遮罩模糊、关闭胶囊与图片阴影规范 | P2 | 已完成 |

## 3. 公共组件盘点与统一策略

当前项目公共 UI 原语全部通过语义化 CSS 类在 `style.css` 与 `macos.css` 中统一承载，无第三方重型 UI 库冲突：
- **基础交互控件**：`.btn`（primary / outline / secondary / ghost / icon / sm / xs）、`.input`、`.select`、`.switch`、checkbox、`.segmented` / `.agent-switch`
- **反馈与状态**：`.badge`（success / warning / info / destructive / secondary / pulse）、`.alert`（banner / destructive / switch-offer）、`.result`、`.tl-working`、`.live`（返回实时位置）
- **浮层与容器**：`.overlay`、`.dialog`、`.settings-shell`、`.ctx-menu`、`.side-filter-menu`、`.turn-card`、`.group` / `.row`
- **数据展示**：`.quota` / `.quota-bar`、`.md`（表格、代码块、引用、文件卡片 `.md-file-card`）、滚动条

## 4. 关键风险与业务保护点

1. **Windows 原生标题栏覆盖层（WCO）**：`window-chrome.ts` 要求 `window:titleBar` 传入严格 6 位 HEX 颜色，渲染层 `--titlebar-bg` 必须解析为不透明 RGB 以保持与窗口顶部无缝融合；同时保留 `-webkit-app-region: drag` 与交互元素 `no-drag`。
2. **既有测试断言约束**：
   - `tests/unit/window-chrome.test.ts`：依赖 `TITLE_BAR_HEIGHT = 52` 与 `titleBarStyle` / `parseRgb` / `composite` / `toHex`。
   - `tests/unit/settings-close.test.ts`：要求 `.settings-close` 位于 `.settings-shell` 内部且在 `.settings-nav` 之前。
   - `tests/unit/sidebar-quota.test.ts`：要求 `aria-label="Codex 用量"` 仅在 Codex 页签渲染。
3. **性能边界**：正文阅读区（`.timeline`、`.file-preview-body`）绝不使用大面积高强度 `backdrop-filter`，仅在导航侧栏、悬浮工具栏、悬浮输入框、弹窗与小型浮层克制使用 5 级 Liquid Glass。
