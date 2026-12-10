# AI-Coding-Translator V1.3 — Codex 优先修订版

> 历史方案。当前产品范围及数据来源以 [README](../README.md) 和 [开发规则](../AGENTS.md) 为准。§3.1 的六条不变量继续适用。
>
> 版本：v1.3 · 修订日期：2026-11-03 · 文档语言：中文 · 首发平台：Windows
>
> 文档性质：实施方案 + 已验证事实。标注“已实测”的内容有对应测试证据（`docs/SPIKE_REPORT.md`、`docs/TEST_REPORT.md`）；其余为待实施或待验证。
>
> 基线：v1.2 的安全原则（执行状态与翻译状态分离、会话代次与修订号、技术内容保护、脱敏缓存、Electron 隔离、不自动审批、六条不变量）全部保留。本版把**首个集成目标从 Claude Code 改为 Codex CLI**，Claude Code 适配暂缓。

## 0. 相对 v1.2 的主要修订

| 项目 | v1.2 | v1.3 |
| --- | --- | --- |
| 首个集成目标 | Claude Code（hooks） | **Codex CLI（App Server 共享守护进程）** |
| Claude Code | MVP | **暂缓**；已验证的实现移至 `parked/claude-code/`，恢复路径见 §5.6 |
| Codex 事件来源 | 待验证的 A/B/C/D 方案 | **已实测选定**：TUI 以 `--remote unix://` 运行在共享守护进程上，应用以只读客户端经 `codex app-server proxy` 重新加入同一线程 |
| Codex hooks | 候选方案 | **不采用**：仅支持 command 型处理器（每事件起进程），且需要用户在 TUI 中审核信任 |
| 会话记录（rollout） | 候选 | 降为**后备来源**（已实测实时写入，但含系统/开发者消息，须过滤）；2026-11-04 起用于“会话记录模式”（§5.7） |
| 审批 | hook 无决定 | 客户端**没有任何回复服务端请求的能力**（结构上保证 I4）；已实测 TUI 自身审批不受影响 |
| 测试 | Claude `-p` 真实测试 | 真实 Codex TUI（伪终端驱动）+ 生产代码观察器的端到端测试 |

## 1. 产品目标与价值定义

### 1.1 目标

**让中文用户在 Codex CLI（后续扩展到 Claude Code）工作时，持续看懂 Agent 正在做什么、准备做什么、正在请求什么权限，以及工具输出意味着什么。** 原生 CLI 的交互、权限机制和行为保持不变。

“每一步”仅指当前接入方式能够公开获得的工作信息，不包括隐藏推理、思维链或未输出的内部过程。

### 1.2 零成本基线与产品增量

在 AGENTS.md 中写入“用简体中文回复”，Agent 的说明与回答就会直接以中文产生。**已实测**：本机用户级 AGENTS.md 为中文时，Codex 的 Agent 消息有时直接为中文，有时仍为英文。因此产品价值聚焦于基线做不到的部分：

| 基线覆盖不到的内容 | 本产品的处理方式 |
| --- | --- |
| 结构化工具时间线：读了哪些文件、搜索了什么、运行了什么命令、改了哪些文件、退出码 | T0 确定性中文模板 |
| 审批前的可理解性：命令全文、工作目录、理由、网络访问、“以后不再询问”的前缀范围 | T0 模板 + 原文对照 |
| “已批准”与“已成功”的区别；“已拒绝”“被中断”“结果未知” | 由协议状态驱动，不由文本推断 |
| 命令输出、编译错误、测试失败、Diff | 原样展示；自然语言部分 T2 翻译（M2） |
| 英文 Agent 消息（未设置中文时） | T2 翻译；已是中文时标记“无需翻译” |

### 1.3 已核实的环境事实（2026-11-03，本机，Codex 0.166.0）

**已实测：**

- 交互式 TUI 默认**不在**共享守护进程上运行（守护进程的 `thread/loaded/list` 看不到它）。
- 以 `codex --remote unix://` 启动时，TUI 连接共享守护进程（`unix://` 为默认控制套接字），其线程出现在 `thread/loaded/list` 中。
- `codex app-server proxy` 把标准输入输出转接到守护进程控制套接字；其上是 **WebSocket**，再其上是 JSON-RPC。
- 第二个客户端对运行中线程调用 `thread/resume`（不带任何覆盖参数）即“重新加入”，此后收到该线程的 `item/*`、`turn/*`、`thread/status/changed` 通知。
- 在首个任务提交、rollout 写盘之前，`thread/resume` 返回 `no rollout found`，需重试。
- **观察客户端会收到审批类服务端请求**（`item/commandExecution/requestApproval`）。不回复时，TUI 仍显示自己的审批界面与全部选项；用户在 TUI 中选择后，观察端收到 `serverRequest/resolved`，再收到条目完成（`declined` / `completed` / `failed`）。
- 同目录还会出现**临时线程**（`ephemeral: true`，`threadSource: "thread_title"`，用于生成标题），线程绑定必须排除。
- TUI 退出后，守护进程**继续保持线程加载**，并可能占用其工作目录句柄。
- Codex hooks 只支持 `command` / `mcp_tool` / `prompt` / `agent` 处理器，无 http 型；新增或变化的 hooks 需在 TUI 启动时审核信任（本机启动即出现“Hooks need review”）。
- rollout 文件 `~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl` 实时写入，含 `item_completed` 等结构化事件，也含开发者/系统消息与用户 AGENTS.md 内容。
- 本机用户配置为 `sandbox_mode = "danger-full-access"`：在此配置下写工作区外文件**不会**触发审批。审批测试须使用测试专用的更严格单次覆盖。
- `approval_policy = "untrusted"` 在 0.166 中已不受支持（配置加载报错）。

**未验证：** 守护进程未运行时 `--remote unix://` 是否自动启动守护进程（应用在启动前执行幂等的 `codex app-server daemon start`）；守护进程与终端环境变量不同时对命令执行的影响；`/new`、`/resume` 后的自动重新绑定。

Muyu 官网仍未访问成功，对标仅作体验参考。

### 1.4 实施默认值

- Windows 优先；使用用户已安装并登录的 Codex CLI。
- 应用只观察**由自己启动器启动的会话**（按工作目录 + 启动时间 + 非临时线程绑定），不监听其他会话。
- 翻译服务与 Codex 的账号、模型、计费彼此独立。
- 性能数字为拟定目标。

## 2. 用户与使用场景

**阶段 A（侧边栏）典型流程：**

1. 在应用中选择项目目录，点击“在终端中启动”。应用确保共享守护进程运行，然后在 Windows Terminal 中以 `codex --remote unix://` 启动真实 Codex。
2. 用户在自己的终端里与 Codex 正常交互（登录、斜杠命令、审批）。
3. 应用自动找到该 TUI 的线程并只读加入，窗口实时显示中文时间线。
4. 遇到审批，应用显示“等待你批准”、命令全文、理由与可能的选项提示；用户回到终端选择。
5. 选择后应用显示“已作出选择，等待结果”，随后显示“已拒绝”或执行结果（含退出码）。

示例（已实测的真实时间线）：

```text
[file-operation/completed] 已读取 C:\…\测试 项目\validate.js
[command/completed]        命令已运行结束 node --version（退出码 0）
[command/waiting-user]     等待你批准：运行命令 Set-Content … —— 请回到终端中选择
[command/cancelled]        已拒绝：运行命令 Set-Content -LiteralPath '…\approval-test.txt' -Value 'ok' -NoNewline
[turn/cancelled]           任务回合被中断
```

## 3. 范围与优先级

### 3.1 硬性不变量（发布门槛，不变）

| 编号 | 不变量 |
| --- | --- |
| I1 | **CLI 不受影响**：应用故障、断开、崩溃不阻塞或改变 Codex；TUI 运行在 Codex 自己的共享守护进程上，应用退出不影响它 |
| I2 | **秘密不外发** |
| I3 | **技术内容逐字一致** |
| I4 | **不代替用户审批**：观察客户端不具备回复服务端请求的能力；审批文本只用 T0 + 原文 |
| I5 | **不错位**：旧修订、旧线程（代次）、旧配置的结果不覆盖新内容 |
| I6 | **不改用户环境**：只添加 `--remote unix://`，不添加模型、沙箱、审批覆盖；不改 `~/.codex/config.toml`、AGENTS.md、hook 信任状态 |

### 3.2 MVP（Codex，阶段 A）

| 编号 | 功能 | 状态 |
| --- | --- | --- |
| P0-01 | Windows 桌面应用 | 已实现 |
| P0-02 | Codex 受控启动（共享守护进程） | 已实现；Windows Terminal 实机启动待人工验证 |
| P0-03 | 只读加入线程并映射事件 | 已实现，真实 TUI 端到端通过 |
| P0-04 | T0 模板：命令（读/列/搜/其他）、文件修改、MCP、网络搜索、审批、回合状态 | 已实现 |
| P0-05 | 中文时间线 | 已实现 |
| P0-06 | 审批可理解性 | 已实现，真实拒绝流程通过 |
| P0-07 | T2 翻译（Agent 消息、输出自然语言） | M2 |
| P0-08 | 内容保护与缓存 | M2 |
| P0-09 | 翻译配置与凭据 | M2 |
| P0-10 | 能力与降级提示（链接状态、线程 ID） | 部分实现 |

### 3.3 后续

- **v1.0**：内嵌终端工作台（阶段 B）、中文任务输入（可选；可评估 `codex queue --thread` 把译文排队到会话）、Claude Code 适配恢复。
- **P1**：历史浏览、术语表、本地翻译模型。（rollout / 转录后备来源已在 2026-11-04 作为“会话记录模式”提供，见 §5.7。）加入前已保存消息的补齐已纳入 M1。

### 3.4 本版不做

账号、收费、云同步、自动监听非本应用启动的会话（会话记录模式只在用户逐个选择后只读观察，§5.7）、OCR、自动审批、修改 CLI、展示推理内容（`reasoning` 条目始终隐藏）。

## 4. “每一步可见操作”的定义与边界

### 4.1 Codex 条目处理规则

| 条目类型 | 处理 |
| --- | --- |
| `userMessage` | 回合卡片原文 |
| `agentMessage` | 消息卡片，增量累积；回合结束时最后一条标为最终回答 |
| `commandExecution` | 依 `commandActions` 分类：全为 `read` → 读取文件；`listFiles` → 列出文件；`search` → 搜索；其他 → 运行命令。技术字段：内层命令、完整命令（含 PowerShell 包装）、工作目录、退出码 |
| `fileChange` | 开始时“准备修改”（补丁尚未应用）；完成后“已修改/新建/删除/移动”；Diff 原样放在输出中 |
| `mcpToolCall` / `dynamicToolCall` / `webSearch` / `imageView` / 协作与子 Agent / 审查模式 / 上下文压缩 | 各自 T0 模板 |
| `reasoning`、`hookPrompt`、`functionCallOutput`、`sleep` | **不展示** |
| 未知类型 | “Codex 事件 X”，不猜测含义 |

状态映射：`inProgress` → 进行中；`completed` → 已结束；`failed` → 失败（附退出码）；`declined` → 已拒绝。回合结束仍未完成的条目 → “结果未知”。

### 4.2 事件来源分级

| 级别 | 来源 | 用途 |
| --- | --- | --- |
| L1 | Codex App Server 协议（共享守护进程） | 主来源 |
| L2 | rollout 文件 / Claude 转录增量读取 | 会话记录模式（§5.7）；只读 `event_msg` / 对话记录，丢弃开发者/系统消息、`reasoning`、思考块与 AGENTS.md 内容 |
| L3 | 终端屏幕观察 | 阶段 B 降级，只产生 `terminal-text` |

### 4.3 正确表述

可以写：“在已验证的 Codex 版本中，基于官方 App Server 协议，持续以中文展示 Codex 公开的命令、文件修改、工具调用、审批等待和结果。”

不能写：读取内部思考；保证覆盖任何版本；没有收到事件即没有发生操作；翻译成功即执行成功；“已批准”即“已成功”。

## 5. 接入架构

### 5.1 总体

```text
Windows Terminal: codex --remote unix://  ──┐
                                            ├──► Codex 共享 App Server 守护进程（Codex 自己的进程）
应用 Main: codex app-server proxy ──WS──────┘         │
      │  initialize → thread/loaded/list → thread/read → thread/resume（只读重新加入）
      ▼
  CodexObserver（线程绑定） → CodexMapper（协议 → 统一事件） → 翻译管线 → 中文时间线
```

### 5.2 启动（`src/main/sources/codex/codex-launcher.ts`）

1. 解析 `codex`（优先 `.exe`，其次 npm `.cmd`），读取版本。
2. 执行 `codex app-server daemon start`（幂等）。
3. 连接守护进程（§5.3），记录启动时间。
4. 生成批处理脚本：`chcp 65001`、`cd /d "<项目>"`、`call "<codex>" "--remote" "unix://"`；`%` 转义，Windows Terminal 的 `;` 转义。
5. 在 Windows Terminal（无则 cmd）中运行；同时提供可复制的启动命令。

**只添加 `--remote unix://`**。用户的模型、沙箱、审批、hooks 设置全部保持原样（I6）。

### 5.3 只读客户端（`app-server-client.ts`）

- 传输：子进程 `codex app-server proxy` 的 stdin/stdout → `Duplex` → `ws` WebSocket → JSON-RPC。
- `initialize`：`clientInfo` 为本应用；`experimentalApi: false`；退订账户、额度、令牌用量、远程控制、hook 运行、配置警告等通知（不需要且含账户/机器信息）。
- **方法白名单**：只允许 `initialize`、`thread/loaded/list`、`thread/read`、`thread/resume`、`thread/turns/list`。
- **没有回复服务端请求的接口**。审批、用户输入、工具调用请求只用于展示。
- 请求超时 15 秒；连接断开时所有挂起请求以错误结束，界面显示“连接已断开”。
- 关闭时只结束自己启动的 proxy 进程树（按 PID）。

### 5.4 线程绑定（`codex-observer.ts`、`thread-binding.ts`）

候选线程须同时满足：工作目录与项目目录相同（Windows 下不区分大小写、忽略末尾分隔符）、`ephemeral !== true`、无 `parentThreadId`、创建时间 ≥ 启动时间 − 2 秒、未被本应用其他会话绑定。多个候选取最早创建者。

找到后先绑定事件接收目标，再循环调用 `thread/resume`（不带任何覆盖参数），直到 rollout 存在（首个任务提交后）。连接成功后以只读 `thread/turns/list`（`itemsView: full`，按升序分页）补齐已保存消息；已有实时条目及活动状态优先，不被旧快照覆盖，隐藏推理继续丢弃。界面状态：查找中 → 已找到（正在连接）→ 正在观察 → 已断开。

`/new`：收到同目录、非临时、更晚创建的 `thread/started` 时自动切换并递增代次；**同一目录有多个本应用会话时不自动切换**（避免错绑）。

### 5.5 已知限制

- 加入前已保存的消息会补齐；瞬时增量和未保存的审批请求无法从历史恢复。补齐失败时显示提示，实时观察继续。
- 守护进程执行命令时使用守护进程的环境变量，可能与终端不同。
- TUI 退出后线程仍由守护进程加载；同目录再次启动时以启动时间区分。
- 若 TUI 已关闭而观察端仍连接，挂起的审批请求不会被观察端回答（预期行为）。

### 5.6 Claude Code（暂缓）

v1.2 的 Claude Code 实现（`--settings` 注入 http hook、localhost 接收服务、T0 模板、真实 `-p` 测试）已移至 `parked/claude-code/`，不参与构建与测试。恢复时：迁回 `src/main/sources/claude/`，按 §5 的会话管理接口接入，恢复其测试与夹具，并完成交互模式人工验证（见 `parked/claude-code/README.md`）。

### 5.7 会话记录模式（只读，任何程序启动的会话）

用于在其他终端、Pebrel、Orca、Codex / ChatGPT 桌面版等中运行、未经共享守护进程或 hook 的会话。用户在“连接已有会话”中逐个选择，应用从 CLI 自己写入的文件增量读取（`src/main/sources/logs/`）：

| | Codex | Claude Code |
| --- | --- | --- |
| 文件 | `$CODEX_HOME/sessions/YYYY/MM/DD/rollout-*.jsonl` | `$CLAUDE_CONFIG_DIR/projects/<目录>/<会话>.jsonl` |
| 读取 | 首行 `session_meta`（id、cwd、originator）；`event_msg` 的 `task_started` / `item_completed` / `task_complete` / `turn_aborted`，转换为 App Server 通知后交给 `CodexMapper` | 主对话的 `user` / `assistant` 记录与 `system/turn_duration`，转换为 hook 形态交给 `ClaudeHookMapper`；拒绝/中断沿用转录标记；后台命令的结束：`<task-notification>`，回合进行中结束的命令只记在 `queue-operation` 记录里（只取任务 ID、状态、输出文件路径），Claude 用 `TaskStop` 停止的命令以其结果为准 |
| 不读 | `response_item`（开发者指令、AGENTS.md、模型输入）、`Reasoning` | 思考块（例外：`thinkingDisplay: "updates"` 的记录中 Claude Code 在终端显示的进度更新文字，作为灰色进度行展示）、子 Agent（sidechain）、meta、压缩摘要、API / 附件 / 文件历史记录 |
| 回合结束 | `task_complete`；`turn_aborted` → 被中断 | 含文本且 `stop_reason: end_turn` 的助手记录（实测每个正常回合都有；`turn_duration` 约 10% 缺失，仅作后备） |

限制：只列出最近 3 天写入的会话，打开时显示最近 20 轮；Codex 条目只在完成时写入（无“进行中”）；两者都不记录正在打开的审批提示（只在批准/拒绝后显示结果）；不能从应用发送；历史条目的时间为读取时间。事件来源标为 `codex-session-log` / `claude-transcript`。

## 6. 翻译引擎（M2，沿用 v1.2）

- 三级：T0 确定性模板 → T1 缓存 → T2 LLM；审批、选项、范围只用 T0。
- **新增**：T2 之前做语言判断；Agent 消息已是中文时标记“无需翻译”，不发送远程请求。
- 时序、去重、乱序、指令约束、成本估算同 v1.2 §6。

## 7. 内容保护与 8. 缓存

同 v1.2 §7、§8。Codex 命令中的 PowerShell 包装、路径、`-LiteralPath` 参数均属受保护技术内容。

## 9. 统一事件模型

见 `src/shared/types.ts`。相对 v1.2 的变化：

```typescript
interface SessionSummary {
  agent: 'codex'                                   // Claude 暂缓
  link: 'searching' | 'joining' | 'connected' | 'disconnected'
  threadId?: string                                // 正在观察的 Codex 线程
  generation: number                               // /new 后递增
  activity: 'idle' | 'working' | 'waiting-user' | 'unknown'
  // ...
}
// OperationEvent.source = 'codex-app-server'，evidence = 'structured'
// OperationEvent.toolName = Codex 条目类型（commandExecution、fileChange…）
// technical: command / fullCommand / cwd / path / exitCode / movePath / tool / server / url / query
```

## 10. 时间线与审批展示

- 卡片：类别、条目类型、执行状态、翻译状态、中文、原文、技术字段（可复制）、输出（Diff/命令输出原样，可折叠）。
- 审批卡片：“等待你批准：<动作> —— 请回到终端中选择”，附理由（英文原文）、网络访问主机、“以后不再询问以此开头的命令”前缀（若 Codex 提议）、目录写权限请求。**选项以终端显示为准**（实测 TUI 选项：Yes, proceed / Yes, and don't ask again for commands that start with … / No, and tell Codex what to do differently）。
- `serverRequest/resolved` 后显示“已在终端中作出选择，等待结果”；不推测选择内容，由条目完成状态决定“已拒绝 / 已结束 / 失败”。

## 11. 技术栈与进程边界

| 用途 | 技术 | 说明 |
| --- | --- | --- |
| 桌面宿主 / 前端 | Electron 45、Vue 3、TypeScript、electron-vite | |
| App Server 传输 | `ws`（运行时依赖） | WebSocket over proxy stdio |
| 协议类型 | `codex app-server generate-ts` | 每个 Codex 版本重新生成核对 |
| 测试 | Vitest；`node-pty` + `@xterm/headless`（仅开发依赖） | 真实 TUI 端到端驱动 |
| 阶段 B | node-pty + @xterm/xterm | 内嵌终端 |

进程：Main（会话、proxy 客户端、映射、翻译、配置）；Preload（有限 API）；Renderer（时间线，无 Node）；proxy 子进程（应用拥有）；Codex TUI 与守护进程（用户/Codex 拥有，应用不结束它们）。

## 12. 安全与信任边界

沿用 v1.2 §12，Codex 相关补充：

- 客户端方法白名单；无回复服务端请求的代码路径。
- 协议数据只用于展示，绝不触发操作。
- 退订含账户与机器信息的通知；夹具与日志不含账户 ID、用户名。
- 不改变守护进程配置（不启用远程控制、不修改 daemon 设置）。
- 只按 PID 结束自己启动的 proxy 进程树。

## 13. 配置与凭据

| 类别 | 设置 |
| --- | --- |
| Codex | 可执行文件路径、版本（自动检测） |
| 翻译（M2） | 服务、地址、模型、密钥、开关、术语、暂停远程翻译 |
| 缓存（M2） | 容量、有效期、清空 |

应用**不提供** Codex 模型、沙箱、审批的覆盖设置。测试专用覆盖只存在于端到端测试代码中，且只会更严格（如 `sandbox_mode="workspace-write"`）。

## 14. 目录结构

```text
AI-Coding-Translator/
├── docs/            PRD.md · SPIKE_REPORT.md · TEST_REPORT.md · COMPATIBILITY.md
├── src/
│   ├── main/
│   │   ├── index.ts
│   │   ├── sessions/session-manager.ts
│   │   ├── sources/codex/   app-server-client · codex-launcher · codex-observer · codex-mapper · thread-binding
│   │   ├── terminal/external-terminal.ts
│   │   └── translation/templates/codex.ts
│   ├── preload/index.ts
│   ├── renderer/src/        App.vue · components/TimelineCard.vue
│   └── shared/types.ts
├── tests/
│   ├── fixtures/codex-app-server/   真实脱敏守护进程流量
│   ├── unit/ · integration/ · e2e/（真实 Codex，按需开启）
├── parked/claude-code/              暂缓的 Claude Code 实现
└── spikes/                          一次性技术验证代码
```

## 15. 验收标准

### 15.1 发布门槛

1. §3.1 六条不变量全部有证据。
2. 真实 Codex 任务（搜索/读取/修改/运行/审批/最终回答）在**回合结束前**中文时间线已在多个阶段持续更新。
3. 每个声明支持的 Codex 版本至少 3 次完整真实任务（含一次拒绝、一次批准）。

### 15.2 质量指标

捕获覆盖率、T0 覆盖率、译文合格率（定义同 v1.2）；审批类事件捕获与 T0 映射目标 100%。

### 15.3 性能目标

| 指标 | 目标 |
| --- | --- |
| 协议事件到卡片显示（T0） | p95 ≤ 200 ms |
| 首个任务提交到加入成功 | ≤ 2 s |
| T2 端到端 | p95 ≤ 2 s |

## 16. 测试

### 16.1 离线（`npm test`）

| 文件 | 覆盖 |
| --- | --- |
| `unit/codex-mapper.test.ts` | 两段真实脱敏守护进程流量回放：线程过滤、读取/命令/退出码、拒绝 → 已拒绝、批准后失败 → 失败、等待审批、回合中断、最终回答、隐藏 reasoning；合成用例：增量、补丁“准备”、请求 ID 0、结果未知、/new 代次、提问 |
| `unit/codex-templates.test.ts` | 命令分类、两种命令形式原样、搜索范围、退出码、文件修改种类、MCP/网络/未知、审批说明 |
| `unit/thread-binding.test.ts` | 排除旧线程、临时标题线程（真实样本）、子 Agent、他人绑定；路径规范化 |
| `unit/external-terminal.test.ts` | 批处理转义；只添加 `--remote unix://`；无权限/沙箱/模型覆盖 |
| `integration/launch-script.test.ts` | 真实 cmd.exe 运行生成脚本（中文/空格/`;`/`%` 路径） |
| `integration/dev-server.test.ts` | 开发服务监听 IPv4 回环 |

### 16.2 真实 Codex（`ACT_REAL_CLI=1 npx vitest run tests/e2e`）

伪终端运行真实 TUI（`--remote unix://` + 测试专用 `sandbox_mode="workspace-write"`、低推理强度），生产代码 `connectAppServer` + `CodexObserver` 观察；任务读取文件、运行命令、写工作区外文件；测试在时间线出现“等待你批准”后在 TUI 中按 Esc 拒绝。断言：已连接、TUI 自身显示审批界面、≥2 个命令卡片、写入为“已拒绝”且文件不存在、中文空格路径原样。

### 16.3 人工验证（每个版本）

Windows Terminal 实机启动；批准流程；`/new`；应用中途关闭后 Codex 继续工作；守护进程未运行时的首次启动。

## 17. 里程碑

| 阶段 | 内容 | 状态 |
| --- | --- | --- |
| S0 | Claude Code 技术验证 | 完成（结论保留于 SPIKE_REPORT） |
| S1 | Codex 技术验证：守护进程、proxy、重新加入、审批路由、临时线程 | **完成** |
| M1 | Codex 侧边时间线 + T0 | **已实现**；真实端到端通过；Windows Terminal 实机启动待人工验证 |
| M2 | T2 翻译管线、语言判断、保护、缓存、凭据、设置界面、用户提问展示 | **已实现**；离线测试与真实 Codex 消息（本地模拟翻译服务）通过；真实翻译服务待用户配置后验证 |
| M3 | Claude Code 恢复（从 parked） | 暂缓 |
| M4 | 阶段 B 内嵌工作台、中文任务输入 | |
| M5 | 安全复核、打包（`ws` 运行时依赖、node-pty ABI） | |

## 18. 分阶段开发提示词（Codex 版）

### 提示词 M2：翻译管线

```text
请阅读 docs/PRD.md（v1.3）、docs/SPIKE_REPORT.md、AGENTS.md，实施 M2。
先确认 npm test 全部通过、Codex 时间线正常。
先写失败用例：技术片段被改写、秘密外发、占位符错位、缓存串路径、旧修订覆盖新修订。
1. Main 中一个翻译服务适配器（地址、模型、密钥、连接测试）。
2. 语言判断：中文 Agent 消息标记 not-needed，不发远程请求。
3. 保护：代码、Diff、命令（含 PowerShell 包装）、路径、URL、标识符占位符；敏感内容本机识别，不确定即跳过。
4. T1 内存 LRU（键见 PRD §8）；T2 受控队列：在途去重、并发、优先级、超时、有限重试、取消、配置版本隔离。
5. 审批文本只走 T0。
6. 密钥由 Main 保护存储；不进入 Codex 子进程环境。
用模拟服务验证，再用真实服务验证无秘密文本；未配置时标注未验证。
```

### 提示词 M4：内嵌工作台

```text
请阅读 docs/PRD.md，实施阶段 B：node-pty 内嵌 `codex --remote unix://`，
观察仍使用现有 CodexObserver；评估 `codex queue --thread` 发送中文任务译文；
不改变 Codex 的审批与沙箱设置。
```

## 19. AGENTS.md 规则（摘要）

见仓库 `AGENTS.md`。新增：App Server 客户端只用白名单方法、永不回复服务端请求；只添加 `--remote unix://`；测试覆盖只能更严格；只按 PID 结束自己启动的进程。

## 20. 风险清单

| 风险 | 应对 |
| --- | --- |
| Codex 升级改变协议或 `--remote` 行为 | 每版本 `generate-ts` 核对；真实端到端回归；兼容表按版本声明 |
| App Server 仍标注 experimental | 版本锁定说明；失败时界面显示“连接已断开/查找中”，不影响 TUI |
| 观察端收到审批请求 | 客户端无回复能力；测试断言 TUI 仍显示审批 |
| 线程错绑 | 目录 + 启动时间 + 非临时 + 非子线程 + 未占用；同目录多会话不自动切换；界面显示线程 ID |
| 守护进程环境与终端不同 | 文档说明；人工验证项 |
| 守护进程保留线程与目录句柄 | 文档说明；测试清理容错 |
| 用户 hooks 需要审核 | 应用不注入 hooks、不改信任状态 |
| Agent 已用中文回复 | 语言判断避免无效翻译 |

## 21. 参考资料

| 资料 | 用途 |
| --- | --- |
| [Codex App Server](https://developers.openai.com/codex/app-server) | 协议、线程、条目、审批 |
| `codex --help`、`codex app-server --help`、`codex app-server generate-ts` | 本机版本的实际参数与协议类型 |
| [Codex 非交互模式](https://developers.openai.com/codex/noninteractive) | `codex exec --json` 定位 |
| [node-pty](https://github.com/microsoft/node-pty)、[xterm.js](https://xtermjs.org/) | 测试驱动与阶段 B |
| [Electron 安全指南](https://www.electronjs.org/docs/latest/tutorial/security) | 隔离与 IPC |
| [Claude Code hooks](https://code.claude.com/docs/en/hooks) | 暂缓的 Claude 适配 |

