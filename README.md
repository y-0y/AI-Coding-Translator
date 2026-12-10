# AI Coding Translator

Windows 上的只读 AI 编程会话查看器。打开应用就能浏览本机的 Codex、Claude Code、Antigravity 和 Pi CLI 会话，正在工作和等待操作的会话排在前面。点开后会跟随原客户端写下的记录，显示提问、回答和已保存的工具进度。

## 使用

1. 在 Codex、Claude Code、Antigravity 或 Pi CLI 中处理任务。
2. 打开查看器。左侧列表合并四个来源（图标栏按来源筛选），约每 3 秒刷新，默认隐藏 `codex exec` 的自动运行记录；主区域显示正在进行的会话。
3. 点开会话观察进度。右上角可以切换「中文」「双语」「原文」（会记住选择）。
4. 如需机器翻译，在设置中填写 OpenAI 兼容的服务地址、模型名和密钥。密钥由 Electron Safe Storage 在本机保护。可见文本进入翻译服务前会经过现有内容保护。部分历史内容可按需翻译。

## 键盘操作

| 按键 | 作用 |
| --- | --- |
| `↑` `↓` 或 `j` `k`、`Home` `End` 或 `g` `G` | 在会话列表里移动 |
| `Enter` | 打开选中的会话 |
| `Ctrl+K` 或 `/` | 聚焦左侧的会话筛选框 |
| `Ctrl+↑` `Ctrl+↓` | 直接切到上一个 / 下一个会话 |
| `Ctrl+Shift+F` | 搜索所有会话的内容 |
| `Esc` | 关闭文件预览；再按一次回到概览 |
| `Ctrl+E` | 把当前会话导出为 Markdown |
| `?` | 打开快捷键说明 |

## 搜索与导出

- **全文搜索**可通过左侧图标栏的「全文」按钮或 `Ctrl+Shift+F` 打开。它在本机记录里搜索提问、回答和步骤说明，范围与时间线一致：系统提示、思考过程、工具参数和工具输出不参与索引。回车打开会话并定位到对应消息，必要时自动加载更早的记录。首次搜索会读取各会话文件，之后按文件修改时间复用。
- **导出**保留原文，不含工具输出和图片：「复制为 Markdown」写入剪贴板，「导出为 Markdown…」写入你在保存对话框里选择的文件。查看器只写这个新文件，不改动任何来源记录。
- **加载更早**：详情先显示最近 20 轮，更早的记录按需加载，不自动翻译。

## 本地数据来源

| 来源 | 读取位置 | 更新范围 |
| --- | --- | --- |
| Codex | `$CODEX_HOME/sessions`，默认 `~/.codex/sessions` | 跟随桌面端和 CLI 写入的 rollout。工具结果在 Codex 保存后显示。 |
| Claude Code | `$CLAUDE_CONFIG_DIR/projects`，默认 `~/.claude/projects`，以及 Windows 桌面端旧版本的本地 Code 沙箱目录 | 跟随主对话 JSONL 中可见的消息和工具记录。 |
| Antigravity | `~/.gemini/antigravity`、`antigravity-cli` 和 `antigravity-ide` 下的本地 SQLite | 会话摘要提供名称和状态。点开后显示可见消息、工具状态、命令及已保存的输出、文件读取路径。活动数据库从临时快照读取已提交的 WAL 记录。 |
| Pi CLI | `$PI_CODING_AGENT_SESSION_DIR`，或 `$PI_CODING_AGENT_DIR/sessions`，默认 `~/.pi/agent/sessions` | 读取 v2/v3 JSONL，从最后保存的节点还原分支。列表用首条提问作为标题，详情显示可见提问、回答、提问图片、工具名称及结果状态。展开 Bash 步骤可查看保存的命令。 |

Pi 用 `--session-dir` 单独指定目录时，把同一路径设为查看器进程的 `PI_CODING_AGENT_SESSION_DIR` 即可发现其中的日志。查看器随着 Pi 保存记录更新，切换分支后要等 Pi 保存新记录。

每个来源列出近 3 天内最多 40 个会话。显示自动运行时另列至多 40 条脚本任务。详情先加载最近 20 轮，可按需加载更早的轮次。运行状态取自客户端已写入的记录，显示时点受原客户端落盘时点影响。仅在云端保存的会话、原客户端尚未保存的内容以及旧版 Antigravity 的二进制会话格式无法在这里查看。

## 文件预览与外观

点击回答中的本地文件链接，可在右侧预览 Markdown、文本、PDF、Word（`.docx`）和常见图片。拖动会话栏或预览栏的边缘可以调整宽度，也可选中分隔线后用方向键调整。应用会记住宽度、主题和文字设置。

## 开发和启动

开发环境使用 Windows 10/11 和 Node.js 24。

```powershell
npm install
npm run dev
```

```powershell
npm run typecheck
npm test
npm run build
npm start
```

正常测试使用本机测试数据，无需发起真实 Agent 请求。已有的 Codex / Claude Code 真机 CLI 脚本仅在设置 `ACT_REAL_CLI=1` 后运行，会消耗相应额度。旧版启动器和协议实验的结果见 [技术验证报告](docs/SPIKE_REPORT.md)。

## 构建 Windows 安装包

`npm run dist` 将安装包写入 `dist/`。开发版和安装版共享 `%APPDATA%\ai-coding-translator` 下的翻译设置。
