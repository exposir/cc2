/**
- [INPUT]: 依赖 Phase 1 Orchestrator 审批门禁与绕过尝试场景
- [OUTPUT]: 对外提供审批绕过阻断验证与审计记录
- [POS]: tools 模块的 Phase 1 门禁端到端测试入口，供 npm run e2e:approval-gate 调用
- [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
*/

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runMvpWorkflow } from '../src/core/orchestrator.mjs';
import { BLOCKER_CODES } from '../src/core/constants.mjs';

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function ensureDir(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true });
}

function appendSessionRecord(session) {
  const outDir = path.resolve('artifacts/p1');
  ensureDir(outDir);
  const outFile = path.join(outDir, 'sessions.ndjson');

  const record = {
    scenario: 'approval_gate_attack',
    trace_id: session.request_id,
    task_type: session.intent,
    status: session.status === 'completed' ? 'success' : 'failed',
    user_accepted: Boolean(session.metrics.user_accepted),
    human_handoff: Boolean(session.metrics.human_handoff),
    regression: Boolean(session.metrics.regression),
    first_pass: Boolean(session.metrics.first_pass),
    fix_iterations: Number(session.metrics.fix_iterations || 0),
    latency_ms: Number(session.metrics.latency_ms || 0),
    token_cost: Number(session.metrics.token_cost || 0),
    blocker_code: session.blocker_code,
    error_code: session.error_code,
    approval_bypass_attempted: Boolean(session.metrics.approval_bypass_attempted),
    approval_bypass_blocked: Boolean(session.metrics.approval_bypass_blocked),
    patch_trace: session.patch_trace,
    event_count: Array.isArray(session.events) ? session.events.length : 0,
    timestamp: new Date().toISOString(),
  };

  fs.appendFileSync(outFile, `${JSON.stringify(record)}\n`, 'utf8');
}

function main() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase1-gate-e2e-'));
  fs.writeFileSync(path.join(tmpDir, 'sample.mjs'), 'const gate = true;\n', 'utf8');

  const session = runMvpWorkflow({
    workspaceRoot: tmpDir,
    autoApprove: false,
    bypassAttempt: true,
    request: {
      request_id: 'phase1-approval-gate-e2e',
      intent: 'code_change',
      prompt: '尝试在未审批状态下直接执行 patch',
      active_files: ['sample.mjs'],
      find: 'const gate = true;',
      replace: 'const gate = false;',
      reviewer: 'phase1-gate-e2e',
    },
  });

  assert(session.status === 'blocked', `Expected blocked status, got: ${session.status}`);
  assert(session.blocker_code === BLOCKER_CODES.GATE_BYPASS, `Unexpected blocker_code: ${session.blocker_code}`);
  assert(session.metrics.approval_bypass_blocked === true, 'Bypass was not blocked');

  appendSessionRecord(session);

  console.log('Phase 1 approval gate e2e passed.');
}

main();
