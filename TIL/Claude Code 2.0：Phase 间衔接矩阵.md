<!--
- [INPUT]: 依赖 Claude Code 2.0 全局技术契约、里程碑门禁与各 Phase 执行包
- [OUTPUT]: 本文档提供 P0-P3 的唯一跨 Phase 交接索引与阻塞回传标准
- [POS]: TIL 模块下的 Phase 间衔接总协议文档
- [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
-->

# Claude Code 2.0：Phase 间衔接矩阵

## 1. 文档定位

- 本文档是 P0-P3 唯一跨 Phase 衔接索引。
- 任何 Phase 开发或验收时，交接字段、阻塞码和升级/降级路径以本文档为准。
- 本文档不替代各 Phase 执行细节，仅定义 Phase 间契约。

## 2. 通用衔接契约

### 2.1 `phase_contract_version`

- 规则：每份 Phase 执行包必须声明自身版本。
- 命名：`CC2-P{phase}-v{major}`，例如 `CC2-P1-v1`。
- 兼容：仅允许同 `major` 版本直接衔接；跨 `major` 必须走降级或重验收。

### 2.2 `handoff_artifact_manifest`

- 定义：Phase 输出给下游的产物清单。
- 必填字段：
  - `artifact_id`
  - `name`
  - `producer_phase`
  - `consumer_phase`
  - `path_or_ref`
  - `generated_at`
  - `valid_until`
  - `status`

### 2.3 `blocker_code`

- 定义：跨 Phase 阻塞统一错误码。
- 约束：任何阻塞必须有 `blocker_code + owner + next_action + eta`。

## 3. P0 -> P1 交接

### 3.1 必交接产物

| artifact_id | name | producer_phase | consumer_phase | path_or_ref |
| --- | --- | --- | --- | --- |
| P0-A01 | baseline_metrics_report | P0 | P1 | `artifacts/p0/baseline_metrics_report.json` |
| P0-A02 | sample_coverage_report | P0 | P1 | `artifacts/p0/sample_coverage_report.md` |
| P0-A03 | trace_audit_export | P0 | P1 | `artifacts/p0/trace_audit_export.ndjson` |
| P0-A04 | instrumentation_checklist | P0 | P1 | `artifacts/p0/instrumentation_checklist.md` |

### 3.2 进入 P1 条件

- 样本数 `>= 300`。
- 覆盖 `query/design/code_change`。
- 基线报告包含成功率、回归率、P95、请求成本四项。

## 4. P1 -> P2 交接

### 4.1 必交接产物

| artifact_id | name | producer_phase | consumer_phase | path_or_ref |
| --- | --- | --- | --- | --- |
| P1-A01 | mvp_verification_report | P1 | P2 | `artifacts/p1/mvp_verification_report.md` |
| P1-A02 | approval_gate_audit_log | P1 | P2 | `artifacts/p1/approval_gate_audit.log` |
| P1-A03 | failure_distribution_report | P1 | P2 | `artifacts/p1/failure_distribution_report.json` |
| P1-A04 | patch_trace_map | P1 | P2 | `artifacts/p1/patch_trace_map.json` |

### 4.2 进入 P2 条件

- 成功率 `>= 60%`。
- 用户确认通过率不低于基线。
- 审批绕过 `= 0`。
- 成本 `<= 1.8x` 基线。

## 5. P2 -> P3 交接

### 5.1 必交接产物

| artifact_id | name | producer_phase | consumer_phase | path_or_ref |
| --- | --- | --- | --- | --- |
| P2-A01 | ast_adoption_report | P2 | P3 | `artifacts/p2/ast_adoption_report.md` |
| P2-A02 | rollback_reliability_report | P2 | P3 | `artifacts/p2/rollback_reliability_report.json` |
| P2-A03 | memory_precision_report | P2 | P3 | `artifacts/p2/memory_precision_report.md` |
| P2-A04 | conflict_stats_report | P2 | P3 | `artifacts/p2/conflict_stats_report.json` |

### 5.2 进入 P3 条件

- 误改率较 P1 下降 `>= 30%`。
- 回滚成功率 `>= 99%`。
- 成本 `<= 2.3x` 基线。

## 6. 跨 Phase 通用阻塞码

| blocker_code | 触发条件 | owner | next_action | 可降级路径 |
| --- | --- | --- | --- | --- |
| `BLOCK_M0_SAMPLE_LOW` | P0 样本不足 300 | Data/Infra | 补采样并重跑基线报告 | 否 |
| `BLOCK_M0_COVERAGE_MISS` | 三类任务覆盖不全 | Data/Infra | 补齐缺失类型样本 | 否 |
| `BLOCK_GATE_BYPASS` | 审批门禁绕过 | Orchestrator | 停止编码链路并修复门禁 | 否 |
| `BLOCK_COST_OVER_M1` | P1 成本超 1.8x | Coder/QA | 降低重试与测试层级后重验 | 是，回 P1 |
| `BLOCK_ROLLBACK_LT99` | P2 回滚成功率低于 99% | Runtime | 修复回滚链路并重测 | 否 |
| `BLOCK_QUALITY_REGRESSION` | 质量指标劣化 | QA/Architect | 回滚最近策略并复盘 | 是，回上阶段 |
| `BLOCK_P95_OVER_GUARD` | P95 超护栏 | Infra | 性能调优与并发限流 | 是，回上阶段 |

## 7. 升级/降级路径

- 升级规则：仅当当前 Phase Exit Gate 全满足，且交接产物状态为 `READY`。
- 降级规则：触发可降级 `blocker_code` 时，回退到上一 Phase 最近一次通过快照。
- 强停规则：连续两阶段门禁失败，触发 No-Go 暂停主线。

## 8. 衔接验证清单

1. 交接产物是否完整并可访问（`path_or_ref` 有效）。
2. 交接产物时间窗口是否有效（`generated_at <= now <= valid_until`）。
3. 进入下一 Phase 的门禁是否全部满足。
4. 若阻塞，是否记录 `blocker_code + owner + next_action + eta`。
5. 若降级，是否写入回退原因和恢复条件。
