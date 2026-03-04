/**
- [INPUT]: 依赖 Router 输出的意图与上下文、用户目标、补丁意图与可选 LLM 输出
- [OUTPUT]: 对外提供实现计划草案、LLM 计划/changes 生成、审批请求与审批决策事件
- [POS]: core 模块中的规划节点，负责把需求转为结构化执行计划
- [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
*/

import { makeId } from './constants.mjs';
import { generatePlanWithLlm, synthesizeChangesWithLlm } from './llm-adapter.mjs';

function pickTargetPath(request, context) {
  if (typeof request?.target_path === 'string' && request.target_path.trim()) {
    return request.target_path.trim();
  }

  const firstFile = context?.files?.[0]?.path;
  if (firstFile) return firstFile;

  return null;
}

function normalizePatchChange(rawChange, index, fallbackTargetPath) {
  const targetPath = typeof rawChange?.target_path === 'string' && rawChange.target_path.trim()
    ? rawChange.target_path.trim()
    : fallbackTargetPath;

  if (!targetPath) {
    return null;
  }

  const replace = typeof rawChange?.replace === 'string'
    ? rawChange.replace
    : '// TODO: implement change\n';

  const tool = typeof rawChange?.tool === 'string' && rawChange.tool.trim()
    ? rawChange.tool.trim()
    : 'text_patch';

  const input = {
    target_path: targetPath,
    allow_create: Boolean(rawChange?.allow_create),
  };

  if (tool === 'replace_ast_node') {
    input.node_id = typeof rawChange?.node_id === 'string' && rawChange.node_id.trim()
      ? rawChange.node_id.trim()
      : 'line:1';
    input.new_code = typeof rawChange?.new_code === 'string' && rawChange.new_code.trim()
      ? rawChange.new_code
      : replace;
  } else {
    input.find = typeof rawChange?.find === 'string' ? rawChange.find : '';
    input.replace = replace;
  }

  return {
    change_id: typeof rawChange?.change_id === 'string' && rawChange.change_id.trim()
      ? rawChange.change_id.trim()
      : makeId('chg'),
    plan_item_id: typeof rawChange?.plan_item_id === 'string' && rawChange.plan_item_id.trim()
      ? rawChange.plan_item_id.trim()
      : `PLAN-${String(index + 1).padStart(2, '0')}`,
    tool,
    input,
  };
}

function buildPlanChanges(request, context) {
  const fallbackTargetPath = pickTargetPath(request, context);
  const declaredChanges = Array.isArray(request?.changes) ? request.changes : [];

  if (declaredChanges.length > 0) {
    return declaredChanges
      .map((change, index) => normalizePatchChange(change, index, fallbackTargetPath))
      .filter(Boolean);
  }

  const singleChange = normalizePatchChange({
    target_path: request?.target_path,
    find: request?.find,
    replace: request?.replace,
    allow_create: request?.allow_create,
    tool: request?.tool ?? 'text_patch',
  }, 0, fallbackTargetPath);

  return singleChange ? [singleChange] : [];
}

function shouldUseLlmPath(input, request) {
  return Boolean(
    input?.useLlm
    || request?.use_llm
    || request?.nl_to_changes
    || request?.llm_output !== undefined
    || request?.nl_prompt,
  );
}

export function draftImplementationPlan(input) {
  const intent = input?.intent ?? 'query';
  const userGoal = String(input?.userGoal ?? '').trim();
  const planId = makeId('plan');
  const request = input?.request ?? {};
  const context = input?.context ?? { files: [] };

  const plan = {
    plan_id: planId,
    intent,
    user_goal: userGoal,
    created_at: new Date().toISOString(),
    changes: [],
  };

  if (intent !== 'code_change') {
    return plan;
  }

  if (shouldUseLlmPath(input, request)) {
    const llmResult = generatePlanWithLlm({
      intent,
      userGoal,
      context,
      request,
      provider: input?.llmProvider,
      defaultTool: input?.defaultTool ?? request?.default_tool ?? 'replace_ast_node',
    });

    if (!llmResult.ok) {
      return {
        ...llmResult.plan,
        llm_error_code: llmResult.error_code,
        llm_error_reason: llmResult.reason,
        needs_clarification: true,
      };
    }

    return {
      ...llmResult.plan,
      plan_id: llmResult.plan.plan_id || planId,
      llm_error_code: null,
      llm_error_reason: '',
      needs_clarification: false,
    };
  }

  plan.changes = buildPlanChanges(request, context);

  return plan;
}

export function requestUserReview(plan) {
  return {
    event: 'PlanReviewRequested',
    at: new Date().toISOString(),
    plan_id: plan.plan_id,
    summary: `Intent=${plan.intent}; changes=${plan.changes.length}`,
  };
}

export function markPlanDecision(input) {
  const decision = input?.decision === 'reject' ? 'PlanRejected' : 'PlanApproved';
  return {
    event: decision,
    at: new Date().toISOString(),
    plan_id: input?.planId,
    reviewer: input?.reviewer ?? 'unknown',
    reason: input?.reason ?? '',
  };
}

export { generatePlanWithLlm, synthesizeChangesWithLlm };
