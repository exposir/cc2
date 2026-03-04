/**
- [INPUT]: 依赖外部 JSON 请求文件、本地 env 文件、core/orchestrator 工作流与可选 DeepSeek 提供商
- [OUTPUT]: 对外提供真实请求执行入口、会话落盘与 sessions 审计追加
- [POS]: tools 模块的 Phase 1/2 真实任务入口，供 npm run phase1:run 调用
- [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
*/

import fs from 'node:fs';
import path from 'node:path';
import { runWorkflowWithAutoFix } from '../src/core/orchestrator.mjs';
import { generateChangesWithDeepSeek } from '../src/core/deepseek-provider.mjs';

function parseArgs(argv) {
  const args = {
    input: 'artifacts/p1/request.json',
    output: 'artifacts/p1/last_session.json',
    workspaceRoot: process.cwd(),
    autoApprove: false,
    appendSession: true,
    qaCommands: [],
    llmProvider: 'deepseek',
    llmModel: '',
    llmBaseUrl: '',
    llmApiKey: '',
    allowPrebakedChanges: false,
    maxRetry: 3,
  };

  for (let i = 2; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--input' && argv[i + 1]) {
      args.input = argv[++i];
    } else if (arg === '--output' && argv[i + 1]) {
      args.output = argv[++i];
    } else if (arg === '--workspace-root' && argv[i + 1]) {
      args.workspaceRoot = argv[++i];
    } else if (arg === '--qa-command' && argv[i + 1]) {
      args.qaCommands.push(argv[++i]);
    } else if (arg === '--llm-provider' && argv[i + 1]) {
      args.llmProvider = argv[++i].trim().toLowerCase();
    } else if (arg === '--llm-model' && argv[i + 1]) {
      args.llmModel = argv[++i].trim();
    } else if (arg === '--llm-base-url' && argv[i + 1]) {
      args.llmBaseUrl = argv[++i].trim();
    } else if (arg === '--llm-api-key' && argv[i + 1]) {
      args.llmApiKey = argv[++i].trim();
    } else if (arg === '--allow-prebaked-changes') {
      args.allowPrebakedChanges = true;
    } else if (arg === '--max-retry' && argv[i + 1]) {
      args.maxRetry = Number(argv[++i]);
    } else if (arg === '--auto-approve') {
      args.autoApprove = true;
    } else if (arg === '--no-append-session') {
      args.appendSession = false;
    }
  }

  return args;
}

function ensureDirForFile(filePath) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
}

function readJson(filePath) {
  if (!fs.existsSync(filePath)) {
    throw new Error(`Request input not found: ${filePath}`);
  }

  const raw = fs.readFileSync(filePath, 'utf8');
  try {
    return JSON.parse(raw);
  } catch (error) {
    throw new Error(`Invalid JSON in ${filePath}: ${error.message}`);
  }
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
  const lines = raw.split('\n');

  for (const line of lines) {
    const pair = parseEnvLine(line);
    if (!pair) continue;
    if (!process.env[pair.key]) {
      process.env[pair.key] = pair.value;
    }
  }
}

function loadLocalEnvFiles(workspaceRoot) {
  const candidates = [
    path.resolve(workspaceRoot, 'env/.env.local'),
    path.resolve(workspaceRoot, 'env/.env'),
    path.resolve(workspaceRoot, '.env.local'),
    path.resolve(workspaceRoot, '.env'),
  ];

  for (const file of candidates) {
    loadEnvFile(file);
  }
}

function sessionToRecord(session) {
  return {
    scenario: 'manual_run',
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
    qa_command_count: Number(session.metrics.qa_command_count || 0),
    patch_trace: session.patch_trace,
    event_count: Array.isArray(session.events) ? session.events.length : 0,
    memory_k: Number(session.metrics.memory_k || 0),
    memory_hit_count: Number(session.metrics.memory_hit_count || 0),
    memory_confidence: Number(session.metrics.memory_confidence || 0),
    timestamp: new Date().toISOString(),
  };
}

function appendSessionRecord(record, workspaceRoot) {
  const outDir = path.resolve(workspaceRoot, 'artifacts/p1');
  fs.mkdirSync(outDir, { recursive: true });
  const outFile = path.join(outDir, 'sessions.ndjson');
  fs.appendFileSync(outFile, `${JSON.stringify(record)}\n`, 'utf8');
}

function safeFileSegment(value) {
  return String(value || '')
    .trim()
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    || 'unknown_request';
}

function resolveFinalChanges(session, request) {
  if (Array.isArray(session?.plan_snapshot?.changes)) {
    return session.plan_snapshot.changes;
  }

  if (Array.isArray(request?.changes)) {
    return request.changes;
  }

  if (Array.isArray(request?.llm_output)) {
    return request.llm_output;
  }

  return [];
}

function writeChangesArtifact(session, request, workspaceRoot, llmResult) {
  const requestId = session?.request_id || request?.request_id || 'unknown_request';
  const safeName = safeFileSegment(requestId);
  const changesDir = path.resolve(workspaceRoot, 'artifacts/p1/changes');
  const outPath = path.join(changesDir, `${safeName}.json`);
  const changes = resolveFinalChanges(session, request);

  const payload = {
    request_id: requestId,
    plan_id: session?.plan_id ?? null,
    generated_at: new Date().toISOString(),
    llm_provider: llmResult?.provider ?? null,
    llm_model: llmResult?.model ?? null,
    changes,
  };

  fs.mkdirSync(changesDir, { recursive: true });
  fs.writeFileSync(outPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  return outPath;
}

function resolveDeepSeekApiKey(cliValue) {
  return cliValue
    || process.env.DEEPSEEK_API_KEY
    || process.env.DEEPSEEK_API_TOKEN
    || process.env.DS_API_KEY
    || '';
}

function isCodeChangeRequest(request) {
  return (request?.intent || '').trim().toLowerCase() === 'code_change';
}

function enforceAiNativeInput(args, request) {
  if (!isCodeChangeRequest(request)) return;

  if (!args.llmProvider) {
    throw new Error('AI-native mode requires --llm-provider for code_change requests.');
  }

  if (!args.allowPrebakedChanges && (Array.isArray(request?.changes) || Array.isArray(request?.llm_output))) {
    throw new Error('AI-native mode forbids prebaked changes/llm_output. Remove them and provide natural-language prompt only.');
  }
}

async function callDeepSeek(args, request) {
  const apiKey = resolveDeepSeekApiKey(args.llmApiKey);
  if (!apiKey) {
    throw new Error('DeepSeek API key is missing. Use --llm-api-key or DEEPSEEK_API_KEY env.');
  }

  return generateChangesWithDeepSeek({
    apiKey,
    model: args.llmModel,
    baseUrl: args.llmBaseUrl,
    request,
  });
}

async function applyLlmProvider(args, request) {
  if (!args.llmProvider) return null;
  if (args.llmProvider !== 'deepseek') {
    throw new Error(`Unsupported llm provider: ${args.llmProvider}`);
  }

  const result = await callDeepSeek(args, request);
  request.use_llm = true;
  request.nl_to_changes = true;
  request.llm_output = result.changes;

  return result;
}

function buildRetryGenerator(args) {
  if (!args.llmProvider) return null;
  if (args.llmProvider !== 'deepseek') return null;

  return async function regenerate(input) {
    const baseRequest = input?.request || {};
    const retryRequest = {
      ...baseRequest,
      use_llm: true,
      nl_to_changes: true,
      retry_feedback: String(input?.feedback || ''),
      memory_hits: Array.isArray(input?.memory_hits) ? input.memory_hits : baseRequest.memory_hits,
    };

    try {
      const result = await callDeepSeek(args, retryRequest);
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

async function main() {
  const args = parseArgs(process.argv);
  const inputPath = path.resolve(args.input);
  const outputPath = path.resolve(args.output);
  const workspaceRoot = path.resolve(args.workspaceRoot);
  loadLocalEnvFiles(workspaceRoot);

  const request = readJson(inputPath);
  enforceAiNativeInput(args, request);
  if (args.qaCommands.length > 0) {
    request.qa_commands = args.qaCommands;
  }

  const llmResult = await applyLlmProvider(args, request);
  const retryGenerator = buildRetryGenerator(args);

  const session = await runWorkflowWithAutoFix({
    workspaceRoot,
    autoApprove: args.autoApprove,
    request,
    useLlm: Boolean(llmResult),
    maxRetry: args.maxRetry,
    llmRegenerateChanges: retryGenerator,
  });

  if (llmResult?.usage?.total_tokens && session?.metrics) {
    session.metrics.token_cost = Number(session.metrics.token_cost || 0) + Number(llmResult.usage.total_tokens || 0);
  }

  if (llmResult) {
    session.events.push({
      type: 'LlmProviderUsed',
      at: new Date().toISOString(),
      provider: llmResult.provider,
      model: llmResult.model,
      generated_changes: llmResult.changes.length,
    });
  }

  const changesArtifactPath = writeChangesArtifact(session, request, workspaceRoot, llmResult);

  ensureDirForFile(outputPath);
  fs.writeFileSync(outputPath, `${JSON.stringify(session, null, 2)}\n`, 'utf8');

  if (args.appendSession) {
    appendSessionRecord(sessionToRecord(session), workspaceRoot);
  }

  console.log(JSON.stringify({
    request_id: session.request_id,
    status: session.status,
    blocker_code: session.blocker_code,
    error_code: session.error_code,
    llm_provider: llmResult?.provider ?? null,
    llm_model: llmResult?.model ?? null,
    changes_artifact: changesArtifactPath,
    output: outputPath,
  }, null, 2));

  if (session.status !== 'completed') {
    process.exitCode = 2;
  }
}

main().catch((error) => {
  console.error(error.message || String(error));
  process.exitCode = 1;
});
