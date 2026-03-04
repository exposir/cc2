<!--
- [INPUT]: 依赖 /claude-code-2.0/CLAUDE.md 的模块边界与 Phase 文档中的执行门禁
- [OUTPUT]: 提供 scripts 子模块的执行入口、脚本职责与调用约定
- [POS]: claude-code-2.0 模块下的脚本子模块索引（L2）
- [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
-->

# claude-code-2.0/scripts/

> L2 | 父级: /claude-code-2.0/CLAUDE.md

- 主要功能：把 Phase 0-3 门禁转为可执行命令，覆盖基线采样、MVP 闭环、P2 精度增强、P3 会话灰度与 CLI 冒烟验证。
- 核心文件：`phase0-baseline.mjs`（基线统计）-> `phase1-run-request.mjs`（真实请求）-> `phase2-autofix-test.mjs`/`phase2-memory-test.mjs`（P2 缺口验证）-> `phase3-*.mjs`（P3 会话/回放/冲突/报告）-> `phase3-cli-smoke.mjs`（CLI 全链路）。
- 实现原理：脚本统一调用 `core/orchestrator` 与 `core/conversation-gateway`，将每次执行结果落盘到 `artifacts/p1`、`artifacts/p2`、`artifacts/p3`，并按门禁阈值判定是否通过。
- 相关文件：上游 [../../package.json](../../package.json)；同级 [../core/CLAUDE.md](../core/CLAUDE.md)；协议文档 [../../TIL/Claude Code 2.0：Phase 2 执行包（精度增强）.md](../../TIL/Claude%20Code%202.0：Phase%202%20执行包（精度增强）.md)；协议文档 [../../TIL/Claude Code 2.0：Phase 3 执行包（灰度准备）.md](../../TIL/Claude%20Code%202.0：Phase%203%20执行包（灰度准备）.md)。
- 调用链路：`npm run <phase command>` -> `scripts/*.mjs` -> `core/*.mjs` -> `artifacts/p*/` 报告 -> 阶段门禁。

## 成员清单

- [phase0-baseline.mjs](./phase0-baseline.mjs): 读取 Phase 0 NDJSON 样本并生成基线指标、覆盖报告、审计导出与门禁结果。
- [phase0-lint.mjs](./phase0-lint.mjs): 对 `scripts/`、`core/`、`bin/` 下 `.mjs` 文件执行语法检查。
- [phase0-selftest.mjs](./phase0-selftest.mjs): 临时样本端到端验证 Phase 0 脚本输出与门禁。
- [phase1-core-test.mjs](./phase1-core-test.mjs): 执行 Router->Architect->Coder->QA 最小闭环并落盘 session。
- [phase1-approval-gate-e2e.mjs](./phase1-approval-gate-e2e.mjs): 验证未审批状态下的 bypass 会被阻断。
- [phase1-report.mjs](./phase1-report.mjs): 生成 P1 四份交接产物并执行门禁检查。
- [phase1-run-request.mjs](./phase1-run-request.mjs): 真实请求执行入口，支持 DeepSeek、自动修复重试与 changes 落盘。
- [phase2-session-utils.mjs](./phase2-session-utils.mjs): P2 样本落盘工具与记录转换。
- [phase2-ast-patch-test.mjs](./phase2-ast-patch-test.mjs): `replace_ast_node` 主路径测试。
- [phase2-llm-plan-test.mjs](./phase2-llm-plan-test.mjs): LLM 计划/补丁结构化输出测试。
- [phase2-nl-changes-test.mjs](./phase2-nl-changes-test.mjs): 自然语言到 `changes[]` 解析与澄清分支测试。
- [phase2-rollback-test.mjs](./phase2-rollback-test.mjs): 回滚成功、幂等与冲突检测测试。
- [phase2-autofix-test.mjs](./phase2-autofix-test.mjs): QA 失败后自动修复闭环测试。
- [phase2-memory-test.mjs](./phase2-memory-test.mjs): 记忆检索默认路径与低置信扩检测试。
- [phase2-report.mjs](./phase2-report.mjs): 生成 P2 四份交接产物与门禁汇总。
- [phase3-session-utils.mjs](./phase3-session-utils.mjs): P3 样本落盘工具与记录转换。
- [phase3-dialogue-session-test.mjs](./phase3-dialogue-session-test.mjs): 多轮会话澄清恢复测试。
- [phase3-replay-test.mjs](./phase3-replay-test.mjs): 会话回放一致性测试。
- [phase3-conflict-test.mjs](./phase3-conflict-test.mjs): 冲突触发降级测试。
- [phase3-report.mjs](./phase3-report.mjs): 生成 P3 四份交接产物与门禁汇总。
- [phase3-cli-smoke.mjs](./phase3-cli-smoke.mjs): `cc2` run/session 全链路冒烟测试。

[PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
