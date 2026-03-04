/**
- [INPUT]: 依赖 Phase 1 core/orchestrator 能力与临时工作区样本文件
- [OUTPUT]: 对外提供 MVP 闭环核心路径自测与 sessions 审计记录
- [POS]: tools 模块的 Phase 1 核心测试入口，供 npm run test:core 调用
- [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
*/

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runMvpWorkflow } from '../src/core/orchestrator.mjs';

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function ensureDir(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true });
}

function sessionToRecord(session) {
  return {
    scenario: 'core_happy_path',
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
    qa_command_count: Number(session.metrics.qa_command_count || 0),
    event_count: Array.isArray(session.events) ? session.events.length : 0,
    timestamp: new Date().toISOString(),
  };
}

function appendSessionRecord(record) {
  const outDir = path.resolve('artifacts/p1');
  ensureDir(outDir);
  const outFile = path.join(outDir, 'sessions.ndjson');
  fs.appendFileSync(outFile, `${JSON.stringify(record)}\n`, 'utf8');
}

function main() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase1-core-test-'));
  const fileA = path.join(tmpDir, 'sample-a.mjs');
  const fileB = path.join(tmpDir, 'sample-b.mjs');

  fs.writeFileSync(fileA, 'export const alpha = 1;\n', 'utf8');
  fs.writeFileSync(fileB, 'export const beta = 10;\n', 'utf8');

  const session = runMvpWorkflow({
    workspaceRoot: tmpDir,
    autoApprove: true,
    request: {
      request_id: 'phase1-core-test',
      intent: 'code_change',
      prompt: '同时修改两个文件并执行 QA 命令编排',
      active_files: ['sample-a.mjs', 'sample-b.mjs'],
      changes: [
        {
          target_path: 'sample-a.mjs',
          find: 'export const alpha = 1;',
          replace: 'export const alpha = 2;',
        },
        {
          target_path: 'sample-b.mjs',
          find: 'export const beta = 10;',
          replace: 'export const beta = 20;',
        },
      ],
      qa_commands: [
        `${process.execPath} --version`,
        'echo qa_pipeline_ok',
      ],
      reviewer: 'phase1-core-test',
    },
  });

  const contentA = fs.readFileSync(fileA, 'utf8');
  const contentB = fs.readFileSync(fileB, 'utf8');

  assert(session.status === 'completed', `Unexpected session status: ${session.status}`);
  assert(contentA.includes('export const alpha = 2;'), 'text_patch did not update sample-a.mjs');
  assert(contentB.includes('export const beta = 20;'), 'text_patch did not update sample-b.mjs');
  assert(session.error_code === null, `Unexpected error_code: ${session.error_code}`);
  assert(session.patch_trace.length === 2, `Expected 2 patch traces, got ${session.patch_trace.length}`);
  assert(session.qa?.tests?.steps?.length === 2, 'QA command orchestration did not run two commands');
  assert(session.metrics.qa_command_count === 2, `Unexpected qa_command_count: ${session.metrics.qa_command_count}`);

  appendSessionRecord(sessionToRecord(session));

  console.log('Phase 1 core test passed.');
}

main();
