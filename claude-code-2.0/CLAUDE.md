<!--
- [INPUT]: 依赖 /CLAUDE.md 的全局架构约束与 Claude Code 2.0 执行文档
- [OUTPUT]: 提供 claude-code-2.0 模块的代码组织、职责边界与脚本入口索引
- [POS]: Claude Code 2.0 项目代码目录的 L2 入口
- [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
-->

# claude-code-2.0/

> L2 | 父级: /CLAUDE.md

- 主要功能：集中存放 Claude Code 2.0 的执行内核、验证脚本与 CLI 入口，服务 Phase 0-P3 的开发、验收与门禁检查。
- 核心文件：`core/orchestrator.mjs`（闭环调度+自动修复）-> `core/conversation-gateway.mjs`（多轮会话）-> `core/memory-store.mjs`（向量检索）-> `scripts/phase2|3-*.mjs`（阶段测试与报告）-> `bin/cc2.mjs`（用户 CLI）。
- 实现原理：核心层支持 `text_patch`/`replace_ast_node`、LLM `changes[]` 结构化、回滚幂等、QA 重试闭环与会话回放；脚本层负责跑测试、汇总门禁并输出 `artifacts/p1`、`artifacts/p2`、`artifacts/p3`。
- 相关文件：上游 [CLAUDE.md](../CLAUDE.md)；上游 [TIL/Claude Code 2.0：Phase 2 执行包（精度增强）.md](../TIL/Claude%20Code%202.0：Phase%202%20执行包（精度增强）.md)；上游 [TIL/Claude Code 2.0：Phase 3 执行包（灰度准备）.md](../TIL/Claude%20Code%202.0：Phase%203%20执行包（灰度准备）.md)；同级 [core/CLAUDE.md](./core/CLAUDE.md)；同级 [scripts/CLAUDE.md](./scripts/CLAUDE.md)；同级 [bin/CLAUDE.md](./bin/CLAUDE.md)。
- 调用链路：`package.json scripts/bin` -> `scripts/*.mjs`/`bin/cc2.mjs` -> `core/*.mjs` -> `artifacts/p1|p2|p3/*` -> Phase 门禁。

## 成员清单

- [core/CLAUDE.md](./core/CLAUDE.md): core 子模块索引与职责说明。
- [scripts/CLAUDE.md](./scripts/CLAUDE.md): scripts 子模块索引与验收命令映射。
- [bin/CLAUDE.md](./bin/CLAUDE.md): CLI 子模块索引与命令语义说明。
- [core/orchestrator.mjs](./core/orchestrator.mjs): Router/Architect/Coder/QA 总调度，含自动修复重试与记忆注入。
- [core/conversation-gateway.mjs](./core/conversation-gateway.mjs): 多轮会话状态、澄清恢复、审批挂起与回放摘要。
- [core/memory-store.mjs](./core/memory-store.mjs): 本地向量检索与低置信扩检（`k=2` -> `k=5`）。
- [core/approval-gate.mjs](./core/approval-gate.mjs): 审批状态机与未审批阻断逻辑。
- [core/router.mjs](./core/router.mjs): 意图分类与动态上下文构建。
- [core/architect.mjs](./core/architect.mjs): 实现计划草拟与 LLM 计划转换。
- [core/coder.mjs](./core/coder.mjs): `text_patch`/`replace_ast_node` 执行与 patch trace 输出。
- [core/qa.mjs](./core/qa.mjs): 静态检查与测试命令执行验证。
- [core/deepseek-provider.mjs](./core/deepseek-provider.mjs): DeepSeek API 适配器，支持记忆提示与重试反馈。
- [core/llm-adapter.mjs](./core/llm-adapter.mjs): LLM 输出归一化、Schema 校验与 `changes[]` 生成。
- [core/rollback-store.mjs](./core/rollback-store.mjs): 回滚事务存储、冲突检测与幂等回滚。
- [core/constants.mjs](./core/constants.mjs): 统一意图/阻塞码/错误码契约。
- [scripts/phase1-run-request.mjs](./scripts/phase1-run-request.mjs): 真实请求入口，支持自动修复重试与 changes 落盘。
- [scripts/phase2-autofix-test.mjs](./scripts/phase2-autofix-test.mjs): QA 失败后自动修复闭环测试。
- [scripts/phase2-memory-test.mjs](./scripts/phase2-memory-test.mjs): 记忆检索与低置信扩检测试。
- [scripts/phase2-report.mjs](./scripts/phase2-report.mjs): P2 门禁汇总与交接产物生成。
- [scripts/phase3-dialogue-session-test.mjs](./scripts/phase3-dialogue-session-test.mjs): 多轮对话与澄清恢复测试。
- [scripts/phase3-replay-test.mjs](./scripts/phase3-replay-test.mjs): 会话回放一致性测试。
- [scripts/phase3-conflict-test.mjs](./scripts/phase3-conflict-test.mjs): 冲突触发降级测试。
- [scripts/phase3-report.mjs](./scripts/phase3-report.mjs): P3 门禁汇总与交接产物生成。
- [scripts/phase3-cli-smoke.mjs](./scripts/phase3-cli-smoke.mjs): `cc2` 命令端到端冒烟测试。
- [scripts/phase3-session-utils.mjs](./scripts/phase3-session-utils.mjs): P3 样本落盘与记录转换工具。
- [bin/cc2.mjs](./bin/cc2.mjs): 用户命令行入口，支持 `run/session start|ask|approve|resume|replay`。

[PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
