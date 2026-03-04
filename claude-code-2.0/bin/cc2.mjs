#!/usr/bin/env node
/**
- [INPUT]: 依赖用户命令行参数、会话状态文件与 core 执行能力
- [OUTPUT]: 对外提供 cc2 命令行入口（run/session start|ask|approve|resume|replay）
- [POS]: claude-code-2.0 的 CLI 入口，连接用户终端与微智能体执行链路
- [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
*/

import fs from 'node:fs';
import path from 'node:path';
import {
  runWorkflowWithAutoFix,
} from '../core/orchestrator.mjs';
import { generateChangesWithDeepSeek } from '../core/deepseek-provider.mjs';
import {
  startConversationSession,
  appendConversationTurn,
  materializeStructuredRequest,
  markPlanApproved,
  recordExecutionResult,
  replayConversationSession,
  loadConversationSession,
  saveConversationSession,
  resolveClarificationTurn,
} from '../core/conversation-gateway.mjs';

function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith('--')) {
      out._.push(token);
      continue;
    }

    const key = token.slice(2);
    const next = argv[i + 1];
    if (!next || next.startsWith('--')) {
      out[key] = true;
      continue;
    }

    if (out[key] === undefined) {
      out[key] = next;
    } else if (Array.isArray(out[key])) {
      out[key].push(next);
    } else {
      out[key] = [out[key], next];
    }
    i += 1;
  }

  return out;
}

function asArray(value) {
  if (value === undefined || value === null) return [];
  if (Array.isArray(value)) return value.map((item) => String(item));
  return [String(value)];
}

function splitCsv(value) {
  return asArray(value)
    .flatMap((item) => item.split(','))
    .map((item) => item.trim())
    .filter(Boolean);
}

function parseEnvLine(line) {
  const content = line.trim();
  if (!content || content.startsWith('#')) return null;
  const idx = content.indexOf('=');
  if (idx <= 0) return null;

  const key = content.slice(0, idx).trim();
  let value = content.slice(idx + 1).trim();
  if (!key) return null;

  if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
    value = value.slice(1, -1);
  }

  return { key, value };
}

function loadEnvFile(filePath) {
  if (!fs.existsSync(filePath)) return;
  const raw = fs.readFileSync(filePath, 'utf8');
  for (const line of raw.split('\n')) {
    const pair = parseEnvLine(line);
    if (!pair) continue;
    if (!process.env[pair.key]) {
      process.env[pair.key] = pair.value;
    }
  }
}

function loadLocalEnvFiles(workspaceRoot) {
  const root = path.resolve(workspaceRoot || process.cwd());
  const candidates = [
    path.resolve(root, 'env/.env.local'),
    path.resolve(root, 'env/.env'),
    path.resolve(root, '.env.local'),
    path.resolve(root, '.env'),
  ];
  for (const file of candidates) {
    loadEnvFile(file);
  }
}

function resolveApiKey(cliValue) {
  return String(
    cliValue
    || process.env.DEEPSEEK_API_KEY
    || process.env.DEEPSEEK_API_TOKEN
    || process.env.DS_API_KEY
    || '',
  ).trim();
}

function isCodeChangeRequest(request) {
  return String(request?.intent || '').trim().toLowerCase() === 'code_change';
}

function hasInlineChangesPrompt(request) {
  const prompt = String(request?.prompt || request?.nl_prompt || '');
  return /<changes>[\s\S]*<\/changes>/i.test(prompt);
}

async function generateInitialChanges({ request, llmModel, llmBaseUrl, llmApiKey }) {
  if (!isCodeChangeRequest(request)) return null;
  if (Array.isArray(request.llm_output) && request.llm_output.length > 0) return null;
  if (hasInlineChangesPrompt(request)) return null;

  const apiKey = resolveApiKey(llmApiKey);
  if (!apiKey) {
    throw new Error('Missing DeepSeek API key. Set DEEPSEEK_API_KEY or pass --llm-api-key.');
  }

  const result = await generateChangesWithDeepSeek({
    apiKey,
    model: llmModel,
    baseUrl: llmBaseUrl,
    request,
  });

  request.use_llm = true;
  request.nl_to_changes = true;
  request.llm_output = result.changes;
  return result;
}

function buildRetryGenerator({ llmModel, llmBaseUrl, llmApiKey }) {
  return async function regenerate(input) {
    const request = {
      ...(input?.request || {}),
      use_llm: true,
      nl_to_changes: true,
      retry_feedback: String(input?.feedback || ''),
      memory_hits: Array.isArray(input?.memory_hits) ? input.memory_hits : [],
    };

    try {
      const result = await generateChangesWithDeepSeek({
        apiKey: resolveApiKey(llmApiKey),
        model: llmModel,
        baseUrl: llmBaseUrl,
        request,
      });
      return {
        ok: true,
        reason: '',
        provider: result.provider,
        model: result.model,
        usage: result.usage,
        changes: result.changes,
      };
    } catch (error) {
      return {
        ok: false,
        reason: error?.message || 'llm regenerate failed',
        changes: [],
      };
    }
  };
}

async function executeRequest(input) {
  const workspaceRoot = path.resolve(input.workspaceRoot || process.cwd());
  const request = JSON.parse(JSON.stringify(input.request || {}));

  loadLocalEnvFiles(workspaceRoot);

  const initialLlm = await generateInitialChanges({
    request,
    llmModel: input.llmModel,
    llmBaseUrl: input.llmBaseUrl,
    llmApiKey: input.llmApiKey,
  });

  const session = await runWorkflowWithAutoFix({
    workspaceRoot,
    autoApprove: Boolean(input.autoApprove),
    request,
    useLlm: Boolean(initialLlm || request.use_llm || request.nl_to_changes),
    maxRetry: Number.isFinite(Number(input.maxRetry)) ? Number(input.maxRetry) : 3,
    llmRegenerateChanges: buildRetryGenerator({
      llmModel: input.llmModel,
      llmBaseUrl: input.llmBaseUrl,
      llmApiKey: input.llmApiKey,
    }),
  });

  if (initialLlm?.usage?.total_tokens) {
    session.metrics.token_cost = Number(session.metrics.token_cost || 0) + Number(initialLlm.usage.total_tokens || 0);
  }

  return { session, request, initialLlm };
}

function printJson(payload) {
  process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
}

function parseRequestForRun(flags) {
  if (flags.input) {
    const file = path.resolve(String(flags.input));
    if (!fs.existsSync(file)) {
      throw new Error(`Input file not found: ${file}`);
    }
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  }

  const prompt = String(flags.prompt || '').trim();
  if (!prompt) {
    throw new Error('run requires --input or --prompt');
  }

  return {
    request_id: String(flags['request-id'] || ''),
    intent: String(flags.intent || 'code_change'),
    prompt,
    reviewer: String(flags.reviewer || 'cli-user'),
    active_files: splitCsv(flags.files),
    qa_commands: asArray(flags['qa-command']).filter(Boolean),
  };
}

async function handleRun(flags) {
  const workspaceRoot = path.resolve(String(flags['workspace-root'] || process.cwd()));
  const request = parseRequestForRun(flags);

  const { session } = await executeRequest({
    workspaceRoot,
    request,
    autoApprove: Boolean(flags['auto-approve']),
    maxRetry: Number(flags['max-retry'] || 3),
    llmModel: String(flags['llm-model'] || ''),
    llmBaseUrl: String(flags['llm-base-url'] || ''),
    llmApiKey: String(flags['llm-api-key'] || ''),
  });

  printJson({
    request_id: session.request_id,
    status: session.status,
    blocker_code: session.blocker_code,
    error_code: session.error_code,
    fix_iterations: session.metrics.fix_iterations,
    token_cost: session.metrics.token_cost,
    memory_k: session.metrics.memory_k,
    memory_hit_count: session.metrics.memory_hit_count,
  });

  if (session.status !== 'completed') {
    process.exitCode = 2;
  }
}

async function handleSessionStart(flags) {
  const workspaceRoot = path.resolve(String(flags['workspace-root'] || process.cwd()));
  const session = startConversationSession({
    workspaceRoot,
    userId: String(flags.user || 'cli-user'),
  });

  printJson({
    session_id: session.session_id,
    status: session.status,
    workspace: session.workspace,
  });
}

async function handleSessionAsk(flags) {
  const workspaceRoot = path.resolve(String(flags['workspace-root'] || process.cwd()));
  const sessionId = String(flags['session-id'] || '').trim();
  const prompt = String(flags.prompt || '').trim();
  if (!sessionId) throw new Error('session ask requires --session-id');
  if (!prompt) throw new Error('session ask requires --prompt');

  const current = loadConversationSession({ workspaceRoot, sessionId });
  if (current.status === 'waiting_clarification') {
    resolveClarificationTurn({
      workspaceRoot,
      sessionId,
      answer: prompt,
    });
  } else {
    appendConversationTurn({
      workspaceRoot,
      sessionId,
      role: 'user',
      content: prompt,
    });
  }

  const wrapped = materializeStructuredRequest({
    workspaceRoot,
    sessionId,
    intent: String(flags.intent || 'code_change'),
    reviewer: String(flags.reviewer || 'cli-user'),
    activeFiles: splitCsv(flags.files),
    qaCommands: asArray(flags['qa-command']).filter(Boolean),
  });

  const { session: executionSession, request } = await executeRequest({
    workspaceRoot,
    request: wrapped.request,
    autoApprove: false,
    maxRetry: Number(flags['max-retry'] || 3),
    llmModel: String(flags['llm-model'] || ''),
    llmBaseUrl: String(flags['llm-base-url'] || ''),
    llmApiKey: String(flags['llm-api-key'] || ''),
  });

  const toSave = loadConversationSession({ workspaceRoot, sessionId });
  toSave.pending_request = request;
  toSave.pending_plan_id = executionSession.plan_id;
  saveConversationSession({ workspaceRoot, session: toSave });

  recordExecutionResult({
    workspaceRoot,
    sessionId,
    traceId: executionSession.request_id,
    status: executionSession.status,
    errorCode: executionSession.error_code,
    blockerCode: executionSession.blocker_code,
  });

  printJson({
    session_id: sessionId,
    request_id: executionSession.request_id,
    status: executionSession.status,
    blocker_code: executionSession.blocker_code,
    error_code: executionSession.error_code,
    next_action: executionSession.status === 'waiting_clarification'
      ? 'provide clarification via session ask'
      : 'approve via session approve',
  });

  if (!['awaiting_approval', 'waiting_clarification', 'completed'].includes(executionSession.status)) {
    process.exitCode = 2;
  }
}

async function handleSessionApprove(flags) {
  const workspaceRoot = path.resolve(String(flags['workspace-root'] || process.cwd()));
  const sessionId = String(flags['session-id'] || '').trim();
  if (!sessionId) throw new Error('session approve requires --session-id');

  const session = markPlanApproved({
    workspaceRoot,
    sessionId,
  });

  printJson({
    session_id: session.session_id,
    status: session.status,
    pending_plan_id: session.pending_plan_id,
  });
}

async function handleSessionResume(flags) {
  const workspaceRoot = path.resolve(String(flags['workspace-root'] || process.cwd()));
  const sessionId = String(flags['session-id'] || '').trim();
  if (!sessionId) throw new Error('session resume requires --session-id');

  const conversation = loadConversationSession({ workspaceRoot, sessionId });
  if (!conversation.pending_request) {
    throw new Error('No pending request found in session; run session ask first.');
  }

  const { session: executionSession } = await executeRequest({
    workspaceRoot,
    request: conversation.pending_request,
    autoApprove: true,
    maxRetry: Number(flags['max-retry'] || 3),
    llmModel: String(flags['llm-model'] || ''),
    llmBaseUrl: String(flags['llm-base-url'] || ''),
    llmApiKey: String(flags['llm-api-key'] || ''),
  });

  recordExecutionResult({
    workspaceRoot,
    sessionId,
    traceId: executionSession.request_id,
    status: executionSession.status,
    errorCode: executionSession.error_code,
    blockerCode: executionSession.blocker_code,
  });

  printJson({
    session_id: sessionId,
    request_id: executionSession.request_id,
    status: executionSession.status,
    blocker_code: executionSession.blocker_code,
    error_code: executionSession.error_code,
    fix_iterations: executionSession.metrics.fix_iterations,
  });

  if (executionSession.status !== 'completed') {
    process.exitCode = 2;
  }
}

async function handleSessionReplay(flags) {
  const workspaceRoot = path.resolve(String(flags['workspace-root'] || process.cwd()));
  const sessionId = String(flags['session-id'] || '').trim();
  if (!sessionId) throw new Error('session replay requires --session-id');

  const replay = replayConversationSession({ workspaceRoot, sessionId });
  printJson(replay.summary);
}

function printUsage() {
  const lines = [
    'cc2 usage:',
    '  cc2 run --prompt "..." [--files a.js,b.js] [--auto-approve]',
    '  cc2 session start [--workspace-root .] [--user cli-user]',
    '  cc2 session ask --session-id <id> --prompt "..." [--files a.js,b.js]',
    '  cc2 session approve --session-id <id>',
    '  cc2 session resume --session-id <id>',
    '  cc2 session replay --session-id <id>',
  ];
  process.stdout.write(`${lines.join('\n')}\n`);
}

async function main() {
  const argv = process.argv.slice(2);
  const command = argv[0];

  if (!command || ['-h', '--help', 'help'].includes(command)) {
    printUsage();
    return;
  }

  if (command === 'run') {
    const flags = parseArgs(argv.slice(1));
    await handleRun(flags);
    return;
  }

  if (command === 'session') {
    const sub = argv[1];
    const flags = parseArgs(argv.slice(2));

    if (sub === 'start') {
      await handleSessionStart(flags);
      return;
    }
    if (sub === 'ask') {
      await handleSessionAsk(flags);
      return;
    }
    if (sub === 'approve') {
      await handleSessionApprove(flags);
      return;
    }
    if (sub === 'resume') {
      await handleSessionResume(flags);
      return;
    }
    if (sub === 'replay') {
      await handleSessionReplay(flags);
      return;
    }
  }

  throw new Error(`Unknown command: ${argv.join(' ')}`);
}

main().catch((error) => {
  process.stderr.write(`${error.message || String(error)}\n`);
  process.exitCode = 1;
});
