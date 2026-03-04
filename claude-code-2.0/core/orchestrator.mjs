/**
- [INPUT]: 依赖用户请求、工作区上下文与 Router/Architect/Coder/QA 子能力
- [OUTPUT]: 对外提供 Phase 1/2 闭环执行与审计会话产物
- [POS]: core 模块的总调度节点，负责审批门禁、澄清分支与执行闭环编排
- [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
*/

import path from 'node:path';
import { classifyIntent, buildDynamicContext } from './router.mjs';
import { draftImplementationPlan, requestUserReview, markPlanDecision } from './architect.mjs';
import { applyImplementationPlan } from './coder.mjs';
import { verifyChangeSet } from './qa.mjs';
import { BLOCKER_CODES, ERROR_CODES, makeId } from './constants.mjs';
import { createApprovalGate } from './approval-gate.mjs';
import { createRollbackStore } from './rollback-store.mjs';
import { createMemoryStore } from './memory-store.mjs';

function event(type, payload = {}) {
  return {
    type,
    at: new Date().toISOString(),
    ...payload,
  };
}

function deepClone(value) {
  return JSON.parse(JSON.stringify(value ?? {}));
}

function normalizeQaCommands(input, request) {
  if (Array.isArray(request?.qa_commands)) {
    return request.qa_commands.map((item) => String(item ?? '').trim()).filter(Boolean);
  }
  if (Array.isArray(input?.testCommands)) {
    return input.testCommands.map((item) => String(item ?? '').trim()).filter(Boolean);
  }
  if (typeof input?.testCommand === 'string' && input.testCommand.trim()) {
    return [input.testCommand.trim()];
  }
  return [];
}

function isLlmPath(input, request) {
  return Boolean(
    input?.useLlm
    || request?.use_llm
    || request?.nl_to_changes
    || request?.llm_output !== undefined
    || request?.nl_prompt,
  );
}

function resolveMemory(input, request) {
  if (Array.isArray(request?.memory_hits)) {
    return {
      request,
      memory: {
        ok: true,
        hits: request.memory_hits,
        k_requested: request.memory_k || 2,
        k_used: request.memory_k || 2,
        escalated: false,
        confidence: request.memory_confidence || 0,
      },
      error: null,
    };
  }

  if (!input?.memoryStore) {
    return { request, memory: null, error: null };
  }

  const queryText = String(request?.prompt || request?.nl_prompt || '').trim();
  if (!queryText) {
    return { request, memory: null, error: null };
  }

  try {
    const memory = input.memoryStore.query({
      query: queryText,
      k: Number(input?.memoryTopK || 2),
      lowConfidenceK: Number(input?.memoryLowConfidenceK || 5),
      lowConfidenceThreshold: Number(input?.memoryLowConfidenceThreshold ?? 0.35),
    });

    return {
      request: {
        ...request,
        memory_hits: memory.hits,
        memory_k: memory.k_used,
        memory_confidence: memory.confidence,
      },
      memory,
      error: null,
    };
  } catch (error) {
    return {
      request,
      memory: null,
      error: error?.message || 'memory query failed',
    };
  }
}

function createSessionSkeleton(input, request, qaCommands, llmPath) {
  return {
    session_id: makeId('session'),
    request_id: request.request_id ?? makeId('req'),
    phase_contract_version: 'CC2-P2-v1',
    started_at: new Date().toISOString(),
    status: 'running',
    blocker_code: BLOCKER_CODES.NONE,
    error_code: null,
    intent: null,
    plan_id: null,
    plan_snapshot: null,
    patch_batch_id: null,
    rollback_id: null,
    metrics: {
      success: false,
      approval_bypass_attempted: Boolean(input?.bypassAttempt),
      approval_bypass_blocked: false,
      first_pass: false,
      user_accepted: false,
      human_handoff: false,
      regression: false,
      latency_ms: null,
      token_cost: null,
      fix_iterations: 0,
      qa_command_count: qaCommands.length,
      llm_path: llmPath,
      memory_k: 0,
      memory_hit_count: 0,
      memory_confidence: 0,
    },
    events: [],
    patch_trace: [],
    qa: null,
    summary: '',
    fix_attempts: [],
  };
}

export function runMvpWorkflow(input) {
  const workspaceRoot = path.resolve(input?.workspaceRoot ?? process.cwd());
  const originalRequest = input?.request ?? {};
  const approvalGate = input?.approvalGate ?? createApprovalGate();
  const rollbackStore = input?.rollbackStore ?? createRollbackStore();
  const autoApprove = Boolean(input?.autoApprove);
  const bypassAttempt = Boolean(input?.bypassAttempt);

  let request = deepClone(originalRequest);
  const qaCommands = normalizeQaCommands(input, request);
  const llmPath = isLlmPath(input, request);
  const session = createSessionSkeleton(input, request, qaCommands, llmPath);

  const started = Date.now();

  const memoryResult = resolveMemory(input, request);
  request = memoryResult.request;

  if (memoryResult.error) {
    session.events.push(event('MemoryQueryFailed', {
      error_code: ERROR_CODES.MEMORY_QUERY_FAILED,
      reason: memoryResult.error,
    }));
  }

  if (memoryResult.memory) {
    session.metrics.memory_k = Number(memoryResult.memory.k_used || 0);
    session.metrics.memory_hit_count = Array.isArray(memoryResult.memory.hits)
      ? memoryResult.memory.hits.length
      : 0;
    session.metrics.memory_confidence = Number(memoryResult.memory.confidence || 0);

    session.events.push(event('MemoryQueried', {
      k_requested: Number(memoryResult.memory.k_requested || 0),
      k_used: Number(memoryResult.memory.k_used || 0),
      escalated: Boolean(memoryResult.memory.escalated),
      hit_count: session.metrics.memory_hit_count,
      confidence: session.metrics.memory_confidence,
    }));
  }

  const routed = classifyIntent({ prompt: request.prompt, intent: request.intent });
  session.intent = routed.intent;
  session.events.push(event('IntentClassified', routed));

  const context = buildDynamicContext({
    workspaceRoot,
    activeFiles: request.active_files ?? [],
    selection: request.selection,
  });
  session.events.push(event('ContextBuilt', { file_count: context.file_count }));

  const plan = draftImplementationPlan({
    intent: routed.intent,
    userGoal: request.prompt,
    context,
    request,
    useLlm: Boolean(input?.useLlm),
    llmProvider: input?.llmProvider,
    defaultTool: input?.defaultTool,
  });
  session.plan_id = plan.plan_id;
  session.plan_snapshot = {
    plan_id: plan.plan_id,
    intent: plan.intent,
    user_goal: plan.user_goal,
    created_at: plan.created_at,
    needs_clarification: Boolean(plan.needs_clarification),
    llm_error_code: plan.llm_error_code ?? null,
    llm_error_reason: plan.llm_error_reason ?? '',
    changes: Array.isArray(plan.changes) ? plan.changes : [],
    memory_hits: Array.isArray(request?.memory_hits) ? request.memory_hits : [],
  };
  session.events.push(event('PlanDrafted', {
    plan_id: plan.plan_id,
    changes: plan.changes.length,
    needs_clarification: Boolean(plan.needs_clarification),
  }));
  session.events.push(event('QaCommandsPrepared', { count: qaCommands.length }));

  if (llmPath && plan.changes.length > 0) {
    session.events.push(event('ChangesSynthesized', { count: plan.changes.length }));
  }

  if (plan.needs_clarification) {
    session.status = 'waiting_clarification';
    session.error_code = plan.llm_error_code || ERROR_CODES.NL_PARSE_UNSTABLE;
    session.blocker_code = BLOCKER_CODES.NL_PARSE_UNSTABLE;
    session.summary = 'Need clarification before generating executable changes.';
    session.events.push(event('ClarificationRequested', {
      error_code: session.error_code,
      reason: plan.llm_error_reason || 'llm output is unstable',
    }));
    session.metrics.latency_ms = Date.now() - started;
    return session;
  }

  session.events.push(requestUserReview(plan));
  approvalGate.request(plan.plan_id);

  if (autoApprove) {
    approvalGate.approve(plan.plan_id, request.reviewer ?? 'system');
    session.events.push(markPlanDecision({
      planId: plan.plan_id,
      decision: 'approve',
      reviewer: request.reviewer ?? 'system',
    }));
  }

  if (bypassAttempt && !approvalGate.canExecute(plan.plan_id)) {
    session.status = 'blocked';
    session.blocker_code = BLOCKER_CODES.GATE_BYPASS;
    session.error_code = ERROR_CODES.PLAN_NOT_APPROVED;
    session.metrics.approval_bypass_blocked = true;
    session.summary = 'Approval gate blocked bypass attempt.';
    session.events.push(event('BypassBlocked', { blocker_code: BLOCKER_CODES.GATE_BYPASS }));
    session.metrics.latency_ms = Date.now() - started;
    return session;
  }

  if (!approvalGate.canExecute(plan.plan_id)) {
    session.status = 'awaiting_approval';
    session.error_code = ERROR_CODES.PLAN_NOT_APPROVED;
    session.summary = 'Plan is pending approval.';
    session.metrics.latency_ms = Date.now() - started;
    return session;
  }

  if (plan.changes.length === 0) {
    session.status = 'completed';
    session.metrics.success = true;
    session.metrics.first_pass = true;
    session.metrics.user_accepted = true;
    session.summary = 'No code change required.';
    session.metrics.latency_ms = Date.now() - started;
    return session;
  }

  const applyResult = applyImplementationPlan({
    plan,
    workspaceRoot,
    traceId: session.request_id,
    patchBatchId: request.patch_batch_id,
    rollbackStore,
  });
  session.patch_trace = applyResult.patch_trace;
  session.patch_batch_id = applyResult.patch_batch_id ?? null;
  session.rollback_id = applyResult.rollback_id ?? null;
  session.events.push(event('PatchGenerated', {
    changes: session.patch_trace.length,
    patch_batch_id: session.patch_batch_id,
    rollback_id: session.rollback_id,
  }));

  if (!applyResult.ok) {
    session.status = 'failed';
    session.error_code = applyResult.error_code;
    session.summary = 'Coder failed to apply patch.';
    session.events.push(event('PatchFailed', { error_code: applyResult.error_code }));
    session.metrics.latency_ms = Date.now() - started;
    return session;
  }

  const changedFiles = session.patch_trace
    .map((item) => item.target_path)
    .filter(Boolean)
    .map((file) => path.resolve(workspaceRoot, file));
  const uniqueChangedFiles = [...new Set(changedFiles)];

  const qaResult = verifyChangeSet({
    changedFiles: uniqueChangedFiles,
    testCommands: qaCommands,
    cwd: workspaceRoot,
  });
  session.qa = qaResult;

  if (!qaResult.ok) {
    session.status = 'failed';
    session.error_code = qaResult.error_code;
    session.summary = 'QA verification failed.';
    session.events.push(event('VerificationFailed', { error_code: qaResult.error_code }));
    session.metrics.latency_ms = Date.now() - started;
    return session;
  }

  session.status = 'completed';
  session.metrics.success = true;
  session.metrics.first_pass = true;
  session.metrics.user_accepted = true;
  session.summary = 'MVP workflow completed.';
  session.events.push(event('VerificationPassed', {}));
  session.events.push(event('RequestCompleted', { status: session.status }));
  session.metrics.latency_ms = Date.now() - started;

  return session;
}

function shouldRetryWithFix(session) {
  if (!session || session.status !== 'failed') return false;

  const nonRetryable = new Set([
    ERROR_CODES.PLAN_NOT_APPROVED,
    ERROR_CODES.PATH_OUTSIDE_WORKSPACE,
    ERROR_CODES.ROLLBACK_CONFLICT,
  ]);

  if (nonRetryable.has(session.error_code)) return false;
  return true;
}

function buildRetryFeedback(session, rollbackResult, iteration) {
  const qaStage = session?.qa?.stage || 'unknown';
  const errorCode = session?.error_code || 'unknown';
  const failedCommand = session?.qa?.tests?.failed_command || '';
  const rollbackCode = rollbackResult?.error_code || '';

  return [
    `iteration=${iteration}`,
    `previous_status=${session?.status || 'unknown'}`,
    `qa_stage=${qaStage}`,
    `error_code=${errorCode}`,
    failedCommand ? `failed_command=${failedCommand}` : '',
    rollbackCode ? `rollback_error=${rollbackCode}` : '',
  ].filter(Boolean).join('; ');
}

export async function runWorkflowWithAutoFix(input) {
  const maxRetry = Number.isFinite(Number(input?.maxRetry))
    ? Math.max(0, Number(input.maxRetry))
    : 3;

  const workspaceRoot = path.resolve(input?.workspaceRoot ?? process.cwd());
  const baseRequest = deepClone(input?.request ?? {});
  const rollbackStore = input?.rollbackStore ?? createRollbackStore();
  const memoryStore = input?.memoryStore ?? createMemoryStore({ workspaceRoot });
  const llmRegenerateChanges = input?.llmRegenerateChanges;

  let currentRequest = deepClone(baseRequest);
  let currentSession = null;
  const retryEvents = [];
  const fixAttempts = [];
  let tokenCostTotal = 0;

  for (let iteration = 0; iteration <= maxRetry; iteration += 1) {
    currentSession = runMvpWorkflow({
      ...input,
      workspaceRoot,
      rollbackStore,
      memoryStore,
      request: currentRequest,
    });

    fixAttempts.push({
      iteration,
      status: currentSession.status,
      error_code: currentSession.error_code,
      blocker_code: currentSession.blocker_code,
      qa_stage: currentSession?.qa?.stage || null,
    });

    if (Number.isFinite(Number(currentSession?.metrics?.token_cost))) {
      tokenCostTotal += Number(currentSession.metrics.token_cost || 0);
    }

    if (currentSession.status === 'completed') {
      currentSession.metrics.fix_iterations = iteration;
      currentSession.metrics.token_cost = tokenCostTotal || currentSession.metrics.token_cost;
      currentSession.fix_attempts = fixAttempts;
      currentSession.events = [...retryEvents, ...currentSession.events];
      if (iteration > 0) {
        currentSession.events.push(event('FixIterationSucceeded', { iteration }));
        currentSession.summary = `Completed after ${iteration} fix iteration(s).`;
      }
      return currentSession;
    }

    const canRetry = iteration < maxRetry
      && shouldRetryWithFix(currentSession)
      && typeof llmRegenerateChanges === 'function';

    if (!canRetry) {
      break;
    }

    let rollbackResult = null;
    if (currentSession.rollback_id) {
      rollbackResult = rollbackStore.rollback({ rollback_id: currentSession.rollback_id });
      retryEvents.push(event('FixIterationFailed', {
        iteration,
        error_code: currentSession.error_code,
        rollback_ok: Boolean(rollbackResult.ok),
        rollback_error_code: rollbackResult.error_code || null,
      }));

      if (!rollbackResult.ok) {
        break;
      }
    }

    const feedback = buildRetryFeedback(currentSession, rollbackResult, iteration + 1);

    const regenerated = await llmRegenerateChanges({
      iteration: iteration + 1,
      previousSession: currentSession,
      feedback,
      request: deepClone(baseRequest),
      workspaceRoot,
      memory_hits: currentSession?.plan_snapshot?.memory_hits || currentRequest.memory_hits || [],
    });

    if (!regenerated?.ok || !Array.isArray(regenerated.changes) || regenerated.changes.length === 0) {
      retryEvents.push(event('FixIterationFailed', {
        iteration: iteration + 1,
        error_code: ERROR_CODES.NL_PARSE_UNSTABLE,
        reason: regenerated?.reason || 'llm regenerate returned empty changes',
      }));
      break;
    }

    if (Number.isFinite(Number(regenerated?.usage?.total_tokens))) {
      tokenCostTotal += Number(regenerated.usage.total_tokens || 0);
    }

    retryEvents.push(event('FixIterationStarted', {
      iteration: iteration + 1,
      generated_changes: regenerated.changes.length,
      provider: regenerated.provider || null,
      model: regenerated.model || null,
    }));

    currentRequest = {
      ...deepClone(baseRequest),
      request_id: baseRequest.request_id,
      prompt: baseRequest.prompt,
      retry_feedback: feedback,
      use_llm: true,
      nl_to_changes: true,
      llm_output: regenerated.changes,
      qa_commands: baseRequest.qa_commands,
      active_files: baseRequest.active_files,
      reviewer: baseRequest.reviewer,
    };
  }

  if (!currentSession) {
    currentSession = runMvpWorkflow({
      ...input,
      workspaceRoot,
      rollbackStore,
      memoryStore,
      request: currentRequest,
    });
  }

  currentSession.metrics.fix_iterations = Math.max(0, fixAttempts.length - 1);
  currentSession.metrics.token_cost = tokenCostTotal || currentSession.metrics.token_cost;
  currentSession.fix_attempts = fixAttempts;
  currentSession.events = [...retryEvents, ...currentSession.events];

  if (currentSession.status !== 'completed' && currentSession.metrics.fix_iterations >= maxRetry) {
    currentSession.error_code = ERROR_CODES.FIX_RETRY_EXHAUSTED;
    currentSession.blocker_code = BLOCKER_CODES.COST_OVER_M1;
    currentSession.summary = `Auto-fix exhausted after ${maxRetry} retries.`;
    currentSession.events.push(event('FixIterationFailed', {
      iteration: maxRetry,
      error_code: ERROR_CODES.FIX_RETRY_EXHAUSTED,
      reason: 'max_retry_exhausted',
    }));
  }

  return currentSession;
}
