<!--
- [INPUT]: 依赖 /CLAUDE.md 的目录规范与 src/cli 的命令入口
- [OUTPUT]: 提供 bin 目录的可执行包装入口说明
- [POS]: 项目根目录的命令包装层（L2）
- [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
-->

# /bin/

> L2 | 父级: /CLAUDE.md

- 主要功能：提供可直接执行的命令包装入口，屏蔽源码目录变动对外部调用方式的影响。
- 核心文件：`cc2.mjs`（可执行包装）-> `src/cli/cc2.mjs`（真实命令解析与执行）-> `src/core/*`（执行内核）。
- 实现原理：包装层仅负责转发，不承载业务逻辑；业务实现统一沉淀在 `src/` 下，保证目录职责清晰。
- 相关文件：上游 [../src/cli/CLAUDE.md](../src/cli/CLAUDE.md)；上游 [../tools/phase3-cli-smoke.mjs](../tools/phase3-cli-smoke.mjs)。
- 调用链路：`node bin/cc2.mjs` -> `src/cli/cc2.mjs` -> `src/core/*` -> `artifacts/*`。

## 成员清单

- [cc2.mjs](./cc2.mjs): `cc2` 命令包装入口，转发到 `src/cli/cc2.mjs`。

[PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
