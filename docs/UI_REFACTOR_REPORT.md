# UI_REFACTOR_REPORT — Apple macOS Tahoe Liquid Glass 全面重构交付报告

> 完成日期：2026-11-19  
> 重构范围：全局 Design System、Windows/macOS 跨平台窗口适配、全部公共组件与 14 个业务页面/弹窗视图

## 1. 原有 UI 存在的问题

1. **空间层次平面化**：旧版 `macos.css` 沿用传统 Sonoma 时期 `1px` 满高硬切线分割侧栏、时间线和右侧预览，缺乏现代桌面应用的悬浮纵深感。
2. **视觉噪音与选中态过重**：侧栏选中项、设置导航与新对话文件夹选中态采用大面积实心纯蓝，分散阅读焦点；传统 iMessage 气泡尾部伪元素在多行/深浅切换下略显繁复。
3. **跨平台窗口缺失分支**：`src/main/index.ts` 无条件启用 Windows 专用 `titleBarOverlay`，未对 macOS 原生 `hiddenInset` 交通灯、`vibrancy` 及标题栏安全区做区分。
4. **覆盖不完整**：后台命令栏与可缩放弹窗（`BackgroundCommandsDialog.vue`）此前未在 `macos.css` 中做专项统一，与主界面视觉割裂。
5. **Token 组织分散**：设计变量、材质层级与具体组件样式耦合在单一文件内，缺少 `backdrop-filter` 不可用时的显式降级回退。

## 2. 新设计系统的实现方式

- **全局 Design Tokens（`src/renderer/src/styles/tokens.css`）**：统一管理 Light / Dark 双色板、字体栈（macOS SF Pro / Windows Segoe UI Variable / 中文系统字体 / 等宽代码字体）、圆角阶梯、间距、缓动曲线与 5 级 Liquid Glass 变量，并提供 `@supports not (backdrop-filter)` 实色回退。
- **材质与跨平台层（`src/renderer/src/styles/materials.css`）**：定义 Primary / Secondary / Floating / Modal / Subtle 五级玻璃材质规范，并针对 `data-platform="darwin"`（左侧交通灯安全区）与 `data-platform="win32"`（右侧 WCO 按钮安全区）做精细避让。
- **Apple macOS Tahoe 完整主题（`src/renderer/src/macos.css`）**：
  - 窗体底层采用柔和微光承托面（`--tahoe-shell-bg`），三栏重构为 `15px` 圆角悬浮岛（左侧 Primary Glass 导航岛、中间 100% 实色高可读时间线画布、右侧 Primary Glass 文件检视岛）。
  - 顶部工具栏采用 Secondary Glass，底部输入框采用 Floating Glass + 内嵌圆角英文译文审核槽，弹窗采用 Modal Glass + 背景虚化。
  - 所有组件均遵守 `prefers-reduced-motion` 与高对比度可读性要求。
- **主进程与平台初始化（`src/main/index.ts`、`src/renderer/src/appearance.ts`、`src/renderer/src/main.ts`）**：
  - 主进程按 `process.platform === 'darwin'` 自动切换 `hiddenInset + trafficLightPosition + vibrancy`（macOS）与 `hidden + titleBarOverlay`（Windows），并更新首次绘制背景色对齐 Tahoe 浅/深窗体底色。
  - 渲染进程启动时自动注入 `data-platform`，无需改动 `preload` 与 `API_VERSION`。
  - `SettingsDialog.vue` 主题标签同步更新为 `macOS Tahoe（液态玻璃）`，完全兼容既有用户设置及 `warm` / `neutral` / `blue` 主题。

## 3. 改造页面与组件清单

- **全部 14 项业务视图已覆盖**：窗口三栏框架、顶部一体化标题栏、左侧导航与右键/筛选菜单、Codex 用量卡片、欢迎页、空状态与警报条、时间线卡片（提问气泡/Agent 正文/表格/英文原文折叠/步骤胶囊/审批高亮卡）、右边缘提问目录、底部悬浮双层输入框、右侧文件预览岛、后台命令条与可缩放弹窗、设置弹窗（翻译/外观/关于）、新对话弹窗、图片灯箱。
- **全部公共原语已统一**：Button、Input、Textarea、Select、Switch、Checkbox、Segmented Control、Badge、Alert、Dialog/Modal、Context Menu、Popover、Progress、Scrollbar、Empty State。

## 4. 跨平台适配与测试验证情况

### 4.1 离线自动化测试与构建（已实测通过）
- `npm run typecheck`（`vue-tsc` + `tsc`）：**0 错误通过**
- `npm test`（Vitest 离线测试套件）：**49 个测试文件、262 项测试全部通过**（含 `window-chrome.test.ts`、`settings-close.test.ts`、`sidebar-quota.test.ts` 等；8 个真实 CLI e2e 套件按规范默认跳过）
- `npm run build`（`electron-vite build`）：**main / preload / renderer 全部构建成功**

- **真实编译产物视觉渲染验收（Windows Chromium 2x Retina 实拍，已逐图核验）**：
对 `out/renderer/` 编译后的真实生产包在 1440×900 @ 2x 下完成 6 组关键视图渲染截图与肉眼检查，零控制台报错、零布局错位：
1. **浅色主工作台（含无缝标题栏 + 右侧 `protector.ts` 预览岛 + 审批卡片 + Markdown 表格 + Codex 额度）**：通过
2. **深色主工作台（Obsidian Tahoe Glass）**：通过
3. **浅色欢迎空白页（居中 Tahoe Hero + 状态胶囊 + 液态玻璃快捷卡 + 单行最近会话列表）**：通过
4. **深色欢迎空白页（氛围光晕 + 玻璃卡片层次）**：通过
5. **设置弹窗（外观页与 Tahoe 模式缩略图）**：通过
6. **深色新对话弹窗**：通过

### 4.3 未验证事项（如实标注，未虚构）
- **macOS 真机运行验证**：当前环境为 Windows，无法真机运行 macOS Electron 客户端；macOS 下的 `hiddenInset` 红黄绿交通灯位置、`vibrancy: 'under-window'` 与触控板惯性滚动已按 Electron 官方规范编写，待在 macOS 机器上实机目视确认。
- **真实 CLI 端到端（`ACT_REAL_CLI=1`）与 NSIS 安装包（`npm run dist`）**：本轮仅涉及 UI 样式与窗口外观配置，未消耗用户真实 Codex / Claude 额度跑真机 e2e，也未重新打包安装程序（需要时可随时执行 `npm run dist`）。
- **其他非默认主题回归截图**：`warm` / `neutral` / `blue` 主题保持原有 `style.css` 规则未改动，仅通过自动化测试与代码审查确认隔离，未逐一截图。

## 5. 已知限制与后续建议

- Windows 10/11 原生 `titleBarOverlay` 按钮区域仅支持 6 位不透明 HEX 底色（不支持半透明），因此顶栏与窗口壳层颜色采用高匹配实色值平滑过渡。
- 如需立即体验新版桌面软件，可在 `AI-Coding-Translator/` 目录运行 `npm run dev`（开发预览）或 `npm run dist`（重新生成桌面安装包覆盖安装）。
