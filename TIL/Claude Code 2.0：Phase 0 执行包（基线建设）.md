<!--
- [INPUT]: 依赖 Claude Code 2.0 全局架构/技术契约与里程碑门禁定义
- [OUTPUT]: 本文档提供 Phase 0 基线建设的单 Phase 开发与跨 Phase 交接规范
- [POS]: TIL 模块下的 P0 执行包（异步开发入口）
- [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
-->

# Claude Code 2.0：Phase 0 执行包（基线建设）

## 1. Phase 目标与北极星

- `phase_contract_version`: `CC2-P0-v1`
- 北极星目标：建立可复用的体验/质量基线，使后续 Phase 可验证“是否真的变好”。
- 本阶段北极星指标：
  - User Acceptance Rate（基线值采集）
  - Human Handoff Rate（基线值采集）
  - First Pass Rate（基线值采集）
  - Regression Rate（基线值采集）

## 2. 范围 / 非范围

- 范围：埋点、事件审计、采样策略、基线报告产出。
- 范围：定义并验证 `M0` 进入门禁。
- 非范围：代码改写策略优化、AST 替换、自治修复上线。

## 3. 前置条件（Entry Gate）

- 项目主文档已冻结：架构、技术契约、里程碑门禁可引用。
- 可以访问采样来源（请求日志、测试日志、事件流）。
- 允许执行基础检查命令。

## 4. 输入依赖（来自上游的交接产物）

- 文档依赖：
  - `Claude Code 2.0：实施目标与里程碑.md`
  - `Claude Code 2.0：微智能体集群技术实现文档.md`
  - `Claude Code 2.0：Phase 间衔接矩阵.md`
- `handoff_artifact_manifest`（P0 输入）：

| artifact_id | name | producer_phase | consumer_phase | path_or_ref | status |
| --- | --- | --- | --- | --- | --- |
| P0-IN-01 | milestone_gates | N/A | P0 | `TIL/Claude Code 2.0：实施目标与里程碑.md` | REQUIRED |
| P0-IN-02 | global_metric_definitions | N/A | P0 | `TIL/Claude Code 2.0：微智能体集群技术实现文档.md` | REQUIRED |

## 5. 输出交付（交付给下游的产物）

`handoff_artifact_manifest`（P0 输出）：

| artifact_id | name | producer_phase | consumer_phase | path_or_ref | status |
| --- | --- | --- | --- | --- | --- |
| P0-A01 | baseline_metrics_report | P0 | P1 | `artifacts/p0/baseline_metrics_report.json` | REQUIRED |
| P0-A02 | sample_coverage_report | P0 | P1 | `artifacts/p0/sample_coverage_report.md` | REQUIRED |
| P0-A03 | trace_audit_export | P0 | P1 | `artifacts/p0/trace_audit_export.ndjson` | REQUIRED |
| P0-A04 | instrumentation_checklist | P0 | P1 | `artifacts/p0/instrumentation_checklist.md` | REQUIRED |

## 6. 单 Phase 开发章节（核心）

### 6.1 最小可运行路径（MVP path）

- 建立请求级追踪与事件审计。
- 采集三类任务样本并输出基线报告。
- 校验样本与覆盖门禁并产出 P0 交接包。

### 6.2 精确任务列表（Task）

| Task | 输入 | 输出 | DoD |
| --- | --- | --- | --- |
| Task-01 | 里程碑门禁定义 | 采样方案文档 | 样本来源、口径、窗口定义完整 |
| Task-02 | 请求日志与事件流 | trace_id 关联数据 | 请求可追踪到完整生命周期 |
| Task-03 | 采样数据 | 基线指标报告 | 含 UAR/HHR/FPR/Regression/P95/Cost |
| Task-04 | 指标报告 | 覆盖报告 | 覆盖 `query/design/code_change` |
| Task-05 | P0 产物 | 交接清单 | 交付项齐全且状态 `READY` |

### 6.3 必跑命令与预期结果

1. `pnpm run lint`：退出码 0。  
2. `pnpm run test`：核心测试通过。  
3. `pnpm run metrics:baseline`：生成基线报告。  
4. 若命令不存在，使用等效命令并记录替代说明。

### 6.4 本地判断标准

- 样本数 `>= 300`。
- 三类任务覆盖完整。
- 基线报告字段完整且可追溯。

## 7. 实现步骤（任务拆分 + 责任人）

1. Data/Infra：完成采样口径和日志拉取。
2. Runtime：完成 trace_id 与事件链路关联。
3. QA：校验报告字段完整性与样本有效性。
4. Owner：签发 P0 交接清单并给出进入 P1 结论。

## 8. 命令与执行顺序

1. `pnpm run lint`
2. `pnpm run test`
3. `pnpm run metrics:baseline`
4. `pnpm run report:coverage`（若无则以等效脚本替代）

## 9. Phase 间衔接章节（核心）

### 9.1 上游交接产物清单

- 无上游 Phase 产物；以上层主文档为输入基准。

### 9.2 验收门禁映射

- P0 Exit Gate 对应 M0：样本数与覆盖达标。

### 9.3 下游消费契约

- P1 必须消费 `P0-A01 ~ P0-A04`，缺任一项不得启动。

### 9.4 失败回传协议

- 若未达样本门槛，发出 `blocker_code=BLOCK_M0_SAMPLE_LOW`。
- 若覆盖不全，发出 `blocker_code=BLOCK_M0_COVERAGE_MISS`。

### 9.5 版本兼容规则

- 仅接受 `phase_contract_version=CC2-P0-v1` 产物进入 P1。

## 10. 风险、降级与人工介入

- 风险：采样偏差导致基线失真。
- 降级：延长采样窗口并重跑基线。
- 人工介入：Owner 审核采样来源与口径一致性。

## 11. 回滚边界与失败处理

- 本阶段回滚对象是报告产物，不涉及业务代码回滚。
- 失败处理：标记 P0 `FAILED`，禁止进入 P1，触发补采样任务。

## 12. 验收清单（测试命令 + 门禁阈值）

1. `pnpm run lint` 通过。
2. `pnpm run test` 通过。
3. `pnpm run metrics:baseline` 产出报告。
4. 样本数 `>= 300`。
5. 覆盖 `query/design/code_change`。

## 13. 交接记录模板（给下一 Phase）

```md
# P0 -> P1 Handoff
- phase_contract_version: CC2-P0-v1
- handoff_artifact_manifest:
  - P0-A01: <path>
  - P0-A02: <path>
  - P0-A03: <path>
  - P0-A04: <path>
- gate_result: PASS | FAIL
- blocker_code: <none|BLOCK_M0_SAMPLE_LOW|BLOCK_M0_COVERAGE_MISS>
- owner: <name>
- generated_at: <ISO8601>
```

## 14. 复盘记录模板

```md
# P0 Retro
- outcome: PASS | FAIL
- what_worked:
- what_failed:
- data_quality_issues:
- follow_up_actions:
- next_phase_ready: YES | NO
```
