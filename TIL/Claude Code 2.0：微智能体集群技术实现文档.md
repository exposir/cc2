<!--
- [INPUT]: 依赖 Claude Code 2.0 架构提案与现有 Agent 工程实践
- [OUTPUT]: 本文档提供 Claude Code 2.0 微智能体集群的可落地技术实现规范
- [POS]: TIL 模块下的 架构实现与工程落地文档
- [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
-->

# Claude Code 2.0：微智能体集群技术实现文档

## 执行包导航（异步开发）

- [Claude Code 2.0：Phase 间衔接矩阵.md](./Claude%20Code%202.0：Phase%20间衔接矩阵.md)
- [Claude Code 2.0：Phase 0 执行包（基线建设）.md](./Claude%20Code%202.0：Phase%200%20执行包（基线建设）.md)
- [Claude Code 2.0：Phase 1 执行包（MVP闭环）.md](./Claude%20Code%202.0：Phase%201%20执行包（MVP闭环）.md)
- [Claude Code 2.0：Phase 2 执行包（精度增强）.md](./Claude%20Code%202.0：Phase%202%20执行包（精度增强）.md)
- [Claude Code 2.0：Phase 3 执行包（灰度准备）.md](./Claude%20Code%202.0：Phase%203%20执行包（灰度准备）.md)

## 1. 文档目标

本文档定义 Claude Code 2.0 的工程化落地方案，目标是：

- 在不牺牲可控性的前提下提升代码修改质量与一致性。
- 以多智能体编排替代单体提示词堆叠，降低上下文膨胀。
- 用事件驱动状态反馈替代模型显式 UI 维护。

不在本文档覆盖范围：

- 编辑器视觉层与复杂前端设计细节。
- 训练侧模型优化细节。
- 跨团队组织流程设计。

在本文档覆盖范围内：

- CLI/终端形态的多轮对话协议（会话状态、澄清回合、审批回合）。
- LLM 推理层与执行层之间的结构化契约（`plan`/`changes[]`）。

## 2. 系统总览

系统分为三层：

1. Router Gateway（路由层）
2. Micro-Agent Swarm（执行层）
3. Infrastructure Layer（基础设施层）

```mermaid
flowchart LR
    U["User Request"] --> R["Router Gateway"]
    R --> S["Scout Agent"]
    R --> A["Architect Agent"]
    R --> C["Coder Agent"]
    C --> Q["QA Agent"]
    Q --> C
    A --> C
    S --> A
    R --> M["Vector Memory"]
    S --> M
    A --> M
    C --> M
    R --> E["Event Stream"]
    S --> E
    A --> E
    C --> E
    Q --> E
```

## 3. 核心模块职责

### 3.1 Router Gateway

职责：输入解析、意图分类、上下文裁剪、任务派发。

关键能力：

- `classify_intent(request)`：输出 `query|design|code_change|chat|mixed`。
- `build_dynamic_context(session_id, intent)`：按需拼装上下文，不加载全量守则。
- `dispatch(plan)`：启动目标 Agent 链路并注入执行预算。

约束：

- 不直接改代码。
- 不执行测试。
- 必须记录请求级 Trace ID。

### 3.2 Scout Agent

职责：语义检索、依赖追踪、上下文地图生成。

工具契约：

- `semantic_codebase_search(query, top_k)`
- `get_file_ast(path)`
- `trace_dependency(symbol)`

输出：

- `ContextMap`（JSON）
- `RiskHints`（潜在影响点）

### 3.3 Architect Agent

职责：需求拆解、跨文件方案设计、变更边界定义。

工具契约：

- `draft_implementation_plan(context_map, user_goal)`
- `generate_plan_with_llm(context_map, user_goal, constraints)` // 由 LLM 生成结构化计划草案
- `synthesize_changes_with_llm(plan, context_map)` // 由 LLM 直接产出 machine-readable `changes[]`
- `request_user_review(plan_id)`
- `mark_plan_decision(plan_id, decision)` // decision: approved | rejected

输出：

- `ImplementationPlan`（结构化 markdown + machine-readable metadata）
- `ChangeDraft[]`（可直接交给 Coder 的 `changes[]` 草案）

### 3.4 Coder Agent

职责：按计划执行代码修改与必要命令。

工具契约：

- `text_patch(file, diff_hunk)` // Phase 1 默认修改器
- `replace_ast_node(file, node_id, new_code)`
- `execute_shell_script(script, cwd)`

约束：

- 仅消费已批准的 `ImplementationPlan`。
- 不允许自行扩展需求范围。
- `text_patch` 仅用于 Phase 1，进入 Phase 2 后默认切换到 AST 修改。

输出：

- `PatchSet`（文件差异）
- `CommandLog`（执行命令与结果）

### 3.5 QA Agent

职责：静态检查、测试执行、失败回传。

工具契约：

- `run_static_analysis()`
- `run_test_suite(target)`
- `browser_headless_check(url, action_script)`

机制：

- 若失败，生成 `VerificationReport` 并回传 Coder。
- 循环次数超过预算即中止并抛出用户可见摘要。

### 3.6 冻结接口范围（V1）

以下接口列为 V1 冻结范围，跨阶段实现必须保持签名和语义稳定：

- `classify_intent`
- `build_dynamic_context`
- `dispatch`
- `draft_implementation_plan`
- `request_user_review`
- `mark_plan_decision`
- `text_patch`
- `replace_ast_node`
- `run_static_analysis`
- `run_test_suite`
- `generate_plan_with_llm`
- `synthesize_changes_with_llm`
- `start_conversation_session`
- `append_conversation_turn`
- `resolve_clarification_turn`

说明：

- `execute_shell_script`、`semantic_codebase_search`、`get_file_ast`、`trace_dependency`、`browser_headless_check` 属于扩展接口，不纳入 V1 冻结范围，但需保持向后兼容适配层。

### 3.7 Conversation Gateway（CLI 交互层）

职责：承接自然语言输入、多轮上下文与审批交互，不直接写代码。

工具契约：

- `start_conversation_session(user_id, workspace)`：创建会话并返回 `session_id`。
- `append_conversation_turn(session_id, role, content)`：写入一轮用户/系统消息。
- `resolve_clarification_turn(session_id, turn_id, answer)`：对澄清问题给出答案并恢复执行流。
- `materialize_structured_request(session_id)`：把多轮语义压缩为单次执行请求（含 `changes[]` 草案）。

约束：

- 会话层只负责“理解与编排”，不得绕过审批门禁直接触发 Coder。
- 会话上下文必须可回放，任何自动改写都要带 `trace_id`。

## 4. 数据契约（必须）

### 4.1 ContextMap

```json
{
  "trace_id": "uuid",
  "goal": "string",
  "affected_files": ["path"],
  "symbols": ["name"],
  "dependencies": [{"from": "a", "to": "b"}],
  "risk_hints": ["string"]
}
```

### 4.2 ImplementationPlan

```json
{
  "plan_id": "uuid",
  "trace_id": "uuid",
  "changes": [
    {
      "change_id": "uuid",
      "plan_item_id": "string",
      "file": "path",
      "action": "modify|create|delete",
      "summary": "string"
    }
  ],
  "verification": {
    "automated": ["cmd"],
    "manual": ["step"]
  },
  "requires_user_review": true
}
```

### 4.3 PatchSet

```json
{
  "trace_id": "uuid",
  "plan_id": "uuid",
  "patch_batch_id": "uuid",
  "patches": [
    {
      "change_id": "uuid",
      "plan_item_id": "string",
      "file": "path",
      "diff": "unified_diff",
      "applied_by": "text_patch|replace_ast_node"
    }
  ]
}
```

### 4.4 VerificationReport

```json
{
  "trace_id": "uuid",
  "status": "pass|fail",
  "static_analysis": "pass|fail",
  "tests": [{"name": "string", "status": "pass|fail"}],
  "ui_checks": [{"case": "string", "status": "pass|fail"}],
  "errors": ["stack_or_message"]
}
```

### 4.5 文档衔接契约（Phase Execution Packs）

为支持“单 Phase 即可开发 + Phase 间可衔接”，新增文档契约字段：

- `phase_contract_version`：每份 Phase 执行包强制声明版本（如 `CC2-P1-v1`）。
- `handoff_artifact_manifest`：Phase 交接产物清单，字段至少包含 `artifact_id/name/producer_phase/consumer_phase/path_or_ref/status`。
- `blocker_code`：跨 Phase 阻塞统一错误码，必须携带 owner 与 next_action。

### 4.6 NLStructuredRequest（自然语言结构化请求）

```json
{
  "session_id": "uuid",
  "trace_id": "uuid",
  "user_goal": "string",
  "intent": "query|design|code_change|chat|mixed",
  "clarifications": [{"question": "string", "answer": "string"}],
  "changes": [
    {
      "change_id": "uuid",
      "target_path": "path",
      "find": "string",
      "replace": "string",
      "tool": "text_patch|replace_ast_node"
    }
  ],
  "qa_commands": ["cmd"]
}
```

规则：

- `changes[]` 为空且 `intent=code_change` 时，必须进入澄清回合，不得直接执行。
- 结构化输出必须通过 JSON Schema 校验（失败进入 `E_NL_PARSE_UNSTABLE`）。

### 4.7 ConversationSession

```json
{
  "session_id": "uuid",
  "user_id": "string",
  "workspace": "path",
  "status": "active|waiting_clarification|waiting_review|closed",
  "turns": [
    {"turn_id": "uuid", "role": "user|assistant|system", "content": "string", "at": "iso8601"}
  ],
  "linked_trace_ids": ["uuid"],
  "last_structured_request_id": "uuid"
}
```

## 5. 状态事件流

系统状态由事件驱动，不要求模型主动维护 UI。

事件定义：

- `RequestAccepted(trace_id)`
- `ConversationTurnReceived(session_id, turn_id)`
- `ClarificationRequested(trace_id, question)`
- `ClarificationResolved(trace_id, turn_id)`
- `PlanReviewRequested(trace_id, plan_id)`
- `PlanApproved(trace_id, plan_id)`
- `PlanRejected(trace_id, plan_id, reason)`
- `AgentActivated(trace_id, agent)`
- `ToolCalled(trace_id, agent, tool)`
- `PatchGenerated(trace_id, file)`
- `ChangesSynthesized(trace_id, count)`
- `VerificationFailed(trace_id, summary)`
- `VerificationPassed(trace_id)`
- `RequestCompleted(trace_id)`

### 5.1 Orchestrator 状态机（硬规则）

状态集合：

- `IDLE`
- `ROUTING`
- `SCOUTING`
- `PLANNING`
- `WAITING_CLARIFICATION`
- `WAITING_REVIEW`
- `CODING`
- `VERIFYING`
- `RECOVERY`
- `COMPLETED`
- `FAILED`

事件到状态转移（不可漂移）：

| 当前状态 | 事件 | 下一状态 | 硬规则 |
| --- | --- | --- | --- |
| `IDLE` | `RequestAccepted` | `ROUTING` | 创建 `trace_id`，写入起始审计事件 |
| `ROUTING` | `IntentClassified(code_change)` | `SCOUTING` | 代码改动请求必须先过 Scout |
| `ROUTING` | `IntentClassified(query/chat)` | `COMPLETED` | 查询类直出，不进入编码链路 |
| `SCOUTING` | `ContextMapReady` | `PLANNING` | 上下文地图缺失则转 `FAILED` |
| `PLANNING` | `ClarificationRequested` | `WAITING_CLARIFICATION` | `changes[]` 信息不足必须先澄清 |
| `WAITING_CLARIFICATION` | `ClarificationResolved` | `PLANNING` | 重新生成结构化计划与 `changes[]` |
| `PLANNING` | `PlanReviewRequested` | `WAITING_REVIEW` | 触发用户审批门禁 |
| `WAITING_REVIEW` | `PlanApproved` | `CODING` | 未批准不得进入 `CODING` |
| `WAITING_REVIEW` | `PlanRejected` | `PLANNING` | 回到规划阶段重做方案 |
| `CODING` | `PatchGenerated` | `VERIFYING` | 记录 `patch_batch_id` |
| `VERIFYING` | `VerificationPassed` | `COMPLETED` | 标记请求完成 |
| `VERIFYING` | `VerificationFailed && retry < max_retry` | `CODING` | 进入修复循环 |
| `VERIFYING` | `VerificationFailed && retry >= max_retry` | `RECOVERY` | 超预算转恢复 |
| `RECOVERY` | `RollbackSucceeded` | `FAILED` | 以失败态结束并给人工摘要 |
| `RECOVERY` | `RollbackConflict` | `FAILED` | 停止自动回滚并标记冲突 |

超时与重试规则：

- `WAITING_REVIEW` 超时：默认 `review_timeout_ms=24h`，超时进入 `FAILED`，原因 `E_REVIEW_TIMEOUT`。
- `WAITING_CLARIFICATION` 超时：默认 `clarification_timeout_ms=2h`，超时进入 `FAILED`，原因 `E_CLARIFICATION_TIMEOUT`。
- `CODING/VERIFYING` 超时：单轮超时进入 `RECOVERY`，原因 `E_STEP_TIMEOUT`。
- 全局重试：`max_retry=3`，达到上限不再自动重试。

示例：

```ts
SwarmEvents.on('PlanApproved', ({ planId }) => {
  StatusBus.emit('plan_approved', planId);
  Orchestrator.unblock('Coder');
});

SwarmEvents.on('PlanRejected', ({ planId, reason }) => {
  StatusBus.emit('plan_rejected', { planId, reason });
  Orchestrator.routeTo('Architect');
});

SwarmEvents.on('AgentActivated', ({ agent }) => {
  if (agent === 'Architect') StatusBus.emit('planning');
  if (agent === 'Coder') StatusBus.emit('coding');
  if (agent === 'QA') StatusBus.emit('verifying');
});

SwarmEvents.on('PatchGenerated', ({ file }) => {
  StatusBus.emit('file_updated', file);
});
```

## 6. 失败恢复与边界控制

### 6.1 Coder ↔ QA 闭环预算

- 最大循环轮次：`max_retry = 3`
- 最大执行时长：`max_duration_ms`
- 最大 token 成本：`max_token_budget`

任一阈值超限时：

- 终止自治闭环。
- 输出失败摘要与建议人工介入点。

### 6.2 回滚策略

- 事务粒度：以 `trace_id + patch_batch_id` 作为原子回滚单元。
- 每次 Coder 执行前创建事务快照，并记录 `rollback_id`。
- QA 失败且不可恢复时，回滚到“当前 trace 最近一次已验证通过快照”，禁止跨 trace 回滚。
- 幂等规则：同一 `rollback_id` 重复执行不得产生二次副作用。
- 并发规则：若目标文件已被其他 trace 修改，当前 trace 转入冲突状态并停止自动回滚。
- 回滚事件与冲突事件必须写入审计日志。

### 6.3 安全边界

- Agent 使用 capability token 分权，不共享高危工具权限。
- Shell 工具默认 denylist + allowlist 双层限制。
- 外部 URL 访问记录来源与调用链。

#### 6.3.1 Agent 权限矩阵（最小权限）

| Agent | 允许工具 | 禁止工具 | 文件访问范围 |
| --- | --- | --- | --- |
| Router | `classify_intent`, `build_dynamic_context`, `dispatch` | 任何写入与 Shell 执行 | 只读会话元数据 |
| Scout | `semantic_codebase_search`, `get_file_ast`, `trace_dependency` | `text_patch`, `replace_ast_node`, `execute_shell_script` | 仓库只读 |
| Architect | `draft_implementation_plan`, `request_user_review`, `mark_plan_decision` | 任何代码写入与 Shell 执行 | 方案文档目录 + 只读代码 |
| Coder | `text_patch`, `replace_ast_node`, `execute_shell_script` | 用户审批工具 | 仅 `ImplementationPlan.changes.file` 白名单 |
| QA | `run_static_analysis`, `run_test_suite`, `browser_headless_check` | 任意代码写入工具 | 测试工作目录只读 + 临时产物目录写入 |

#### 6.3.2 Coder Shell 命令边界

- allowlist：构建、测试、格式化、包管理安装（非全局）等安全命令。
- denylist：系统级破坏命令、网络横向扫描、权限提升相关命令。
- 默认策略：不在 allowlist 的命令一律拒绝，并生成审计事件。

### 6.4 错误码与幂等规范（避免实现分歧）

工具错误码：

| 错误码 | 适用工具 | 含义 | 默认处理 |
| --- | --- | --- | --- |
| `E_TOOL_TIMEOUT` | 全工具 | 工具执行超时 | 重试 1 次，仍失败则上抛 |
| `E_INVALID_ARGS` | 全工具 | 参数不满足契约 | 直接失败，不重试 |
| `E_PERMISSION_DENIED` | `execute_shell_script` 等 | 越权调用 | 直接失败并审计 |
| `E_PATCH_CONFLICT` | `text_patch`/`replace_ast_node` | 目标内容已变化 | 转入冲突降级流程 |
| `E_AST_UNSUPPORTED` | `replace_ast_node` | AST 解析或节点定位失败 | Phase 2 可降级到 `text_patch` |
| `E_TEST_ENV` | `run_test_suite` | 测试环境不可用 | 标记环境故障并终止闭环 |
| `E_NL_PARSE_UNSTABLE` | `generate_plan_with_llm`/`synthesize_changes_with_llm` | 自然语言未稳定解析为结构化 `changes[]` | 进入澄清回合，不直接执行 |
| `E_LLM_SCHEMA_MISMATCH` | `generate_plan_with_llm`/`synthesize_changes_with_llm` | LLM 输出不满足 JSON Schema | 自动重试 1 次，失败则人工确认 |

事件错误码：

| 错误码 | 触发事件 | 含义 |
| --- | --- | --- |
| `E_REVIEW_TIMEOUT` | `PlanReviewRequested` | 审批等待超时 |
| `E_CLARIFICATION_TIMEOUT` | `ClarificationRequested` | 澄清回合等待超时 |
| `E_GATE_BYPASS` | `PlanApproved` 前触发编码 | 审批门禁绕过 |
| `E_ROLLBACK_DUP` | `RollbackRequested` | 重复 `rollback_id` 请求 |
| `E_ROLLBACK_CONFLICT` | `RollbackConflict` | 回滚时检测到并发冲突 |
| `E_BUDGET_EXCEEDED` | `VerificationFailed` 循环中 | 重试或 token 预算超限 |

幂等键规范：

- 请求幂等键：`request_id`
- 计划决策幂等键：`plan_id + decision_version`
- 补丁批次幂等键：`trace_id + patch_batch_id`
- 回滚幂等键：`rollback_id`

幂等规则：

- 同一幂等键重复提交必须返回同一语义结果。
- 重复回滚请求不得触发二次文件修改。
- 冲突态下拒绝自动重放，必须生成人工介入摘要。

## 7. 记忆层实现

### 7.1 存储

- 本地向量库：`sqlite-vss`（默认）或 `Qdrant`（可选）。
- 索引对象：规范片段、历史错误根因、用户偏好、关键设计决策。

### 7.2 提取

- Router 阶段按意图检索 Top-K（默认 `k=2`）。
- 检索结果附带 `source`, `timestamp`, `confidence`。
- 过期规则：超过阈值的记忆项降权而非硬删除。
- 低置信兜底：若 Top-K 平均 `confidence` 低于阈值（例如 0.55），触发 `Scout` 扩展检索并降级记忆注入权重。
- 冷启动兜底：若检索为空，直接进入“无记忆模式”，由 Architect 产出保守方案并强制请求用户确认。
- 对话兜底：若连续两轮澄清后仍无法稳定生成 `changes[]`，强制转人工计划审阅。

## 8. 分阶段落地计划

### Phase 0（基线建设）

- 建立 Trace、事件审计、请求级质量与成本采样。
- 样本量门禁：`>=300` 且覆盖 `query/design/code_change`。
- 未达门禁不进入正式开发阶段。

### Phase 1（MVP）

- Router + Architect + Coder + QA 基础链路。
- 文本级改写（`text_patch`，先不做 AST 节点替换）。
- 基础测试闭环与失败摘要。

### Phase 2

- 引入 AST 精准修改能力。
- 引入 Vector Memory 检索注入。
- 引入 LLM 计划/补丁生成（`generate_plan_with_llm` + `synthesize_changes_with_llm`）。
- 引入自然语言到 `changes[]` 的结构化请求链路。

### Phase 3

- 完整自治修复策略。
- 多语言 AST 统一抽象层。
- 高级回放与根因分析能力。
- 多轮对话式编程交互（会话状态、澄清回合、恢复执行）。

## 9. 测试执行清单（阶段门禁必跑）

### 9.1 Phase 0 必跑

- `pnpm run lint`（若仓库无该命令，替换为等效静态检查命令）
- `pnpm run test`（若仓库无该命令，至少跑核心 smoke tests）
- `pnpm run metrics:baseline`（采样与基线汇总脚本）

通过门槛：

- 采样请求数 `>=300`
- 三类任务覆盖完整
- 基线报告完整输出成功率、回归率、P95、成本

### 9.2 Phase 1 必跑

- `pnpm run lint`
- `pnpm run test:core`
- `pnpm run e2e:approval-gate`

通过门槛：

- 成功率 `>=60%`
- 用户确认通过率不低于基线系统
- 审批绕过 `=0`
- 成本 `<=1.8x` 基线

### 9.3 Phase 2 必跑

- `pnpm run lint`
- `pnpm run test:core`
- `pnpm run test:ast-patch`
- `pnpm run test:rollback`
- `pnpm run test:llm-plan`
- `pnpm run test:nl-changes`

通过门槛：

- 误改率较 Phase 1 降低 `>=30%`
- 回滚成功率 `>=99%`
- 成本 `<=2.3x` 基线
- `changes[]` Schema 校验通过率 `>=95%`

### 9.4 Phase 3 必跑

- `pnpm run lint`
- `pnpm run test`
- `pnpm run test:replay`
- `pnpm run test:conflict`
- `pnpm run test:dialogue-session`

通过门槛：

- First Pass `>=65%`
- Regression `<= 基线 70%`
- 用户确认通过率较基线提升，人工接管率较基线下降
- P95 `<= 基线 1.3x`
- 成本回落 `<=1.6x` 基线
- 会话恢复成功率 `>=99%`

### 9.5 必测验收用例（所有阶段都保留）

1. 未 `PlanApproved` 时 Coder 必须被阻断。
2. 同一 `rollback_id` 重放无副作用。
3. 并发冲突触发降级并停止自动回滚。
4. 低置信记忆触发 Scout 扩检并降权注入。
5. Fix Iterations 超预算后闭环中止并输出人工介入摘要。

## 10. 指标体系（验收标准）

### 10.1 北极星指标（Outcome）

- 用户确认通过率（User Acceptance Rate）
- 人工接管率（Human Handoff Rate）
- 首次通过率（First Pass Rate）
- 回归缺陷率（Regression Rate）

### 10.2 过程指标（Leading）

- 平均修复轮次（Fix Iterations）
- 审批门禁绕过次数
- 回滚成功率

### 10.3 护栏指标（Guardrail）

- P95 响应时延
- 单请求 token 成本

统计口径（统一按滚动 7 天窗口，每日计算、每周评审）：

- User Acceptance Rate = `用户确认通过的请求数 / 已完成请求数`。
- Human Handoff Rate = `进入人工接管的请求数 / 全部请求数`。
- First Pass Rate = `首次执行通过的请求数 / 全部请求数`（排除用户中途取消）。
- Regression Rate = `回归缺陷请求数 / 已完成请求数`（以 QA 或后续验证判定）。
- Fix Iterations = `每请求 Coder↔QA 循环次数均值`（含失败收敛前重试）。
- P95 时延 = 从 `RequestAccepted` 到 `RequestCompleted` 的端到端时长 P95。
- Token 成本 = `input_tokens + output_tokens + tool_tokens` 的请求级总量均值。

样本量约束：

- 任一指标样本数 `< 100` 时仅做趋势参考，不作为里程碑门禁。
- 里程碑门禁评审要求样本数 `>= 300` 且覆盖至少 3 类任务类型（query/design/code_change）。

上线门槛示例：

- 首次通过率 >= 65%
- 回归缺陷率 <= 基线系统的 70%
- P95 时延 <= 基线系统的 1.3 倍

## 11. 结论

Claude Code 2.0 的关键不是“更复杂的提示词”，而是“更可控的编排系统”。

当 Router、数据契约、闭环预算、事件可观测四件事做扎实后，系统可在质量与稳定性上持续超过单体 Agent 方案。
