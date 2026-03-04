<!--
- [INPUT]: 依赖 Agent 架构演进问题与 Claude Code 现有实践
- [OUTPUT]: 本文档提供 微智能体集群架构（Claude Code 2.0）的设计蓝图与对比结论
- [POS]: TIL 模块下的 架构设计提案记录
- [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
-->

# Claude Code 2.0：微智能体集群架构设计文档 (Micro-Agent Swarm Architecture)

## 执行包导航（异步开发）

- [Claude Code 2.0：Phase 间衔接矩阵.md](./Claude%20Code%202.0：Phase%20间衔接矩阵.md)
- [Claude Code 2.0：Phase 0 执行包（基线建设）.md](./Claude%20Code%202.0：Phase%200%20执行包（基线建设）.md)
- [Claude Code 2.0：Phase 1 执行包（MVP闭环）.md](./Claude%20Code%202.0：Phase%201%20执行包（MVP闭环）.md)
- [Claude Code 2.0：Phase 2 执行包（精度增强）.md](./Claude%20Code%202.0：Phase%202%20执行包（精度增强）.md)
- [Claude Code 2.0：Phase 3 执行包（灰度准备）.md](./Claude%20Code%202.0：Phase%203%20执行包（灰度准备）.md)

## 1. 架构目标与设计理念

当前主流 Agent 架构（如初代 Claude Code）常见模式是 `Monolithic Prompt` + 刚性外部拦截器，会带来三类核心问题：

- 上下文膨胀（Context Bloat）：每次请求都携带大体量系统指令和工具定义，成本高、时延高。
- 能力边界模糊：一个模型同时承担规划、编码、终端执行与状态反馈维护，容易顾此失彼。
- 状态机僵化（Rigid State Machine）：外部硬编码控制逻辑可能与模型真实意图冲突，导致流程卡死。

Claude Code 2.0 的核心理念：

- 职责解耦（Decoupling）：把“全能型大 Agent”拆成领域化微智能体。
- 动态状态推演（Implicit State）：弱化手工任务视图维护，交由底层事件流驱动。
- 按需长效记忆（Vectorized Memory）：从全量文本注入转向细粒度语义检索。

## 2. 核心系统模块与架构流

系统分为三层：`网关与路由层`、`执行集群层 (Execution Swarm)`、`基础设施与记忆层`。

### 2.1 网关与路由层 (Router Gateway)

系统统一入口，使用低延迟、低成本模型。

- 输入解析：接收用户自然语言输入。
- 意图分类器（Intent Classifier）：识别查询、架构设计、代码修改、闲聊等请求类型。
- 动态上下文拼装（Dynamic Context Builder）：仅拉取当前任务必需上下文（如活跃文件、选中片段）。
- 派发机制（Dispatcher）：按意图唤醒目标微智能体。

### 2.2 微智能体执行集群 (Micro-Agent Swarm)

多个专家智能体共享底层沙盒，但独立运行、职责隔离。

#### A. 侦察兵 (Scout Agent)

- 职责：环境感知、上下文提取、语义检索。
- 不具备能力：写代码、改配置。
- 核心工具：
  - `semantic_codebase_search(query)`：向量语义检索，替代低效正则搜索。
  - `get_file_ast(path)`：返回结构化 AST，用于快速定位函数/节点。
  - `trace_dependency(symbol)`：追踪函数/类的依赖与调用链。
- 输出：生成精简上下文报告（Context Map），交给规划师或直接返回给用户。

#### B. 规划师 (Architect Agent)

- 职责：复杂需求拆解、跨文件改动方案设计、规范约束落地。
- 上下文加载：通过 RAG 注入项目规范与历史架构决策。
- 核心工具：
  - `draft_implementation_plan(context_map, user_goal)`：输出标准化实现方案。
  - `request_user_review()`：发起用户确认并挂起流程。

#### C. 工程师 (Coder Agent)

- 职责：高确定性执行代码变更。
- 特征：提示词精简，避免二次设计，严格按方案施工。
- 核心工具：
  - `replace_ast_node(file, node_id, new_code)`：基于 AST 节点精准替换，避免行号替换错位。
  - `execute_shell_script(script)`：执行构建/环境命令。
- 输出：生成全部暂存修改（staged changes）。

#### D. 质检员 (QA Agent / Verifier)

- 职责：提交前自动化验证与视觉检查。
- 核心工具：
  - `run_static_analysis()`：静态检查。
  - `run_test_suite(target)`：单元/集成测试。
  - `browser_headless_check(url, action_script)`：无头浏览器执行 UI 验证。
- 反馈闭环：失败时将错误栈回传 Coder，形成 `Coder ↔ QA` 内循环，直至通过再对外报告。

## 3. 基础设施层 (Infrastructure Layer)

### 3.1 跨周期长效记忆库 (Evolving Vector Memory)

- 存储策略：使用本地向量数据库（如 Chroma、Qdrant、sqlite-vss）。
- 切片策略：把历史修复、规范、错误根因切分成语义块。
- 提取策略：请求进入时仅提取 Top-K 高相关上下文（默认 Top-2，低置信再提升到 Top-3~5）。

### 3.2 隐式状态事件流 (Implicit Status Event Stream)

状态反馈不再依赖模型显式调用任务工具维护，而是由底层事件监听自动推进。

```ts
// 底层控制器伪代码
SwarmEvents.on('AgentActivated', (agent) => {
  if (agent === 'Architect') StatusBus.emit('planning');
  if (agent === 'Coder') StatusBus.emit('coding');
});

SwarmEvents.on('ToolCalled', (toolName, args) => {
  if (toolName === 'replace_ast_node') {
    StatusBus.emit('file_updated', args.file);
  }
});
```

## 4. 旧架构痛点对比

| 维度 | Claude Code 1.0（现存架构） | Claude Code 2.0（微智能体集群） |
| --- | --- | --- |
| 系统指令大小 | 大体量全量注入（15k+ Token） | 路由和执行节点按需注入（显著压缩） |
| 进度与状态反馈 | 模型被迫调用任务工具维护状态 | 框架事件流自动推进状态 |
| 代码修改精度 | 行号/文本替换，易错位污染 | AST 节点级替换，外科手术式修改 |
| 长效记忆注入 | 全量历史文本拼接进 Prompt | Vector DB 语义检索按需注入 |
| 自我纠偏能力 | 错误常直接暴露用户 | 内置 Coder 与 QA 闭环自治修复 |

## 5. 结语

该设计不再依赖“用提示词硬约束模型”，而是通过工程化编排与底层可观测机制来兜底模型不确定性，让模型聚焦在推理与执行本身。
