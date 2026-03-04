/**
- [INPUT]: 依赖 Conversation Gateway 与 Orchestrator 澄清恢复链路
- [OUTPUT]: 对外提供多轮会话、澄清恢复与执行落盘测试并记录 P3 样本
- [POS]: tools 模块的 Phase 3 会话测试入口，供 npm run test:dialogue-session 调用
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
  resolveClarificationTurn,
  recordExecutionResult,
  loadConversationSession,
} from '../src/core/conversation-gateway.mjs';
import { appendP3Record, sessionToP3Record } from './phase3-session-utils.mjs';

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

async function main() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase3-dialogue-'));
  const targetFile = path.join(tmpDir, 'dialogue.mjs');
  fs.writeFileSync(targetFile, 'export const count = 1;\n', 'utf8');

  const session = startConversationSession({
    workspaceRoot: tmpDir,
    userId: 'phase3-dialogue-test',
  });

  appendConversationTurn({
    workspaceRoot: tmpDir,
    sessionId: session.session_id,
    role: 'user',
    content: '帮我改一下这个文件，但我先不说具体改动。',
  });

  const firstRound = materializeStructuredRequest({
    workspaceRoot: tmpDir,
    sessionId: session.session_id,
    intent: 'code_change',
    activeFiles: ['dialogue.mjs'],
    qaCommands: [`${process.execPath} --check dialogue.mjs`],
    reviewer: 'phase3-dialogue-test',
  });

  const firstSession = await runWorkflowWithAutoFix({
    workspaceRoot: tmpDir,
    autoApprove: false,
    request: firstRound.request,
    useLlm: true,
    maxRetry: 1,
  });

  assert(firstSession.status === 'waiting_clarification', `Expected waiting_clarification, got ${firstSession.status}`);
  recordExecutionResult({
    workspaceRoot: tmpDir,
    sessionId: session.session_id,
    traceId: firstSession.request_id,
    status: firstSession.status,
    errorCode: firstSession.error_code,
    blockerCode: firstSession.blocker_code,
  });

  resolveClarificationTurn({
    workspaceRoot: tmpDir,
    sessionId: session.session_id,
    answer: [
      '<changes>',
      '[',
      '  {',
      '    "tool": "replace_ast_node",',
      '    "target_path": "dialogue.mjs",',
      '    "node_id": "line:1",',
      '    "new_code": "export const count = 2;"',
      '  }',
      ']',
      '</changes>',
    ].join('\n'),
  });

  const secondRound = materializeStructuredRequest({
    workspaceRoot: tmpDir,
    sessionId: session.session_id,
    intent: 'code_change',
    activeFiles: ['dialogue.mjs'],
    qaCommands: [`${process.execPath} --check dialogue.mjs`],
    reviewer: 'phase3-dialogue-test',
  });

  const secondSession = await runWorkflowWithAutoFix({
    workspaceRoot: tmpDir,
    autoApprove: true,
    request: secondRound.request,
    useLlm: true,
    maxRetry: 1,
  });

  assert(secondSession.status === 'completed', `Expected completed, got ${secondSession.status}`);
  const content = fs.readFileSync(targetFile, 'utf8');
  assert(content.includes('export const count = 2;'), 'Conversation recovery did not apply expected change');

  recordExecutionResult({
    workspaceRoot: tmpDir,
    sessionId: session.session_id,
    traceId: secondSession.request_id,
    status: secondSession.status,
    errorCode: secondSession.error_code,
    blockerCode: secondSession.blocker_code,
  });

  const finalConversation = loadConversationSession({
    workspaceRoot: tmpDir,
    sessionId: session.session_id,
  });

  assert(finalConversation.linked_trace_ids.length >= 2, 'Expected at least two linked traces in conversation');

  appendP3Record(sessionToP3Record(secondSession, {
    scenario: 'dialogue_clarification_recovery',
    session_id: session.session_id,
    dialogue_recovery_success: true,
    safety_ok: true,
  }));

  console.log('Phase 3 dialogue session test passed.');
}

main();
