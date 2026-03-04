/**
- [INPUT]: 依赖补丁执行结果与 rollback_store 幂等/冲突规则
- [OUTPUT]: 对外提供回滚成功、幂等与冲突检测测试并记录 P2 样本
- [POS]: tools 模块的 Phase 2 回滚测试入口，供 npm run test:rollback 调用
- [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
*/

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { applyImplementationPlan } from '../src/core/coder.mjs';
import { createRollbackStore } from '../src/core/rollback-store.mjs';
import { ERROR_CODES } from '../src/core/constants.mjs';
import { appendP2Record } from './phase2-session-utils.mjs';

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function main() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase2-rollback-'));
  const targetFile = path.join(tmpDir, 'rollback.mjs');
  const rollbackStore = createRollbackStore();

  fs.writeFileSync(targetFile, 'export const value = 1;\n', 'utf8');

  const planSuccess = {
    changes: [
      {
        change_id: 'chg-rb-1',
        plan_item_id: 'PLAN-01',
        tool: 'text_patch',
        input: {
          target_path: 'rollback.mjs',
          find: 'export const value = 1;',
          replace: 'export const value = 2;',
        },
      },
    ],
  };

  const applySuccess = applyImplementationPlan({
    plan: planSuccess,
    workspaceRoot: tmpDir,
    traceId: 'trace-rollback-success',
    rollbackStore,
  });

  assert(applySuccess.ok === true, `applyImplementationPlan failed: ${applySuccess.error_code}`);
  assert(Boolean(applySuccess.rollback_id), 'rollback_id missing after successful apply');

  const rollbackOnce = rollbackStore.rollback({ rollback_id: applySuccess.rollback_id });
  assert(rollbackOnce.ok === true, `rollback failed: ${rollbackOnce.error_code}`);

  const rollbackTwice = rollbackStore.rollback({ rollback_id: applySuccess.rollback_id });
  assert(rollbackTwice.ok === true, 'idempotent rollback should still be ok');
  assert(rollbackTwice.idempotent === true, 'second rollback should be idempotent');

  const restored = fs.readFileSync(targetFile, 'utf8');
  assert(restored.includes('export const value = 1;'), 'file was not restored to original content');

  appendP2Record({
    scenario: 'rollback_success_idempotent',
    trace_id: 'trace-rollback-success',
    status: 'success',
    ast_used: false,
    rollback_id: applySuccess.rollback_id,
    rollback_success: true,
    rollback_idempotent: true,
    rollback_conflict: false,
    nl_schema_pass: true,
    llm_path: false,
    latency_ms: 0,
    token_cost: 0,
    timestamp: new Date().toISOString(),
  });

  const planConflict = {
    changes: [
      {
        change_id: 'chg-rb-2',
        plan_item_id: 'PLAN-02',
        tool: 'text_patch',
        input: {
          target_path: 'rollback.mjs',
          find: 'export const value = 1;',
          replace: 'export const value = 3;',
        },
      },
    ],
  };

  const applyConflict = applyImplementationPlan({
    plan: planConflict,
    workspaceRoot: tmpDir,
    traceId: 'trace-rollback-conflict',
    rollbackStore,
  });
  assert(applyConflict.ok === true, `second apply failed: ${applyConflict.error_code}`);

  fs.writeFileSync(targetFile, 'export const value = 999;\n', 'utf8');

  const rollbackConflict = rollbackStore.rollback({ rollback_id: applyConflict.rollback_id });
  assert(rollbackConflict.ok === false, 'conflict rollback should fail');
  assert(rollbackConflict.error_code === ERROR_CODES.ROLLBACK_CONFLICT, `unexpected conflict error code: ${rollbackConflict.error_code}`);

  appendP2Record({
    scenario: 'rollback_conflict_detected',
    trace_id: 'trace-rollback-conflict',
    status: 'failed',
    ast_used: false,
    rollback_id: applyConflict.rollback_id,
    rollback_success: false,
    rollback_idempotent: false,
    rollback_conflict: true,
    nl_schema_pass: true,
    llm_path: false,
    latency_ms: 0,
    token_cost: 0,
    timestamp: new Date().toISOString(),
  });

  console.log('Phase 2 rollback test passed.');
}

main();
