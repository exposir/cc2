/**
- [INPUT]: 依赖工作区路径、用户多轮输入与执行会话结果
- [OUTPUT]: 对外提供会话创建、轮次写入、澄清恢复、审批挂起与回放摘要
- [POS]: core 模块的会话编排层，负责 Phase 3 多轮交互与状态持久化
- [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
*/

import fs from 'node:fs';
import path from 'node:path';
import { ERROR_CODES, makeId } from './constants.mjs';

const DEFAULT_P3_DIR = 'artifacts/p3';
const DEFAULT_CONVERSATION_DIR = `${DEFAULT_P3_DIR}/conversations`;

function resolveWorkspaceRoot(workspaceRoot) {
  return path.resolve(workspaceRoot || process.cwd());
}

function ensureDir(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true });
}

function sessionDir(workspaceRoot) {
  const root = resolveWorkspaceRoot(workspaceRoot);
  const dir = path.resolve(root, DEFAULT_CONVERSATION_DIR);
  ensureDir(dir);
  return dir;
}

function sessionPath(workspaceRoot, sessionId) {
  return path.join(sessionDir(workspaceRoot), `${sessionId}.json`);
}

function readJson(filePath) {
  const raw = fs.readFileSync(filePath, 'utf8');
  return JSON.parse(raw);
}

function writeJson(filePath, value) {
  ensureDir(path.dirname(filePath));
  fs.writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

function createTurn(role, content, extras = {}) {
  return {
    turn_id: makeId('turn'),
    role,
    content: String(content || ''),
    at: new Date().toISOString(),
    ...extras,
  };
}

function assertSessionExists(workspaceRoot, sessionId) {
  const file = sessionPath(workspaceRoot, sessionId);
  if (!fs.existsSync(file)) {
    const error = new Error(`Conversation session not found: ${sessionId}`);
    error.code = ERROR_CODES.SESSION_NOT_FOUND;
    throw error;
  }
  return file;
}

function assertStatus(session, expectedStatuses) {
  if (expectedStatuses.includes(session.status)) return;
  const error = new Error(`Invalid session status: ${session.status}`);
  error.code = ERROR_CODES.SESSION_STATE_INVALID;
  throw error;
}

function latestUserGoal(turns = []) {
  for (let i = turns.length - 1; i >= 0; i -= 1) {
    const turn = turns[i];
    if (turn.role === 'user' && String(turn.content || '').trim()) {
      return String(turn.content).trim();
    }
  }
  return '';
}

function collectClarifications(turns = []) {
  return turns
    .filter((turn) => turn.role === 'user' && turn.type === 'clarification_answer')
    .map((turn) => ({
      turn_id: turn.turn_id,
      answer: turn.content,
      reply_to: turn.reply_to || null,
    }));
}

export function startConversationSession(input = {}) {
  const workspaceRoot = resolveWorkspaceRoot(input.workspaceRoot);
  const sessionId = input.sessionId || makeId('session');

  const session = {
    session_id: sessionId,
    user_id: String(input.userId || 'local-user'),
    workspace: workspaceRoot,
    status: 'active',
    turns: [],
    linked_trace_ids: [],
    executions: [],
    last_structured_request_id: null,
    pending_request: null,
    pending_plan_id: null,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };

  writeJson(sessionPath(workspaceRoot, sessionId), session);
  return session;
}

export function loadConversationSession(input = {}) {
  const workspaceRoot = resolveWorkspaceRoot(input.workspaceRoot);
  const sessionId = String(input.sessionId || '').trim();
  const file = assertSessionExists(workspaceRoot, sessionId);
  return readJson(file);
}

export function saveConversationSession(input = {}) {
  const workspaceRoot = resolveWorkspaceRoot(input.workspaceRoot);
  const session = input.session;
  if (!session || !session.session_id) {
    const error = new Error('session payload is required');
    error.code = ERROR_CODES.SESSION_STATE_INVALID;
    throw error;
  }

  session.updated_at = new Date().toISOString();
  writeJson(sessionPath(workspaceRoot, session.session_id), session);
  return session;
}

export function appendConversationTurn(input = {}) {
  const session = loadConversationSession(input);
  assertStatus(session, ['active', 'waiting_clarification', 'waiting_review']);

  const turn = createTurn(input.role || 'user', input.content || '', {
    type: input.type || 'message',
    reply_to: input.replyTo || null,
  });

  session.turns.push(turn);
  saveConversationSession({ workspaceRoot: session.workspace, session });

  return { session, turn };
}

export function materializeStructuredRequest(input = {}) {
  const session = loadConversationSession(input);
  const intent = String(input.intent || 'code_change');
  const requestId = makeId('req');
  const userGoal = latestUserGoal(session.turns);

  const request = {
    request_id: requestId,
    session_id: session.session_id,
    intent,
    prompt: userGoal,
    reviewer: String(input.reviewer || session.user_id || 'local-user'),
    use_llm: true,
    nl_to_changes: true,
    active_files: Array.isArray(input.activeFiles) ? input.activeFiles : [],
    qa_commands: Array.isArray(input.qaCommands) ? input.qaCommands : [],
    clarifications: collectClarifications(session.turns),
  };

  session.last_structured_request_id = requestId;
  session.pending_request = request;
  session.pending_plan_id = null;
  session.status = 'waiting_review';
  saveConversationSession({ workspaceRoot: session.workspace, session });

  return { session, request };
}

export function resolveClarificationTurn(input = {}) {
  const session = loadConversationSession(input);
  assertStatus(session, ['waiting_clarification']);

  const turn = createTurn('user', input.answer || '', {
    type: 'clarification_answer',
    reply_to: input.turnId || null,
  });

  session.turns.push(turn);
  session.status = 'active';

  if (session.pending_request) {
    const suffix = String(input.answer || '').trim();
    if (suffix) {
      session.pending_request.prompt = `${session.pending_request.prompt}\n\n澄清回答: ${suffix}`;
    }
  }

  saveConversationSession({ workspaceRoot: session.workspace, session });
  return { session, turn };
}

export function markClarificationNeeded(input = {}) {
  const session = loadConversationSession(input);
  session.status = 'waiting_clarification';
  session.pending_plan_id = input.planId || session.pending_plan_id || null;
  saveConversationSession({ workspaceRoot: session.workspace, session });
  return session;
}

export function markPlanApproved(input = {}) {
  const session = loadConversationSession(input);
  assertStatus(session, ['waiting_review', 'active']);
  session.status = 'active';
  session.pending_plan_id = input.planId || session.pending_plan_id || null;
  saveConversationSession({ workspaceRoot: session.workspace, session });
  return session;
}

export function recordExecutionResult(input = {}) {
  const session = loadConversationSession(input);
  const execution = {
    trace_id: input.traceId || null,
    status: input.status || 'unknown',
    error_code: input.errorCode || null,
    blocker_code: input.blockerCode || 'none',
    at: new Date().toISOString(),
  };

  session.executions = Array.isArray(session.executions) ? session.executions : [];
  session.executions.push(execution);

  if (execution.trace_id && !session.linked_trace_ids.includes(execution.trace_id)) {
    session.linked_trace_ids.push(execution.trace_id);
  }

  if (execution.status === 'waiting_clarification') {
    session.status = 'waiting_clarification';
  } else if (execution.status === 'completed') {
    session.status = 'active';
    session.pending_request = null;
    session.pending_plan_id = null;
  }

  saveConversationSession({ workspaceRoot: session.workspace, session });
  return session;
}

export function replayConversationSession(input = {}) {
  const session = loadConversationSession(input);
  if (!Array.isArray(session.executions) || session.executions.length === 0) {
    const error = new Error(`No replayable execution found for session: ${session.session_id}`);
    error.code = ERROR_CODES.REPLAY_NOT_FOUND;
    throw error;
  }

  const summary = {
    session_id: session.session_id,
    execution_count: session.executions.length,
    success_count: session.executions.filter((item) => item.status === 'completed').length,
    failure_count: session.executions.filter((item) => item.status === 'failed').length,
    waiting_clarification_count: session.executions.filter((item) => item.status === 'waiting_clarification').length,
    linked_trace_ids: session.linked_trace_ids,
    latest_execution_at: session.executions[session.executions.length - 1].at,
  };

  return {
    session,
    summary,
  };
}
