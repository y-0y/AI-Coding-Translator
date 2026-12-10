# 技术验证报告

> **S1（Codex，2026-11-03）结论在文末“S1”一节，为当前主线。** S0（Claude Code）结论保留，供暂缓的 Claude 适配恢复时使用。

# S0 技术验证报告（Claude Code）

> 日期：2026-11-03 · 环境：Windows 11 Pro 10.0.26200 · Node v24.12.0
> Claude Code 2.1.317（npm 安装，`claude.cmd`）· codex-cli 0.166.0（npm 安装）
> 实验代码：`spikes/s0/`（一次性代码，可删除）· 脱敏样本：`tests/fixtures/claude-hooks/`

本报告区分三类结论：**已实测**、**已查官方文档**、**未验证**。

## 1. Claude Code：hook 注入（PRD §17.1 Q1）

### 已实测

- `claude --settings <文件>` 单次注入 hook 生效，未修改任何用户配置。实测于 `-p` 模式（共 2 次真实运行，模型 haiku）。
- **command 型 hook**：载荷字段如下（节选）。

| 事件 | 关键字段 |
| --- | --- |
| 所有事件 | `session_id`、`transcript_path`、`cwd`、`hook_event_name`、`prompt_id`、`permission_mode` |
| `UserPromptSubmit` | `prompt` |
| `PreToolUse` | `tool_name`、`tool_input`、`tool_use_id` |
| `PostToolUse` | 同上 + `tool_response`、`duration_ms` |
| `PermissionRequest` | `tool_name`、`tool_input`、`permission_suggestions`（**无** `tool_use_id`） |
| `MessageDisplay` | `turn_id`、`message_id`、`index`、`final`、`delta`（Agent 显示给用户的文本） |
| `Stop` | `last_assistant_message`、`stop_hook_active` |
| `SessionEnd` | `reason` |

- `tool_response` 结构因工具而异：`Read` 为 `{type, file:{filePath, content, numLines,...}}`；`Bash` 为 `{stdout, stderr, interrupted, ...}`。
- **command 型转发器（Node 脚本）启动耗时约 81 ms/次**（5 次测量 81–93 ms），超过 PRD 50 ms 目标。
- **http 型 hook 可用**：应用在 `127.0.0.1` 起 HTTP 服务，Claude Code 将载荷 POST 过来，无需每次启动进程。
- 触发权限的 `Write` 产生 `PreToolUse` → `PermissionRequest`；hook 返回 204 空响应时不作决定，走正常权限流程（`-p` 模式下表现为拒绝，符合非交互预期）。
- `SessionStart` **未通过 http hook 送达**（command 型可以），推测该事件仅支持 command 型；会话绑定改为以首个到达事件的 `session_id` 为准。

### 已查官方文档（code.claude.com/docs/en/hooks）

- 处理器类型：`command`、`http`、`mcp_tool`、`prompt`、`agent`。
- http hook：连接失败、非 2xx、超时均为**非阻塞**（默认 `onFailure: "continue"`）；2xx 空响应 = 成功且无决定。
- `PreToolUse` 退出码 2 会阻止工具 —— 我们的设计不使用 command 型，且 http 处理器永远返回 204 空响应，不存在该风险。
- `Notification` 的 `notification_type` 包括 `permission_prompt`（权限提示等待约 6 秒后触发）、`idle_prompt`（完成后约 60 秒未输入触发）等。**结论：权限卡片应以 `PermissionRequest` 为主，`Notification` 只作补充。**
- `disableAllHooks`、托管策略 `allowManagedHooksOnly` 可禁用我们的 hook；应用需检测“启动后未收到任何事件”并提示降级。

### 决策

- **采用 http hook**，弃用 command 转发器：无进程启动开销，故障天然非阻塞（满足 I1）。
- 每会话随机令牌放在 **URL 路径**中，写入本会话专用设置文件，**不放入环境变量**。
- HTTP 服务对每个请求**先返回 204、再处理**，永不返回响应体。
- hook `timeout` 设为 3 秒（服务端实际立即响应）。

## 2. Claude Code：会话转录（Q2）

### 已实测

- `transcript_path` 指向 `~/.claude/projects/<编码后的目录>/<session_id>.jsonl`，运行中持续追加。
- 记录类型很多：`user`、`assistant`、`attachment`、`system`、`api-request`、`api-request-blob`、`cost-state` 等。
- 助手消息**按内容块拆成多条记录**，共享 `message.id`；包含 `thinking` 块。
- `api-request-blob` 含完整请求内容（含系统提示等）。

### 决策

- **M1 不读取转录**：`MessageDisplay` hook 已提供 Agent 显示文本，`Stop` 提供 `last_assistant_message` 兜底，工具输入/输出由 Pre/PostToolUse 提供。转录读取降为后备（当所测版本无 `MessageDisplay` 时启用）。
- 若启用转录读取：只处理 `user`/`assistant` 记录；**必须丢弃 `thinking` 与 `api-request*` 记录**。

## 3. 中文直出启动参数（Q3）

未验证。`claude --help` 中存在追加系统提示类参数需进一步核对其在交互模式的行为。推迟到 M4。

## 4. Codex（Q4）

### 已实测

- `codex app-server generate-ts` 可从已安装版本生成 97 个协议类型文件（`spikes/s0/codex-schema/`）。
- 协议包含：`thread/loaded/list`、`thread/resume`、`thread/read`、`thread/items/list`；通知 `item/started`、`item/completed`、`item/agentMessage/delta`、`item/commandExecution/outputDelta`、`item/fileChange/patchUpdated`、`turn/plan/updated`、`hook/started`、`hook/completed`；服务端请求 `item/commandExecution/requestApproval`、`item/fileChange/requestApproval`、`item/permissions/requestApproval`。
- 功能列表：`hooks` stable、共享守护进程 `daemon_auto_start` stable。
- 会话记录 `~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl` 存在，记录类型：`event_msg`（`item_completed`、`task_started`、`task_complete`、`token_count`）、`response_item`（`message`、`custom_tool_call`、`custom_tool_call_output`、`reasoning`）、`turn_context`、`session_meta`。

### 未验证（M3 前须完成）

- 第二个客户端对 TUI 正在运行的线程调用 `thread/resume` 是否只订阅、是否会干扰 TUI、是否会收到审批请求（存在抢答风险）。
- Codex hooks 配置格式与事件载荷。
- 会话记录是否实时写入。
- **候选顺序**：hooks（若有 http 型或低开销方式）→ 会话记录增量读取 → App Server 只读订阅。

## 5. 基线对比（Q5）、翻译模型（Q7）

**未验证**：需要用户配置的翻译服务及较长真实任务。M2 开始时完成：同一任务“中文直出 vs 英文 + 翻译”的可读性与费用对比、占位符保留率。

## 6. 转发器形式（Q6）

已由 §1 决策替代：使用 http hook，不需要独立转发器程序。

## 7. node-pty / xterm（Q8）

推迟到 M4（阶段 A 不需要）。

## 8. Muyu（Q9）

未验证（官网此前无法访问）。

## 9. 对 PRD 的修订建议

1. §5.2：hook 转发器改为**应用内 localhost HTTP 服务 + http 型 hook**；令牌在 URL 路径。
2. §5.2：Agent 文本来源改为 `MessageDisplay` hook；转录读取降为后备。
3. §5.2：会话绑定不依赖 `SessionStart`。
4. §10.2：hook 中拿不到终端里显示的具体选项文字，审批卡片显示“原始选项请在终端查看” + `permission_suggestions` 的中文说明。
5. §15.3：“hook 转发器耗时”指标改为“hook HTTP 响应耗时 p95 ≤ 10 ms”。

## 10. 仍需在交互模式中人工验证

本次只在 `-p` 模式实测。M1 完成后须在 **Windows Terminal 中的真实交互会话**确认：http hook 生效、`MessageDisplay` 的流式增量形态、权限提示时 `PermissionRequest` 先于用户选择到达、应用关闭时 CLI 不受影响。


---

# S1 技术验证报告（Codex CLI，当前主线）

> 日期：2026-11-03 · codex-cli 0.166.0（npm 安装，`codex.cmd`）· 共享守护进程 0.166.0
> 实验代码：`spikes/s1-codex/`（一次性）· 脱敏样本：`tests/fixtures/codex-app-server/`
> 方法：用 node-pty 在伪终端中运行**真实交互式 TUI**，@xterm/headless 渲染屏幕，另开只读客户端连接守护进程。

## 1. 结论摘要

| 问题 | 结论 | 证据 |
| --- | --- | --- |
| TUI 默认是否在共享守护进程上 | **否**：TUI 运行中，守护进程 `thread/loaded/list` 为空 | 实测 |
| 能否让 TUI 使用共享守护进程 | **能**：`codex --remote unix://` | 实测，线程出现在 loaded 列表 |
| 如何连接守护进程 | `codex app-server proxy`：stdio ↔ 控制套接字；**协议为 WebSocket**（直接发 JSON 行无响应；发 HTTP Upgrade 得到 101） | 实测 |
| 第二客户端能否加入运行中的线程 | **能**：`thread/resume {threadId, excludeTurns: true}`；首个任务写盘前返回 `no rollout found`，需重试 | 实测 |
| 加入后能收到什么 | `item/started`/`completed`（commandExecution、fileChange、agentMessage、userMessage、reasoning）、`item/agentMessage/delta`、`item/commandExecution/outputDelta`、`thread/status/changed`（含 `waitingOnApproval`）、`turn/completed`、`serverRequest/resolved` | 实测，样本 2 份 |
| 观察端是否收到审批请求 | **是**（`item/commandExecution/requestApproval`，含 reason、command、cwd、commandActions） | 实测 |
| 不回复时 TUI 是否受影响 | **否**：TUI 正常显示审批与 3 个选项；用户 Esc 拒绝后观察端收到 `serverRequest/resolved` 与 `status: declined`；文件未写入 | 实测 |
| 批准后的表现 | 用户按 y：`serverRequest/resolved` → 条目 `failed`（目录不存在，退出码 1）——**批准不等于成功** | 实测 |
| 同目录的其他线程 | Codex 创建 `ephemeral: true`、`threadSource: "thread_title"` 的标题生成线程，其通知也会广播给观察端 | 实测 |
| 旧线程 | TUI 退出后线程仍加载在守护进程；绑定须按创建时间过滤 | 实测（一次错绑旧线程） |
| Codex hooks | 仅 command/mcp_tool/prompt/agent 处理器；用户现有 hooks 触发“Hooks need review”（7 个） | 协议类型 + 实测 |
| rollout 文件 | 实时写入，含 `item_completed` 等，也含开发者消息与用户 AGENTS.md 全文 | 实测 |
| 审批触发条件 | 用户配置 `sandbox_mode = "danger-full-access"`：写工作区外文件**无审批**；单次 `-c sandbox_mode="workspace-write"` 时写工作区外（非 TEMP）路径触发审批；写 `%TEMP%` 不触发（TEMP 在可写根中） | 实测 |
| `approval_policy="untrusted"` | 0.166 已不支持，TUI 启动报配置错误 | 实测 |
| 守护进程持有目录 | TUI 退出后，守护进程仍持有线程工作目录句柄，临时目录短时间无法删除 | 实测 |

## 2. 决策

1. **主来源：App Server 协议（L1）**。应用以 `codex --remote unix://` 启动 TUI，只读客户端经 `codex app-server proxy` + WebSocket 加入同一线程。
2. **不采用 Codex hooks**：无 http 型，每事件起进程；注入会触发用户的 hook 信任审核。
3. **rollout 读取为后备（L2，P1）**：必须过滤开发者/系统消息、AGENTS.md、reasoning。
4. **客户端结构上不能回复服务端请求**；方法白名单 `initialize`、`thread/loaded/list`、`thread/read`、`thread/resume`。
5. **线程绑定**：同目录 + 非临时 + 无父线程 + 创建于启动后 + 未被占用；取最早；`thread/resume` 重试直到 rollout 存在。
6. **启动前执行 `codex app-server daemon start`**（幂等），避免 `--remote` 连接失败（守护进程未运行时 TUI 的行为未验证）。

## 3. 本轮对用户环境的影响（如实记录）

- 共享守护进程由测试中的 TUI 启动（Codex 默认 `daemon_auto_start` 行为），之后保持运行。
- 测试在守护进程中留下若干已结束的测试线程（一条停在待审批状态，未执行任何操作），守护进程重启后消失。
- “Hooks need review” 提示一律用 Esc 跳过，未改变 hook 信任状态。
- 测试写入的 `%TEMP%\act-codex-outside-test.txt` 已删除；`spikes/s1-codex/proj/validate.js` 已恢复原样。
- 消耗了少量 Codex 额度（约 7 次短任务，推理强度 low）。

## 4. 未验证

- 守护进程未运行时 `codex --remote unix://` 的行为。
- `/new`、`/resume` 后的自动重新绑定（已实现，未实机验证）。
- `item/fileChange/requestApproval`（本机 Windows 上 Codex 写工作区外文件用的是 PowerShell 命令，未出现补丁审批）。
- 守护进程与终端环境变量不同对命令的影响。
- `codex queue --thread` 作为中文任务发送通道（阶段 B）。

---

# S2 技术验证：`codex queue`（中文任务发送，2026-11-03）

> 一次性测试会话（临时目录），伪终端运行真实 TUI（`--remote unix://`），只读观察端记录事件。实验代码：`spikes/s1-codex/queue-spike.js`

| 情况 | 结果 |
| --- | --- |
| Codex 空闲 | `codex queue --thread <id> --remote unix:// --message ...` 退出码 0，输出 `Queued message <id> for thread <id>.`；**立即**开始新回合，TUI 中显示为用户消息 |
| 文本保真 | `"a" 100% & ^ caret` 逐字一致到达（以 argv 传递、不经 shell） |
| Codex 忙碌 | 消息排队，**当前回合结束后**自动执行；顺序正确 |
| `--message=<text>` 形式 | 可解析（以 `-` 开头的文本也不会被当作参数） |
| 运行方式 | npm 安装下以 Node 直接运行 `node_modules/@openai/codex/bin/codex.js`（启动器自行设置环境变量），不经 `codex.cmd`/cmd.exe |

未验证：Codex 等待审批时排队的行为（应用在该状态下禁止发送）。

---

# S3 技术验证：TUI 中 `/resume` 时守护进程广播什么（2026-11-03）

> 一次性测试会话；只读观察端未订阅任何线程，只记录收到的通知。实验代码：`spikes/s1-codex/resume-spike.js`

- 窗口 1 创建会话 A 后关闭（A 仍由守护进程加载）。窗口 2 启动 → 新的空会话 B（`thread/started`）。
- 窗口 2 执行 `/resume` 并选择 A：广播 `thread/status/changed` A：`notLoaded` → `idle`（重新加载），以及 `thread/goal/cleared`。**B 没有任何通知**（不会关闭）。
- 在 A 中发消息：A `active` → `idle`，另有临时标题线程的 `thread/started`。
- 这些状态通知**广播给所有连接**，无需订阅。

结论：以“同项目、非临时、非子线程、未被其他标签页观察的线程出现 `notLoaded`/`active`”作为切换信号；被观察线程出现 `notLoaded` 后其订阅失效，需重新 `thread/resume`。

