<!--
- [INPUT]: 依赖 /claude-code-2.0/CLAUDE.md 的模块边界与 Phase 2/3 执行包契约
- [OUTPUT]: 提供 core 子模块的职责分层、调用链路与成员清单
- [POS]: claude-code-2.0 的执行内核模块（Router/Architect/Coder/QA/Orchestrator/Memory/Conversation）
- [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
-->

# claude-code-2.0/core/

> L2 | 父级: /claude-code-2.0/CLAUDE.md

- 主要功能：实现 Phase 1-3 的执行内核，覆盖意图路由、LLM 结构化、审批门禁、代码改写、QA 验证、自动修复重试、向量记忆与多轮会话。
- 核心文件：`router.mjs`（请求路由）-> `architect.mjs`（计划生成）-> `orchestrator.mjs`（总编排+自动修复）-> `coder.mjs`/`qa.mjs`（执行与验证）-> `rollback-store.mjs`（事务回滚）-> `conversation-gateway.mjs`（会话状态）。
- 实现原理：Orchestrator 顺序驱动 Router/Architect/Coder/QA，审批门禁在 Coder 前强制阻断；LLM 输出先经 `llm-adapter` 校验；QA 失败可触发 `max_retry` 自动修复；记忆检索按 `k=2` 默认与低置信扩检；会话状态落盘支持回放。
- 相关文件：上游 [../scripts/phase1-run-request.mjs](../scripts/phase1-run-request.mjs)；上游 [../scripts/phase2-autofix-test.mjs](../scripts/phase2-autofix-test.mjs)；上游 [../scripts/phase3-dialogue-session-test.mjs](../scripts/phase3-dialogue-session-test.mjs)；协议文档 [../../TIL/Claude Code 2.0：Phase 3 执行包（灰度准备）.md](../../TIL/Claude%20Code%202.0：Phase%203%20执行包（灰度准备）.md)。
- 调用链路：`scripts/*`/`bin/cc2.mjs` -> `orchestrator.mjs` + `conversation-gateway.mjs` -> `router/architect/llm-adapter/coder/qa/rollback-store/memory-store` -> `artifacts/p1|p2|p3/*`。

## 成员清单

- [constants.mjs](./constants.mjs): 统一意图、阻塞码、错误码与 ID 生成。
- [router.mjs](./router.mjs): 请求意图分类与动态上下文构建。
- [architect.mjs](./architect.mjs): 实现计划草拟、审批事件与 LLM/规则双路径计划生成。
- [approval-gate.mjs](./approval-gate.mjs): 审批状态机与可执行性判断。
- [coder.mjs](./coder.mjs): `text_patch`/`replace_ast_node` 执行、patch trace 与快照组装。
- [qa.mjs](./qa.mjs): 静态检查、测试命令编排执行与验证报告。
- [deepseek-provider.mjs](./deepseek-provider.mjs): DeepSeek `chat/completions` 调用与 `changes[]` 归一化。
- [llm-adapter.mjs](./llm-adapter.mjs): LLM 输出归一化、Schema 校验与结构化 `changes[]` 生成。
- [rollback-store.mjs](./rollback-store.mjs): 回滚快照存储、冲突检测与幂等回滚。
- [memory-store.mjs](./memory-store.mjs): 本地向量检索与低置信扩检。
- [conversation-gateway.mjs](./conversation-gateway.mjs): 多轮会话持久化、澄清恢复、审批挂起、回放摘要。
- [orchestrator.mjs](./orchestrator.mjs): 闭环总调度、澄清分支、自动修复重试与记忆注入。

[PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
