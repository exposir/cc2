<!--
- [INPUT]: 依赖 P1 交接产物、全局技术契约与里程碑门禁定义
- [OUTPUT]: 本文档提供 Phase 2 精度增强的单 Phase 开发与跨 Phase 交接规范
- [POS]: TIL 模块下的 P2 执行包（异步开发入口）
- [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
-->

# Claude Code 2.0：Phase 2 执行包（精度增强）

## 1. Phase 目标与北极星

- `phase_contract_version`: `CC2-P2-v1`
- 北极星目标：显著降低误改率并提升复杂改动稳定性。
- 本阶段目标指标：
  - 误改率较 P1 下降 `>= 30%`
  - 回滚成功率 `>= 99%`
  - 回归缺陷持续下降

## 2. 范围 / 非范围

- 范围：`replace_ast_node`、向量记忆注入、回滚事务与幂等。
- 范围：接入 LLM 生成 `plan/patch`，并把自然语言请求稳定映射为 `changes[]`。
- 范围：`change_id/plan_item_id/patch_batch_id` 回链完善。
- 非范围：大规模灰度放量、全量生产运营策略。

## 3. 前置条件（Entry Gate）

- P1 交接产物 `P1-A01 ~ P1-A04` 均为 `READY`。
- M1 门禁通过。

## 4. 输入依赖（来自上游的交接产物）

`handoff_artifact_manifest`（P2 输入）：

| artifact_id | name | producer_phase | consumer_phase | path_or_ref | status |
| --- | --- | --- | --- | --- | --- |
| P1-A01 | mvp_verification_report | P1 | P2 | `artifacts/p1/mvp_verification_report.md` | REQUIRED |
| P1-A02 | approval_gate_audit_log | P1 | P2 | `artifacts/p1/approval_gate_audit.log` | REQUIRED |
| P1-A03 | failure_distribution_report | P1 | P2 | `artifacts/p1/failure_distribution_report.json` | REQUIRED |
| P1-A04 | patch_trace_map | P1 | P2 | `artifacts/p1/patch_trace_map.json` | REQUIRED |

## 5. 输出交付（交付给下游的产物）

`handoff_artifact_manifest`（P2 输出）：

| artifact_id | name | producer_phase | consumer_phase | path_or_ref | status |
| --- | --- | --- | --- | --- | --- |
| P2-A01 | ast_adoption_report | P2 | P3 | `artifacts/p2/ast_adoption_report.md` | REQUIRED |
| P2-A02 | rollback_reliability_report | P2 | P3 | `artifacts/p2/rollback_reliability_report.json` | REQUIRED |
| P2-A03 | memory_precision_report | P2 | P3 | `artifacts/p2/memory_precision_report.md` | REQUIRED |
| P2-A04 | conflict_stats_report | P2 | P3 | `artifacts/p2/conflict_stats_report.json` | REQUIRED |

## 6. 单 Phase 开发章节（核心）

### 6.1 最小可运行路径（MVP path）

- 把核心改写路径从 `text_patch` 迁移到 `replace_ast_node`。
- 在 Architect 增加 `generate_plan_with_llm` 与 `synthesize_changes_with_llm`。
- 支持自然语言直接生成可执行 `changes[]`，Schema 校验失败时进入澄清回合。
- 开启向量检索 `k=2`，低置信升到 `k=3~5`。
- 打通 `rollback_id` 幂等回滚与冲突检测。

### 6.2 精确任务列表（Task）

| Task | 输入 | 输出 | DoD |
| --- | --- | --- | --- |
| Task-01 | P1 失败分布 | AST 优先改写策略 | 关键路径默认 AST 改写 |
| Task-02 | 代码符号与节点信息 | 节点级替换能力 | 节点定位失败可降级策略明确 |
| Task-03 | 自然语言请求样本 | `NLStructuredRequest` 解析链路 | `intent=code_change` 时输出稳定 `changes[]` |
| Task-04 | LLM 输出与 Schema | 计划/补丁结构化校验 | Schema 失败自动重试 1 次并可澄清 |
| Task-05 | 记忆检索配置 | 低置信降级链路 | `k=2` 默认，低置信自动扩检 |
| Task-06 | 回滚与补丁链路 | 幂等回滚能力 | 同一 `rollback_id` 不产生副作用 |
| Task-07 | 全量验证结果 | P2 交接产物 | P2-A01~A04 全部就绪 |

### 6.3 必跑命令与预期结果

1. `pnpm run lint`：退出码 0。  
2. `pnpm run test:core`：核心测试通过。  
3. `pnpm run test:ast-patch`：AST 改写测试通过。  
4. `pnpm run test:llm-plan`：LLM 计划输出契约测试通过。  
5. `pnpm run test:nl-changes`：自然语言到 `changes[]` 解析测试通过。  
6. `pnpm run test:rollback`：回滚幂等与冲突测试通过。  

### 6.4 本地判断标准

- 误改率下降 `>= 30%`。
- 回滚成功率 `>= 99%`。
- 成本 `<= 2.3x` 基线。
- `changes[]` Schema 校验通过率 `>= 95%`。
- 注：`changes[]` 校验率为工程附加门槛，不替代 M2 冻结阈值。

## 7. 实现步骤（任务拆分 + 责任人）

1. Coder：实现 AST 节点改写主路径。
2. Architect/LLM Adapter：实现计划与补丁结构化输出，保证 Schema 可校验。
3. Memory/Scout：实现 `k=2` 默认与低置信扩检。
4. Runtime：实现幂等回滚与冲突阻断。
5. QA：执行 AST、LLM 结构化、回滚、冲突专项测试。

## 8. 命令与执行顺序

1. `pnpm run lint`
2. `pnpm run test:core`
3. `pnpm run test:ast-patch`
4. `pnpm run test:llm-plan`
5. `pnpm run test:nl-changes`
6. `pnpm run test:rollback`
7. `pnpm run report:phase2`（若无则用等效脚本）

## 9. Phase 间衔接章节（核心）

### 9.1 上游交接产物清单

- 消费 P1 产物 `P1-A01 ~ P1-A04`。

### 9.2 验收门禁映射

- P2 Exit Gate 对应 M2。

### 9.3 下游消费契约

- P3 必须消费 `P2-A01 ~ P2-A04`；缺项则禁止升级。

### 9.4 失败回传协议

- 回滚成功率不达标：`blocker_code=BLOCK_ROLLBACK_LT99`。
- 质量劣化：`blocker_code=BLOCK_QUALITY_REGRESSION`。
- 自然语言解析不稳定：`blocker_code=BLOCK_NL_PARSE_UNSTABLE`。

### 9.5 版本兼容规则

- 仅接受 `phase_contract_version=CC2-P2-v1` 产物进入 P3。

## 10. 风险、降级与人工介入

- 风险：AST 覆盖不足导致降级过多。
- 降级：局部回退到 `text_patch`，但必须记录降级比例。
- 人工介入：Architect 审核高风险改写点。

## 11. 回滚边界与失败处理

- 回滚边界：仅回滚当前 trace 的 `patch_batch_id`。
- 失败处理：标记 P2 `FAILED`，输出 `blocker_code` 并回退至 P1 策略。

## 12. 验收清单（测试命令 + 门禁阈值）

1. `pnpm run lint` 通过。
2. `pnpm run test:core` 通过。
3. `pnpm run test:ast-patch` 通过。
4. `pnpm run test:llm-plan` 通过。
5. `pnpm run test:nl-changes` 通过。
6. `pnpm run test:rollback` 通过。
7. 误改率下降 `>= 30%`。
8. 回滚成功率 `>= 99%`。
9. 成本 `<= 2.3x` 基线。
10. `changes[]` Schema 校验通过率 `>= 95%`。
11. 注：第 10 条为工程附加门槛，不替代 M2 冻结阈值。

## 13. 交接记录模板（给下一 Phase）

```md
# P2 -> P3 Handoff
- phase_contract_version: CC2-P2-v1
- handoff_artifact_manifest:
  - P2-A01: <path>
  - P2-A02: <path>
  - P2-A03: <path>
  - P2-A04: <path>
- gate_result: PASS | FAIL
- blocker_code: <none|BLOCK_ROLLBACK_LT99|BLOCK_QUALITY_REGRESSION|BLOCK_NL_PARSE_UNSTABLE>
- owner: <name>
- generated_at: <ISO8601>
```

## 14. 复盘记录模板

```md
# P2 Retro
- outcome: PASS | FAIL
- ast_adoption_rate:
- rollback_reliability:
- memory_precision_delta:
- conflict_hotspots:
- next_phase_ready: YES | NO
```
