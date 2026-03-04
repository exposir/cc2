<!--
- [INPUT]: 依赖 /CLAUDE.md 的模块边界与 src/core 会话执行能力
- [OUTPUT]: 提供 cli 子模块的命令入口职责与命令映射
- [POS]: src 目录下的 CLI 命令入口（L2）
- [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
-->

# /src/cli/

> L2 | 父级: /CLAUDE.md

- 主要功能：提供 `cc2` 命令行入口，把 run/session 指令映射到 Orchestrator 与 Conversation Gateway，供终端用户直接使用。
- 核心文件：`cc2.mjs`（命令解析）-> `../core/orchestrator.mjs`（执行闭环）-> `../core/conversation-gateway.mjs`（会话状态）-> `artifacts/p1|p3`（审计与回放）。
- 实现原理：`cc2 run` 支持单次请求执行，`cc2 session start|ask|approve|resume|replay` 支持多轮会话、审批与回放；默认从 `.env` 读取 DeepSeek Key。
- 相关文件：上游 [../core/CLAUDE.md](../core/CLAUDE.md)；上游 [../../tools/phase3-cli-smoke.mjs](../../tools/phase3-cli-smoke.mjs)；包装入口 [../../bin/cc2.mjs](../../bin/cc2.mjs)。
- 调用链路：`node bin/cc2.mjs` -> `src/cli/cc2.mjs` -> `src/core/conversation-gateway.mjs` + `src/core/orchestrator.mjs` -> `artifacts/p1|p3/*`。

## 成员清单

- [cc2.mjs](./cc2.mjs): `cc2` 命令入口，提供 run 与 session 子命令并输出统一 JSON 结果。

[PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
