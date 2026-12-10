# CLI 兼容矩阵

| Agent | 版本 | 运行形态 | 事件来源 | 工具时间线 | 审批提示 | Agent 文本 | 证据 | 状态 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Codex CLI | 0.166.0（Windows，npm 安装；守护进程 0.166.0） | 阶段 A：用户终端 `codex --remote unix://` + 侧边栏 | App Server 协议（共享守护进程，只读重新加入） | 支持（T0：读取/列出/搜索/命令/文件修改/MCP/网络） | 支持（命令审批；补丁审批未实测） | 原文显示（翻译待 M2） | 真实 TUI 端到端（伪终端）+ 真实流量回放 | 部分验证（Windows Terminal 实机启动待人工） |
| Claude Code | 2.1.318（Windows，npm 安装） | 用户终端 `claude --settings <hook 设置>` + 侧边栏 | http hook + 转录中的拒绝/中断标记 | 支持（T0：读取/写入/修改/搜索/命令/MCP/子 Agent） | 支持（`PermissionRequest`；拒绝经转录约 0.5 s 显示） | 译文（M2）；提问中英对照 | **交互式 TUI** 真实端到端（伪终端）+ 真实 hook 与转录样本回放 | 已验证（不支持连接已有会话、不支持从应用发送） |

| Codex CLI（会话记录模式） | 0.166.0 | 任何程序启动：普通 `codex`（进程内服务）、Codex / ChatGPT 桌面版 | rollout 文件只读增量读取（`session_meta` + `event_msg`） | 支持（完成时出现；无“进行中”） | **不支持**（rollout 不记录审批请求）；拒绝/中断后显示结果 | 译文（M2） | 真实普通 `codex` TUI 端到端（伪终端）+ 按实测字段构造的离线测试 | 已验证（只读，不能发送） |
| Claude Code（会话记录模式） | 2.1.318 | 任何程序启动：普通 `claude`（无 hook）、Pebrel、Agent SDK | 会话转录只读增量读取（主对话 user/assistant 记录） | 支持 | **不支持**（转录不记录打开中的审批）；拒绝约 0.5 s 显示 | 译文（M2）；提问中英对照 | 真实普通 `claude` 交互式 TUI 端到端（含拒绝）+ 真实脱敏转录样本 | 已验证（只读，不能发送） |

说明：未列出的版本均视为未验证。Codex 升级后需：

1. `codex app-server generate-ts --out <dir>` 并与 `spikes/s0/codex-schema/` 对比关键类型（ThreadItem、CommandAction、审批请求参数）。
2. `ACT_REAL_CLI=1 npx vitest run tests/e2e`。
3. 更新本表。
