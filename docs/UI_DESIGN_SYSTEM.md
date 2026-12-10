# UI_DESIGN_SYSTEM — Apple macOS Tahoe Liquid Glass Design System

> 阶段：Phase 2（设计系统建立）  
> 适用范围：AI Coding Translator 全应用（Windows & macOS 双平台）

## 1. 设计原则

1. **有节制的 Liquid Glass 分层**：仅对导航框架、悬浮工具栏、悬浮输入区、弹窗和轻浮层应用半透明模糊与镜面高光；长文阅读画布（时间线、文件预览正文）保持 **100% 实色不透明**，保证文字对比度与 60fps 滚动流畅度。
2. **悬浮岛空间架构（Tahoe Floating Islands）**：以柔和窗体底板承托三个圆角功能岛（左侧导航岛、中间阅读画布、右侧检视面板），通过留白、圆角与细腻边缘高光替代生硬的 `1px` 满高分割线。
3. **强调色克制原则**：Apple 蓝仅用于激活状态、主操作按钮、链接与焦点环；运行状态（翡翠绿）、审批等待（琥珀色）、失败异常（柔和红）语义清晰且低饱和不刺眼。
4. **渐进降级与无障碍**：全面支持 `prefers-reduced-motion: reduce`、键盘 `:focus-visible` 焦点环以及不支持 `backdrop-filter` 时的实色回退。

## 2. 样式模块结构

```text
src/renderer/src/
  styles/
    tokens.css      # 全局 Design Tokens（色彩、字阶、间距、圆角、阴影、动效、5 级玻璃变量、降级回退）
    materials.css   # Liquid Glass 材质规范、跨平台标题栏与滚动条适配
  style.css         # 基础结构布局与多主题兜底（warm / neutral / blue）
  macos.css         # Apple macOS Tahoe Liquid Glass 完整主题实现（默认主题）
```

## 3. Design Tokens 规范

### 3.1 色彩系统（Light / Dark 双模式）

| Token | Light Mode（Porcelain Tahoe） | Dark Mode（Obsidian Tahoe） | 用途 |
| --- | --- | --- | --- |
| `--tahoe-shell` | `#edf0f6`（带极柔和冷暖环境漫反射） | `#111318`（带极微弱深空氛围漫反射） | 窗体底层承托面 |
| `--tahoe-canvas` | `#ffffff` | `#16181e` | 实色阅读画布（时间线） |
| `--tahoe-text-1` | `#1d1d1f` | `#f5f5f7` | 主要正文与标题 |
| `--tahoe-text-2` | `#525257` | `#a8a8b0` | 次要说明、元信息 |
| `--tahoe-text-3` | `#86868b` | `#6e6e76` | 辅助时间戳、占位符 |
| `--tahoe-accent` | `#007aff` | `#0a84ff` | Apple 强调蓝 |
| `--tahoe-green` | `#1e8e3e` / `#28cd41` | `#30d158` | 实时观察 / 成功 |
| `--tahoe-amber` | `#a65200` / `#ff9500` | `#ffd60a` / `#ff9f0a` | 等待批准 / 低额度警告 |
| `--tahoe-red` | `#d70015` | `#ff453a` | 失败 / 拒绝 / 危险态 |

### 3.2 5 级 Liquid Glass 材质层级

| 材质级别 | Token | 模糊度 | 透明度（浅 / 深） | 适用组件 |
| --- | --- | --- | --- | --- |
| **1. Primary Glass** | `--glass-primary` | `blur(26px) saturate(180%)` | `66%` / `58%` | 左侧导航岛、右侧文件检视岛 |
| **2. Secondary Glass** | `--glass-secondary` | `blur(24px) saturate(185%)` | `78%` / `74%` | 顶栏、设置粘性标题栏、右侧工具栏 |
| **3. Floating Glass** | `--glass-floating` | `blur(28px) saturate(195%)` | `86%` / `84%` | 底部悬浮输入框、返回实时按钮、右键菜单、筛选菜单、TurnNav 浮卡 |
| **4. Modal Glass** | `--glass-modal` | `blur(32px) saturate(185%)` | `90%` / `88%` | 设置弹窗、新对话弹窗、后台命令弹窗 |
| **5. Subtle Glass** | `--glass-subtle` | `none`（轻量内嵌） | `4%` / `4.5%` | Codex 用量卡片、展开步骤组、英文译文审核槽 |

### 3.3 圆角、间距与动效

- **圆角阶梯**：`--r-xs: 6px`、`--r-sm: 8px`、`--r-md: 11px`、`--r-lg: 15px`（悬浮岛与弹窗）、`--r-xl: 18px`（悬浮输入框与提问气泡）、`--r-pill: 999px`
- **字体栈**：
  - UI 正文：`-apple-system, BlinkMacSystemFont, "SF Pro Text", "SF Pro Display", "Segoe UI Variable Text", "Segoe UI", "PingFang SC", "Microsoft YaHei UI", system-ui, sans-serif`
  - 等宽代码：`"SF Mono", "Cascadia Mono", "Cascadia Code", Consolas, monospace`
- **动画曲线**：`--ease-apple: cubic-bezier(0.22, 1, 0.36, 1)`，`--dur-fast: 140ms`，`--dur-base: 220ms`，`--dur-slow: 280ms`

## 4. 跨平台适配（Windows & macOS）

| 能力 | macOS (`data-platform="darwin"`) | Windows (`data-platform="win32"`) |
| --- | --- | --- |
| 标题栏样式 | `titleBarStyle: 'hiddenInset'` + 原生红黄绿交通灯（`trafficLightPosition: { x: 16, y: 18 }`） | `titleBarStyle: 'hidden'` + 原生 `titleBarOverlay`（右上角最小化/最大化/关闭） |
| 安全区避让 | 左侧侧栏顶部预留 `74px` 交通灯区（收起侧栏时由主顶栏左侧承接）；右侧无 `--caption-w` 偏移 | 右侧最右栏预留 `var(--caption-w)` 原生按钮区；`--titlebar-bg` 输出与窗体顶色一致的实色 HEX |
| 窗口材质 | 启用 Electron `vibrancy: 'under-window'` 配合半透明层 | 使用 CSS 多层渐变环境底 + `backdrop-filter` 实现统一液态玻璃观感 |
| 快捷键文案与滚动条 | 自动适配精细悬浮细滚动条与平台习惯 | 精细 6px 悬浮细滚动条，DPI 缩放（70%–150%）标题栏高度同步 |
