/**
- [INPUT]: 依赖自然语言请求、上下文文件与可选外部 LLM provider 输出
- [OUTPUT]: 对外提供 LLM 计划生成、changes 结构化提取与 Schema 校验
- [POS]: core 模块中的 LLM 适配层，负责把自然语言稳定映射为可执行变更
- [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
*/

import { ERROR_CODES, makeId } from './constants.mjs';

function normalizeString(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function firstContextPath(context) {
  const path = context?.files?.[0]?.path;
  return typeof path === 'string' && path.trim() ? path.trim() : null;
}

function coerceChanges(raw) {
  if (Array.isArray(raw)) return raw;
  if (typeof raw === 'string') {
    const text = raw.trim();
    if (!text) return [];
    const parsed = JSON.parse(text);
    if (!Array.isArray(parsed)) {
      throw new Error('changes payload must be an array');
    }
    return parsed;
  }
  return [];
}

function parseTaggedChanges(prompt) {
  const text = normalizeString(prompt);
  if (!text) return [];

  const blockMatch = text.match(/<changes>([\s\S]*?)<\/changes>/i);
  if (blockMatch) {
    try {
      return coerceChanges(blockMatch[1]);
    } catch {
      return [];
    }
  }

  const lines = text.split('\n').map((line) => line.trim());
  const changes = [];
  let current = null;

  for (const line of lines) {
    if (!line || line === '---') {
      if (current && current.target_path && current.replace) {
        changes.push(current);
      }
      current = null;
      continue;
    }

    if (!current) current = {};

    if (line.toUpperCase().startsWith('TOOL:')) {
      current.tool = line.slice(5).trim();
    } else if (line.toUpperCase().startsWith('FILE:')) {
      current.target_path = line.slice(5).trim();
    } else if (line.toUpperCase().startsWith('FIND:')) {
      current.find = line.slice(5).trim();
    } else if (line.toUpperCase().startsWith('REPLACE:')) {
      current.replace = line.slice(8).trim();
    }
  }

  if (current && current.target_path && current.replace) {
    changes.push(current);
  }

  return changes;
}

function normalizeChange(raw, index, fallbackTargetPath, defaultTool = 'replace_ast_node') {
  const targetPath = normalizeString(raw?.target_path) || fallbackTargetPath;
  if (!targetPath) return null;

  const toolRaw = normalizeString(raw?.tool);
  const tool = toolRaw || defaultTool;

  const input = {
    target_path: targetPath,
    allow_create: Boolean(raw?.allow_create),
  };

  if (tool === 'replace_ast_node') {
    input.node_id = normalizeString(raw?.node_id) || 'line:1';
    input.new_code = normalizeString(raw?.new_code) || normalizeString(raw?.replace);
    if (!input.new_code) return null;
  } else {
    input.find = normalizeString(raw?.find);
    input.replace = normalizeString(raw?.replace) || normalizeString(raw?.new_code);
    if (!input.replace) return null;
  }

  return {
    change_id: normalizeString(raw?.change_id) || makeId('chg'),
    plan_item_id: normalizeString(raw?.plan_item_id) || `PLAN-${String(index + 1).padStart(2, '0')}`,
    tool,
    input,
  };
}

export function validateChangesSchema(changes) {
  if (!Array.isArray(changes) || changes.length === 0) {
    return { ok: false, error_code: ERROR_CODES.NL_PARSE_UNSTABLE, reason: 'changes array is empty' };
  }

  for (const change of changes) {
    if (!change || typeof change !== 'object') {
      return { ok: false, error_code: ERROR_CODES.LLM_SCHEMA_MISMATCH, reason: 'invalid change object' };
    }

    if (!normalizeString(change.change_id) || !normalizeString(change.plan_item_id)) {
      return { ok: false, error_code: ERROR_CODES.LLM_SCHEMA_MISMATCH, reason: 'missing change ids' };
    }

    if (!normalizeString(change.tool)) {
      return { ok: false, error_code: ERROR_CODES.LLM_SCHEMA_MISMATCH, reason: 'missing tool' };
    }

    if (!change.input || !normalizeString(change.input.target_path)) {
      return { ok: false, error_code: ERROR_CODES.LLM_SCHEMA_MISMATCH, reason: 'missing target_path' };
    }

    if (change.tool === 'replace_ast_node') {
      if (!normalizeString(change.input.node_id) || !normalizeString(change.input.new_code)) {
        return { ok: false, error_code: ERROR_CODES.LLM_SCHEMA_MISMATCH, reason: 'invalid ast patch payload' };
      }
    }

    if (change.tool === 'text_patch') {
      if (!normalizeString(change.input.replace)) {
        return { ok: false, error_code: ERROR_CODES.LLM_SCHEMA_MISMATCH, reason: 'invalid text patch payload' };
      }
    }
  }

  return { ok: true, error_code: null, reason: '' };
}

function synthesizeRawFromProvider(input) {
  const provider = input?.provider;
  if (typeof provider === 'function') {
    return provider(input);
  }

  if (input?.request?.llm_output !== undefined) {
    return input.request.llm_output;
  }

  if (input?.request?.changes !== undefined) {
    return input.request.changes;
  }

  return parseTaggedChanges(input?.request?.prompt || input?.request?.nl_prompt || '');
}

export function synthesizeChangesWithLlm(input) {
  const request = input?.request ?? {};
  const context = input?.context ?? { files: [] };
  const fallbackTargetPath = normalizeString(request.target_path) || firstContextPath(context);
  const defaultTool = normalizeString(input?.defaultTool) || 'replace_ast_node';

  let raw;
  try {
    raw = synthesizeRawFromProvider({ ...input, request, context });
  } catch (error) {
    return {
      ok: false,
      changes: [],
      error_code: ERROR_CODES.NL_PARSE_UNSTABLE,
      reason: error.message,
    };
  }

  let rawChanges;
  try {
    rawChanges = coerceChanges(raw);
  } catch (error) {
    return {
      ok: false,
      changes: [],
      error_code: ERROR_CODES.NL_PARSE_UNSTABLE,
      reason: error.message,
    };
  }

  const changes = rawChanges
    .map((item, index) => normalizeChange(item, index, fallbackTargetPath, defaultTool))
    .filter(Boolean);

  const validation = validateChangesSchema(changes);
  if (!validation.ok) {
    return {
      ok: false,
      changes,
      error_code: validation.error_code,
      reason: validation.reason,
    };
  }

  return {
    ok: true,
    changes,
    error_code: null,
    reason: '',
  };
}

export function generatePlanWithLlm(input) {
  const intent = input?.intent ?? 'code_change';
  const userGoal = normalizeString(input?.userGoal ?? input?.request?.prompt ?? '');
  const planId = makeId('plan');

  const synthesis = synthesizeChangesWithLlm(input);
  if (!synthesis.ok) {
    return {
      ok: false,
      plan: {
        plan_id: planId,
        intent,
        user_goal: userGoal,
        created_at: new Date().toISOString(),
        changes: [],
        needs_clarification: true,
      },
      error_code: synthesis.error_code,
      reason: synthesis.reason,
    };
  }

  return {
    ok: true,
    error_code: null,
    reason: '',
    plan: {
      plan_id: planId,
      intent,
      user_goal: userGoal,
      created_at: new Date().toISOString(),
      changes: synthesis.changes,
      needs_clarification: false,
    },
  };
}
