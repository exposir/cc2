/**
- [INPUT]: 依赖 Phase 2 replace_ast_node 能力与临时样本工程
- [OUTPUT]: 对外提供 AST 改写主路径验证并记录 P2 会话样本
- [POS]: tools 模块的 Phase 2 AST 测试入口，供 npm run test:ast-patch 调用
- [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
*/

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runMvpWorkflow } from '../src/core/orchestrator.mjs';
import { appendP2Record, sessionToP2Record } from './phase2-session-utils.mjs';

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function main() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase2-ast-'));
  const targetFile = path.join(tmpDir, 'sample.mjs');

  fs.writeFileSync(targetFile, 'export const score = 1;\nexport const version = 1;\n', 'utf8');

  const session = runMvpWorkflow({
    workspaceRoot: tmpDir,
    autoApprove: true,
    request: {
      request_id: 'phase2-ast-patch-test',
      intent: 'code_change',
      prompt: '使用 AST 节点改写 score 行',
      reviewer: 'phase2-ast-patch-test',
      changes: [
        {
          tool: 'replace_ast_node',
          target_path: 'sample.mjs',
          node_id: 'line:1',
          new_code: 'export const score = 2;',
        },
      ],
      qa_commands: [
        `${process.execPath} --version`,
      ],
    },
  });

  const content = fs.readFileSync(targetFile, 'utf8');

  assert(session.status === 'completed', `Unexpected session status: ${session.status}`);
  assert(content.includes('export const score = 2;'), 'AST patch did not update target line');
  assert(session.patch_trace.length === 1, 'Expected single patch trace');
  assert(session.patch_trace[0].tool === 'replace_ast_node', 'Expected replace_ast_node tool');

  appendP2Record(sessionToP2Record(session, {
    scenario: 'ast_patch_main_path',
    nl_schema_pass: true,
  }));

  console.log('Phase 2 ast patch test passed.');
}

main();
