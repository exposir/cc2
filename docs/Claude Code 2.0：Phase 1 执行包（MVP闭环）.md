<!--
- [INPUT]: 依赖 P0 交接产物、全局技术契约与里程碑门禁定义
- [OUTPUT]: 本文档提供 Phase 1 MVP 闭环的单 Phase 开发与跨 Phase 交接规范
- [POS]: TIL 模块下的 P1 执行包（异步开发入口）
- [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
-->

# Claude Code 2.0：Phase 1 执行包（MVP闭环）

## 1. Phase 目标与北极星

- `phase_contract_version`: `CC2-P1-v1`
- 北极星目标：在最小可运行链路上提升用户确认通过率与首次通过率。
- 本阶段目标指标：
  - 成功率 `>= 60%`
  - 用户确认通过率不低于基线
  - 审批绕过 `= 0`

## 2. 范围 / 非范围

- 范围：Router + Architect + Coder(`text_patch`) + QA MVP 闭环。
- 范围：审批门禁与最小事件流落地。
- 非范围：AST 精准替换、记忆增强、复杂冲突治理。

## 3. 前置条件（Entry Gate）

- P0 交接产物 `P0-A01 ~ P0-A04` 均为 `READY`。
- M0 门禁通过。

## 4. 输入依赖（来自上游的交接产物）

`handoff_artifact_manifest`（P1 输入）：

| artifact_id | name | producer_phase | consumer_phase | path_or_ref | status |
| --- | --- | --- | --- | --- | --- |
| P0-A01 | baseline_metrics_report | P0 | P1 | `artifacts/p0/baseline_metrics_report.json` | REQUIRED |
| P0-A02 | sample_coverage_report | P0 | P1 | `artifacts/p0/sample_coverage_report.md` | REQUIRED |
| P0-A03 | trace_audit_export | P0 | P1 | `artifacts/p0/trace_audit_export.ndjson` | REQUIRED |
| P0-A04 | instrumentation_checklist | P0 | P1 | `artifacts/p0/instrumentation_checklist.md` | REQUIRED |

## 5. 输出交付（交付给下游的产物）

`handoff_artifact_manifest`（P1 输出）：

| artifact_id | name | producer_phase | consumer_phase | path_or_ref | status |
| --- | --- | --- | --- | --- | --- |
| P1-A01 | mvp_verification_report | P1 | P2 | `artifacts/p1/mvp_verification_report.md` | REQUIRED |
| P1-A02 | approval_gate_audit_log | P1 | P2 | `artifacts/p1/approval_gate_audit.log` | REQUIRED |
| P1-A03 | failure_distribution_report | P1 | P2 | `artifacts/p1/failure_distribution_report.json` | REQUIRED |
| P1-A04 | patch_trace_map | P1 | P2 | `artifacts/p1/patch_trace_map.json` | REQUIRED |

## 6. 单 Phase 开发章节（核心）

### 6.1 最小可运行路径（MVP path）

- Router 完成意图分类与动态上下文。
- Architect 输出方案并强制审批。
- Coder 基于 `text_patch` 执行变更。
- QA 验证并回传失败摘要形成闭环。

### 6.2 精确任务列表（Task）

| Task | 输入 | 输出 | DoD |
| --- | --- | --- | --- |
| Task-01 | P0 基线报告 | P1 指标对齐说明 | 指标口径与基线一致 |
| Task-02 | Router/Architect 契约 | 审批门禁链路 | 未审批无法进入编码 |
| Task-03 | `text_patch` 能力 | MVP 代码改写能力 | 可完成单任务闭环 |
| Task-04 | QA 流程 | 验证报告与失败摘要 | 失败可回传且可读 |
| Task-05 | 链路日志 | P1 交接产物 | P1-A01~A04 全部就绪 |

### 6.3 必跑命令与预期结果

1. `pnpm run lint`：退出码 0。  
2. `pnpm run test:core`：核心测试通过。  
3. `pnpm run e2e:approval-gate`：审批门禁绕过测试失败数为 0。  

### 6.4 本地判断标准

- 成功率 `>= 60%`。
- 用户确认通过率不低于基线。
- 审批绕过 `= 0`。
- 成本 `<= 1.8x` 基线。

## 7. 实现步骤（任务拆分 + 责任人）

1. Orchestrator：打通审批状态机阻断逻辑。
2. Architect/Coder：完成计划->执行链路。
3. QA：构建核心验证与失败摘要。
4. Owner：签发 M1 结果与 P1 交接。

## 8. 命令与执行顺序

1. `pnpm run lint`
2. `pnpm run test:core`
3. `pnpm run e2e:approval-gate`
4. `pnpm run report:phase1`（若无则用等效脚本）

## 9. Phase 间衔接章节（核心）

### 9.1 上游交接产物清单

- 消费 P0 产物 `P0-A01 ~ P0-A04`。

### 9.2 验收门禁映射

- P1 Exit Gate 对应 M1。

### 9.3 下游消费契约

- P2 必须消费 `P1-A01 ~ P1-A04`；缺项则禁止升级。

### 9.4 失败回传协议

- 审批门禁绕过：`blocker_code=BLOCK_GATE_BYPASS`。
- 成本超门禁：`blocker_code=BLOCK_COST_OVER_M1`。

### 9.5 版本兼容规则

- 仅接受 `phase_contract_version=CC2-P1-v1` 产物进入 P2。

## 10. 风险、降级与人工介入

- 风险：审批链路未真正阻断导致隐性绕过。
- 降级：减少任务复杂度并限制重试。
- 人工介入：Owner 手工审阅审批与编码链路日志。

## 11. 回滚边界与失败处理

- 回滚边界：仅回退 P1 变更，不跨 Phase 回滚。
- 失败处理：标记 P1 `FAILED`，禁止进入 P2，输出阻塞码与修复建议。

## 12. 验收清单（测试命令 + 门禁阈值）

1. `pnpm run lint` 通过。
2. `pnpm run test:core` 通过。
3. `pnpm run e2e:approval-gate` 通过。
4. 成功率 `>= 60%`。
5. 用户确认通过率不低于基线。
6. 审批绕过 `= 0`。
7. 成本 `<= 1.8x` 基线。

## 13. 交接记录模板（给下一 Phase）

```md
# P1 -> P2 Handoff
- phase_contract_version: CC2-P1-v1
- handoff_artifact_manifest:
  - P1-A01: <path>
  - P1-A02: <path>
  - P1-A03: <path>
  - P1-A04: <path>
- gate_result: PASS | FAIL
- blocker_code: <none|BLOCK_GATE_BYPASS|BLOCK_COST_OVER_M1>
- owner: <name>
- generated_at: <ISO8601>
```

## 14. 复盘记录模板

```md
# P1 Retro
- outcome: PASS | FAIL
- user_experience_delta:
- quality_delta:
- gate_bypass_incidents:
- follow_up_actions:
- next_phase_ready: YES | NO
```
