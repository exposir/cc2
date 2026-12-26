# cc2

[![License: MITNC-1.1](https://img.shields.io/badge/License-MITNC--1.1-red.svg)](https://github.com/the-shop/mitnc/blob/v1.1/LICENSE)

cc2 是一个面向代码任务的执行编排系统：把「用户请求」转成「可审计、可回滚、可验证」的工程化闭环。

## 产品定位

- 目标：将代码需求从自然语言输入，稳定落地为可执行变更与可复盘产物。
- 形态：CLI 工具 + 执行内核 + Phase 化验证工具链。
- 核心价值：
  - 可执行：从意图分类到补丁执行、测试验证一条链路跑通。
  - 可回滚：变更失败或冲突可回退，支持幂等回滚策略。
  - 可追溯：全流程事件、会话、报告落盘到 `artifacts/`。
  - 可灰度：通过 P1/P2/P3 门禁逐阶段提升稳定性与准确性。

## 系统架构

```mermaid
flowchart LR
  U["User / CI"] --> B["bin/cc2.mjs (wrapper)"]
  B --> C["src/cli/cc2.mjs (command entry)"]

  C --> O["src/core/orchestrator.mjs"]
  O --> R["router.mjs (intent + context)"]
  O --> A["architect.mjs (plan draft)"]
  O --> G["approval-gate.mjs (approval state)"]
  O --> D["coder.mjs (patch apply)"]
  O --> Q["qa.mjs (verify)"]
  O --> M["memory-store.mjs (retrieve)"]
  O --> RB["rollback-store.mjs (snapshot/rollback)"]
  O --> CG["conversation-gateway.mjs (session/replay)"]
  O --> L["deepseek-provider.mjs + llm-adapter.mjs"]

  O --> P1["artifacts/p1/*"]
  O --> P2["artifacts/p2/*"]
  O --> P3["artifacts/p3/*"]

  T["tools/*.mjs (phase checks/reports)"] --> O
  T --> P1
  T --> P2
  T --> P3
```

## 执行流程

### 1. 单次执行（`run`）

1. CLI 解析请求（`--prompt` 或 `--input`）。
2. Orchestrator 执行：意图识别 -> 计划草拟 -> 审批门禁 -> 代码变更 -> QA 验证。
3. 结果输出：返回会话 JSON，并将审计信息落盘。

### 2. 多轮会话（`session`）

1. `session start`：创建会话。
2. `session ask`：写入用户轮次并生成结构化请求。
3. `session approve`：计划审批。
4. `session resume`：恢复执行。
5. `session replay`：回放会话执行摘要。

## 仓库结构

```text
.
├─ bin/                 # 可执行包装层（对外稳定入口）
├─ src/
│  ├─ cli/              # 命令解析与会话命令编排
│  └─ core/             # 执行内核（router/architect/coder/qa/...）
├─ tools/               # P0-P3 测试、门禁与报告脚本
├─ docs/                # 架构与阶段文档
├─ artifacts/           # 运行样本、审计日志、报告产物
└─ env/                 # 本地环境变量（不入库）
```

## Phase 门禁（产品质量约束）

### P1（MVP 闭环）

- `success_rate >= 0.6`
- `approval_bypass_violations == 0`
- `cost_ratio_vs_baseline <= 1.8`（有 baseline 时）

### P2（精度增强）

- `ast_adoption_rate >= 0.5`
- `rollback_success_rate >= 0.99`
- `nl_schema_pass_rate >= 0.95`

### P3（灰度准备）

- `first_pass_rate >= 0.65`
- `regression_rate <= 0.70`
- `dialogue_recovery_rate / replay_pass_rate / safety_ok_rate >= 0.99`（有样本时）

## 环境要求

- Node.js `>=20.0.0`
- npm `>=10`（建议）

## 配置与密钥

CLI 会按顺序读取以下本地配置文件（若存在）：

1. `env/.env.local`
2. `env/.env`
3. `.env.local`
4. `.env`

可用的 DeepSeek Key 环境变量：

- `DEEPSEEK_API_KEY`
- `DEEPSEEK_API_TOKEN`
- `DS_API_KEY`

## 快速开始

```bash
npm run lint
npm run smoke
node bin/cc2.mjs
```

## 常用命令

```bash
# 基础
npm run cc2
npm run lint
npm run smoke
npm run check

# P0
npm run phase0:baseline
npm run phase0:selftest

# P1
npm run phase1:core
npm run phase1:gate
npm run phase1:run -- --input artifacts/p1/request.json
npm run report:phase1

# P2
npm run phase2:ast
npm run phase2:autofix
npm run phase2:llm-plan
npm run phase2:memory
npm run phase2:nl-changes
npm run phase2:rollback
npm run report:phase2

# P3
npm run phase3:dialogue
npm run phase3:replay
npm run phase3:conflict
npm run report:phase3
```

## CLI 示例

```bash
# 直接用 prompt 触发单次执行
node bin/cc2.mjs run \
  --prompt "把 sample-a.mjs 中 alpha 从 1 改成 2，并执行 node --check" \
  --files sample-a.mjs \
  --qa-command "node --check sample-a.mjs" \
  --auto-approve

# 通过 input 文件执行
node bin/cc2.mjs run --input artifacts/p1/request.json --auto-approve
```

```bash
# 会话流
node bin/cc2.mjs session start --workspace-root . --user demo
node bin/cc2.mjs session ask --workspace-root . --session-id <id> --prompt "优化某段逻辑"
node bin/cc2.mjs session approve --workspace-root . --session-id <id>
node bin/cc2.mjs session resume --workspace-root . --session-id <id>
node bin/cc2.mjs session replay --workspace-root . --session-id <id>
```

## 产物说明

- `artifacts/p1/`：MVP 验证、门禁审计、失败分布、补丁映射。
- `artifacts/p2/`：AST 采用、回滚可靠性、记忆精度、冲突统计。
- `artifacts/p3/`：灰度报告、回放验证、安全边界、冲突降级。

这些产物既是验收依据，也是回归调优与问题定位的输入。
