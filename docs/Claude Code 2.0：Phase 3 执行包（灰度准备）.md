<!--
- [INPUT]: 依赖 P2 交接产物、全局技术契约与里程碑门禁定义
- [OUTPUT]: 本文档提供 Phase 3 灰度准备的单 Phase 开发与跨 Phase 交接规范
- [POS]: TIL 模块下的 P3 执行包（异步开发入口）
- [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
-->

# Claude Code 2.0：Phase 3 执行包（灰度准备）

## 1. Phase 目标与北极星

- `phase_contract_version`: `CC2-P3-v1`
- 北极星目标：在灰度前提下稳定提升用户体验与编码质量，并控制风险。
- 本阶段目标指标：
  - First Pass `>= 65%`
  - Regression `<= 基线 70%`
  - 用户确认通过率提升且人工接管率下降

## 2. 范围 / 非范围

- 范围：自治修复策略、回放能力、冲突降级、安全边界收敛。
- 范围：多轮对话式编程交互（会话状态、澄清回合、审批回合、恢复执行）。
- 范围：灰度发布与 24h 观察窗口。
- 非范围：全量放量与商业化运营功能。

## 3. 前置条件（Entry Gate）

- P2 交接产物 `P2-A01 ~ P2-A04` 均为 `READY`。
- M2 门禁通过。

## 4. 输入依赖（来自上游的交接产物）

`handoff_artifact_manifest`（P3 输入）：

| artifact_id | name | producer_phase | consumer_phase | path_or_ref | status |
| --- | --- | --- | --- | --- | --- |
| P2-A01 | ast_adoption_report | P2 | P3 | `artifacts/p2/ast_adoption_report.md` | REQUIRED |
| P2-A02 | rollback_reliability_report | P2 | P3 | `artifacts/p2/rollback_reliability_report.json` | REQUIRED |
| P2-A03 | memory_precision_report | P2 | P3 | `artifacts/p2/memory_precision_report.md` | REQUIRED |
| P2-A04 | conflict_stats_report | P2 | P3 | `artifacts/p2/conflict_stats_report.json` | REQUIRED |

## 5. 输出交付（交付给下游的产物）

`handoff_artifact_manifest`（P3 输出）：

| artifact_id | name | producer_phase | consumer_phase | path_or_ref | status |
| --- | --- | --- | --- | --- | --- |
| P3-A01 | gray_release_report | P3 | Release | `artifacts/p3/gray_release_report.md` | REQUIRED |
| P3-A02 | replay_validation_report | P3 | Release | `artifacts/p3/replay_validation_report.md` | REQUIRED |
| P3-A03 | conflict_downgrade_report | P3 | Release | `artifacts/p3/conflict_downgrade_report.json` | REQUIRED |
| P3-A04 | safety_boundary_report | P3 | Release | `artifacts/p3/safety_boundary_report.md` | REQUIRED |

## 6. 单 Phase 开发章节（核心）

### 6.1 最小可运行路径（MVP path）

- 启动白名单灰度并接入 24h 指标观察。
- 打通 `session_id` 级别多轮会话与断点恢复，支持自然语言连续改动请求。
- 打通澄清回合（`ClarificationRequested -> ClarificationResolved`）并可恢复计划生成。
- 打通请求回放与冲突降级链路。
- 收敛高危工具边界并验证安全策略。

### 6.2 精确任务列表（Task）

| Task | 输入 | 输出 | DoD |
| --- | --- | --- | --- |
| Task-01 | P2 产物与门禁结果 | 灰度发布计划 | 白名单、窗口、回滚条件明确 |
| Task-02 | 会话协议与历史请求 | 多轮会话管理能力 | `session_id` 可追踪并支持恢复 |
| Task-03 | 澄清回合样本 | 澄清-恢复链路 | 澄清后可继续生成计划与改写 |
| Task-04 | 历史请求日志 | 回放验证报告 | 关键场景可复现实验结果 |
| Task-05 | 冲突统计 | 降级策略实施 | 冲突后可稳定降级并留痕 |
| Task-06 | 安全边界定义 | 边界收敛报告 | 高危工具权限最小化验证通过 |
| Task-07 | 全量验证数据 | P3 交接产物 | P3-A01~A04 全部就绪 |

### 6.3 必跑命令与预期结果

1. `pnpm run lint`：退出码 0。  
2. `pnpm run test`：全量测试通过。  
3. `pnpm run test:dialogue-session`：多轮会话与恢复测试通过。  
4. `pnpm run test:replay`：回放一致性通过。  
5. `pnpm run test:conflict`：冲突降级测试通过。  

### 6.4 本地判断标准

- First Pass `>= 65%`。
- Regression `<= 基线 70%`。
- 用户确认通过率提升且人工接管率下降。
- P95 `<= 基线 1.3x`。
- 成本回落 `<= 1.6x` 基线。
- 会话恢复成功率 `>= 99%`。
- 注：会话恢复率为工程附加门槛，不替代 M3 冻结阈值。

## 7. 实现步骤（任务拆分 + 责任人）

1. Release Owner：配置灰度白名单与观察窗口。
2. Conversation Gateway：实现多轮会话状态机、澄清回合与断点恢复。
3. Runtime/QA：执行会话、回放与冲突降级验证。
4. Security：收敛工具权限并审计。
5. Owner：签发 M3 结果与上线建议。

## 8. 命令与执行顺序

1. `pnpm run lint`
2. `pnpm run test`
3. `pnpm run test:dialogue-session`
4. `pnpm run test:replay`
5. `pnpm run test:conflict`
6. `pnpm run report:phase3`（若无则用等效脚本）

## 9. Phase 间衔接章节（核心）

### 9.1 上游交接产物清单

- 消费 P2 产物 `P2-A01 ~ P2-A04`。

### 9.2 验收门禁映射

- P3 Exit Gate 对应 M3。

### 9.3 下游消费契约

- 输出 `P3-A01 ~ P3-A04` 供发布决策与后续运营复盘。

### 9.4 失败回传协议

- 质量回归：`blocker_code=BLOCK_QUALITY_REGRESSION`。
- P95 超护栏：`blocker_code=BLOCK_P95_OVER_GUARD`。
- 会话恢复失败：`blocker_code=BLOCK_DIALOGUE_RECOVERY_FAIL`。

### 9.5 版本兼容规则

- 仅接受 `phase_contract_version=CC2-P3-v1` 作为当前灰度执行基线。

## 10. 风险、降级与人工介入

- 风险：灰度窗口内质量波动超阈值。
- 降级：回退至 P2 稳定策略并缩小灰度范围。
- 人工介入：Owner 决策是否暂停放量。

## 11. 回滚边界与失败处理

- 回滚边界：仅回滚当前灰度窗口内变更，不跨窗口回滚。
- 失败处理：标记 P3 `FAILED`，触发 No-Go 或回退到 P2。

## 12. 验收清单（测试命令 + 门禁阈值）

1. `pnpm run lint` 通过。
2. `pnpm run test` 通过。
3. `pnpm run test:dialogue-session` 通过。
4. `pnpm run test:replay` 通过。
5. `pnpm run test:conflict` 通过。
6. First Pass `>= 65%`。
7. Regression `<= 基线 70%`。
8. 用户确认通过率提升且人工接管率下降。
9. P95 `<= 基线 1.3x`。
10. 成本回落 `<= 1.6x` 基线。
11. 会话恢复成功率 `>= 99%`。
12. 注：第 11 条为工程附加门槛，不替代 M3 冻结阈值。

## 13. 交接记录模板（给发布/运营）

```md
# P3 Handoff
- phase_contract_version: CC2-P3-v1
- handoff_artifact_manifest:
  - P3-A01: <path>
  - P3-A02: <path>
  - P3-A03: <path>
  - P3-A04: <path>
- gate_result: PASS | FAIL
- blocker_code: <none|BLOCK_QUALITY_REGRESSION|BLOCK_P95_OVER_GUARD|BLOCK_DIALOGUE_RECOVERY_FAIL>
- owner: <name>
- generated_at: <ISO8601>
```

## 14. 复盘记录模板

```md
# P3 Retro
- outcome: PASS | FAIL
- gray_window_observation:
- quality_delta:
- ux_delta:
- guardrail_status:
- go_no_go_decision:
```
