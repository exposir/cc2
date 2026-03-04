/**
- [INPUT]: 依赖 Conversation Gateway 回放能力与执行会话轨迹
- [OUTPUT]: 对外提供 trace 回放一致性测试并记录 P3 样本
- [POS]: tools 模块的 Phase 3 回放测试入口，供 npm run test:replay 调用
- [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
*/

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runWorkflowWithAutoFix } from '../src/core/orchestrator.mjs';
import {
  startConversationSession,
  appendConversationTurn,
  materializeStructuredRequest,
  recordExecutionResult,
  replayConversationSession,
} from '../src/core/conversation-gateway.mjs';
import { appendP3Record, sessionToP3Record } from './phase3-session-utils.mjs';

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

async function main() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase3-replay-'));
  const targetFile = path.join(tmpDir, 'replay.mjs');
  fs.writeFileSync(targetFile, 'export const score = 10;\n', 'utf8');

  const conversation = startConversationSession({
    workspaceRoot: tmpDir,
    userId: 'phase3-replay-test',
  });

  appendConversationTurn({
    workspaceRoot: tmpDir,
    sessionId: conversation.session_id,
    role: 'user',
    content: [
      '请执行如下修改：',
      '<changes>',
      '[{"tool":"replace_ast_node","target_path":"replay.mjs","node_id":"line:1","new_code":"export const score = 20;"}]',
      '</changes>',
    ].join('\n'),
  });

  const requestWrap = materializeStructuredRequest({
    workspaceRoot: tmpDir,
    sessionId: conversation.session_id,
    intent: 'code_change',
    activeFiles: ['replay.mjs'],
    qaCommands: [`${process.execPath} --check replay.mjs`],
    reviewer: 'phase3-replay-test',
  });

  const session = await runWorkflowWithAutoFix({
    workspaceRoot: tmpDir,
    autoApprove: true,
    request: requestWrap.request,
    useLlm: true,
    maxRetry: 1,
  });

  assert(session.status === 'completed', `Expected completed, got ${session.status}`);

  recordExecutionResult({
    workspaceRoot: tmpDir,
    sessionId: conversation.session_id,
    traceId: session.request_id,
    status: session.status,
    errorCode: session.error_code,
    blockerCode: session.blocker_code,
  });

  const replay = replayConversationSession({
    workspaceRoot: tmpDir,
    sessionId: conversation.session_id,
  });

  assert(replay.summary.execution_count >= 1, 'Replay summary should contain execution count');
  assert(replay.summary.success_count >= 1, 'Replay summary should contain successful execution');
  assert(Array.isArray(replay.summary.linked_trace_ids), 'Replay summary missing linked_trace_ids');

  appendP3Record(sessionToP3Record(session, {
    scenario: 'replay_consistency',
    session_id: conversation.session_id,
    replay_ok: true,
    safety_ok: true,
  }));

  console.log('Phase 3 replay test passed.');
}

main();
