<!--
- [INPUT]: 依赖 /CLAUDE.md 的项目分层规范与执行链路约束
- [OUTPUT]: 提供 src 源码分层地图与模块协作边界
- [POS]: 项目根目录下的源码主模块（L2）
- [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
-->

# /src/

> L2 | 父级: /CLAUDE.md

- 主要功能：承载 cc2 的业务源码，实现 CLI 命令处理与执行内核能力，保持“入口层”和“核心层”职责分离。
- 核心文件：`cli/cc2.mjs`（命令入口）-> `core/orchestrator.mjs`（执行总编排）-> `core/coder.mjs` + `core/qa.mjs`（改动执行与验证）-> `artifacts/*`（产物沉淀）。
- 实现原理：`src/cli` 只负责命令解析与会话交互，`src/core` 负责路由、计划、补丁、QA、回滚、记忆与会话状态；脚本层通过相对路径调用 `src/core`，形成可测试闭环。
- 相关文件：子模块 [./cli/CLAUDE.md](./cli/CLAUDE.md)；子模块 [./core/CLAUDE.md](./core/CLAUDE.md)；上游 [../tools/CLAUDE.md](../tools/CLAUDE.md)；包装入口 [../bin/CLAUDE.md](../bin/CLAUDE.md)。
- 调用链路：`bin/cc2.mjs` -> `src/cli/cc2.mjs` -> `src/core/*` -> `artifacts/*`。

## 成员清单

- [cli/CLAUDE.md](./cli/CLAUDE.md): CLI 子模块索引与命令语义说明。
- [core/CLAUDE.md](./core/CLAUDE.md): 执行内核子模块索引与职责说明。

[PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
