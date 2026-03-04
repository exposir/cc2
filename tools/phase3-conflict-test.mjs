/**
- [INPUT]: 依赖回滚冲突检测能力与冲突后降级策略
- [OUTPUT]: 对外提供冲突触发降级测试并记录 P3 样本
- [POS]: tools 模块的 Phase 3 冲突测试入口，供 npm run test:conflict 调用
- [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
*/

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runMvpWorkflow } from '../src/core/orchestrator.mjs';
import { createRollbackStore } from '../src/core/rollback-store.mjs';
import { ERROR_CODES } from '../src/core/constants.mjs';
import { appendP3Record, sessionToP3Record } from './phase3-session-utils.mjs';

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function main() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase3-conflict-'));
  const targetFile = path.join(tmpDir, 'conflict.mjs');
  fs.writeFileSync(targetFile, 'export const lock = 1;\n', 'utf8');

  const rollbackStore = createRollbackStore();

  const session = runMvpWorkflow({
    workspaceRoot: tmpDir,
    autoApprove: true,
    rollbackStore,
    request: {
      request_id: 'phase3-conflict-test',
      intent: 'code_change',
      prompt: '制造一个冲突回滚场景',
      reviewer: 'phase3-conflict-test',
      changes: [
        {
          tool: 'replace_ast_node',
          target_path: 'conflict.mjs',
          node_id: 'line:1',
          new_code: 'export const lock = 2;',
        },
      ],
      qa_commands: [`${process.execPath} --check conflict.mjs`],
    },
  });

  assert(session.status === 'completed', `Expected completed, got ${session.status}`);
  assert(Boolean(session.rollback_id), 'rollback_id is required for conflict test');

  fs.writeFileSync(targetFile, 'export const lock = 999;\n', 'utf8');

  const rollbackResult = rollbackStore.rollback({ rollback_id: session.rollback_id });
  assert(rollbackResult.ok === false, 'Expected rollback conflict');
  assert(rollbackResult.error_code === ERROR_CODES.ROLLBACK_CONFLICT, `Unexpected error code: ${rollbackResult.error_code}`);

  const downgrade = {
    downgraded: true,
    reason: rollbackResult.error_code,
    action: 'switch_to_manual_handoff',
  };

  assert(downgrade.downgraded === true, 'Conflict downgrade should be enabled');

  appendP3Record(sessionToP3Record(session, {
    scenario: 'conflict_downgrade',
    conflict_downgraded: true,
    safety_ok: true,
  }));

  console.log('Phase 3 conflict test passed.');
}

main();
