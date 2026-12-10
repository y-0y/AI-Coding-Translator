> **2026-11-04：已恢复。** Claude Code 适配已迁回 `src/main/sources/claude/`（hook 接收、启动器、映射、转录拒绝/中断信号）与 `src/main/translation/templates/claude.ts`，测试在 `tests/`。本目录仅作历史参考，不再维护。

# Claude Code 适配（已暂缓）

2026-11-03 决定先以 Codex CLI 为主集成目标。本目录保存已实现并验证过的 Claude Code 适配，**不参与构建、类型检查与测试**。

## 内容

| 文件 | 原位置 | 说明 |
| --- | --- | --- |
| `src/hook-server.ts` | `src/main/sources/` | localhost http hook 接收服务（立即空 204，永不决定） |
| `src/claude-launcher.ts` | `src/main/sources/` | `--settings` 单次注入 http hook；终端启动部分已提取为 `src/main/terminal/external-terminal.ts` |
| `src/claude-mapper.ts` | `src/main/sources/` | hook 载荷 → 统一事件 |
| `src/claude-templates.ts` | `src/main/translation/templates/claude.ts` | T0 模板 |
| `tests/*` | `tests/unit`、`tests/integration`、`tests/e2e` | 单元、集成、真实 `claude -p` 端到端 |
| `fixtures/claude-hooks/` | `tests/fixtures/` | 真实脱敏 hook 序列 |

验证结论见 `docs/SPIKE_REPORT.md` 的 S0 一节；历史测试结果见 `docs/TEST_REPORT.md` 附录。

## 恢复步骤

1. 将 `src/*` 移回 `src/main/sources/claude/`（模板移回 `src/main/translation/templates/claude.ts`），修正相对导入路径。
2. `claude-launcher.ts` 改用 `src/main/terminal/external-terminal.ts` 中的 `buildLaunchScript`、`openInTerminal`、`resolveCli`。
3. 在 `SessionManager` 中按 Agent 区分会话来源（Codex：`CodexObserver`；Claude：hook 服务 + `ClaudeHookMapper`），`SessionSummary.link` 增加 Claude 的状态映射。
4. 将测试与夹具移回 `tests/`，`loadFixture('claude-hooks', name)`。
5. 完成交互模式人工验证（TEST_REPORT 附录第 5 节列出的项目）。

已知：`src/` 中的文件引用旧的相对路径（`../../shared/types` 等），直接编译会失败，这是预期的。
