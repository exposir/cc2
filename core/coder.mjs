/**
- [INPUT]: 依赖实现计划中的 text_patch/replace_ast_node 变更与工作区路径
- [OUTPUT]: 对外提供补丁执行结果、patch trace 与可回滚快照
- [POS]: core 模块中的执行节点，按审批后的计划执行代码改写
- [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
*/

import fs from 'node:fs';
import path from 'node:path';
import { ERROR_CODES, makeId } from './constants.mjs';
import { buildFileSnapshot } from './rollback-store.mjs';

function resolveWithinWorkspace(workspaceRoot, targetPath) {
  const root = path.resolve(workspaceRoot);
  const resolved = path.resolve(root, targetPath);
  const normalizedRoot = root.endsWith(path.sep) ? root : `${root}${path.sep}`;

  if (!resolved.startsWith(normalizedRoot) && resolved !== root) {
    return { ok: false, error_code: ERROR_CODES.PATH_OUTSIDE_WORKSPACE };
  }

  return { ok: true, absPath: resolved };
}

function readFileState(absPath) {
  if (!fs.existsSync(absPath)) {
    return {
      exists: false,
      content: '',
    };
  }

  return {
    exists: true,
    content: fs.readFileSync(absPath, 'utf8'),
  };
}

function replaceOnce(text, find, replace) {
  if (!find) {
    return { ok: true, value: `${text}${replace}`, replaced: 1 };
  }

  const occurrences = text.split(find).length - 1;
  if (occurrences === 0) {
    return { ok: false, error_code: ERROR_CODES.PATCH_FIND_NOT_FOUND };
  }

  if (occurrences > 1) {
    return { ok: false, error_code: ERROR_CODES.PATCH_AMBIGUOUS };
  }

  return {
    ok: true,
    value: text.replace(find, replace),
    replaced: 1,
  };
}

function writeFile(absPath, content) {
  fs.mkdirSync(path.dirname(absPath), { recursive: true });
  fs.writeFileSync(absPath, content, 'utf8');
}

function successResult(input) {
  return {
    ok: true,
    target_path: input.targetPath,
    abs_path: input.absPath,
    bytes_before: Buffer.byteLength(input.beforeContent, 'utf8'),
    bytes_after: Buffer.byteLength(input.afterContent, 'utf8'),
    replaced_count: input.replacedCount,
    before_exists: input.beforeExists,
    after_exists: true,
    before_content: input.beforeContent,
    after_content: input.afterContent,
  };
}

export function textPatch(input) {
  const workspaceRoot = input?.workspaceRoot ?? process.cwd();
  const targetPath = input?.target_path;
  const find = String(input?.find ?? '');
  const replace = String(input?.replace ?? '');
  const allowCreate = Boolean(input?.allow_create);

  if (!targetPath) {
    return { ok: false, error_code: ERROR_CODES.TARGET_FILE_NOT_FOUND };
  }

  const resolved = resolveWithinWorkspace(workspaceRoot, targetPath);
  if (!resolved.ok) return resolved;

  const absPath = resolved.absPath;
  const before = readFileState(absPath);

  if (!before.exists && !allowCreate) {
    return { ok: false, error_code: ERROR_CODES.TARGET_FILE_NOT_FOUND };
  }

  const replaced = replaceOnce(before.content, find, replace);
  if (!replaced.ok) return replaced;

  writeFile(absPath, replaced.value);

  return successResult({
    targetPath,
    absPath,
    beforeExists: before.exists,
    beforeContent: before.content,
    afterContent: replaced.value,
    replacedCount: replaced.replaced,
  });
}

function replaceByLine(text, nodeId, newCode) {
  const match = nodeId.match(/^line:(\d+)$/);
  if (!match) return null;

  const lineNo = Number(match[1]);
  if (!Number.isInteger(lineNo) || lineNo <= 0) {
    return { ok: false, error_code: ERROR_CODES.AST_UNSUPPORTED };
  }

  const lines = text.split('\n');
  if (lineNo > lines.length) {
    return { ok: false, error_code: ERROR_CODES.AST_UNSUPPORTED };
  }

  lines[lineNo - 1] = newCode;
  return { ok: true, value: lines.join('\n'), replaced: 1 };
}

function replaceByExportSymbol(text, nodeId, newCode) {
  const match = nodeId.match(/^export:([A-Za-z_$][A-Za-z0-9_$]*)$/);
  if (!match) return null;

  const symbol = match[1];
  const lines = text.split('\n');
  const pattern = new RegExp(`^\\s*export\\s+(?:const|let|var|function|class)\\s+${symbol}\\b`);

  let idx = -1;
  for (let i = 0; i < lines.length; i += 1) {
    if (pattern.test(lines[i])) {
      if (idx !== -1) {
        return { ok: false, error_code: ERROR_CODES.PATCH_AMBIGUOUS };
      }
      idx = i;
    }
  }

  if (idx === -1) {
    return { ok: false, error_code: ERROR_CODES.PATCH_FIND_NOT_FOUND };
  }

  lines[idx] = newCode;
  return { ok: true, value: lines.join('\n'), replaced: 1 };
}

function replaceByFindNode(text, nodeId, newCode) {
  const match = nodeId.match(/^find:(.*)$/);
  if (!match) return null;
  const find = match[1];
  return replaceOnce(text, find, newCode);
}

function replaceAstContent(text, nodeId, newCode) {
  if (nodeId === '__FULL_FILE__') {
    return { ok: true, value: newCode, replaced: 1 };
  }

  const attempts = [
    replaceByLine(text, nodeId, newCode),
    replaceByExportSymbol(text, nodeId, newCode),
    replaceByFindNode(text, nodeId, newCode),
  ].filter(Boolean);

  for (const item of attempts) {
    if (item.ok) return item;
    return item;
  }

  return { ok: false, error_code: ERROR_CODES.AST_UNSUPPORTED };
}

export function replaceAstNode(input) {
  const workspaceRoot = input?.workspaceRoot ?? process.cwd();
  const targetPath = input?.target_path;
  const nodeId = String(input?.node_id ?? '').trim();
  const newCode = String(input?.new_code ?? '');
  const allowCreate = Boolean(input?.allow_create);

  if (!targetPath) {
    return { ok: false, error_code: ERROR_CODES.TARGET_FILE_NOT_FOUND };
  }

  if (!nodeId || !newCode) {
    return { ok: false, error_code: ERROR_CODES.AST_UNSUPPORTED };
  }

  const resolved = resolveWithinWorkspace(workspaceRoot, targetPath);
  if (!resolved.ok) return resolved;

  const absPath = resolved.absPath;
  const before = readFileState(absPath);

  if (!before.exists && !allowCreate) {
    return { ok: false, error_code: ERROR_CODES.TARGET_FILE_NOT_FOUND };
  }

  const baseline = before.exists ? before.content : '';
  const replaced = replaceAstContent(baseline, nodeId, newCode);
  if (!replaced.ok) return replaced;

  writeFile(absPath, replaced.value);

  return successResult({
    targetPath,
    absPath,
    beforeExists: before.exists,
    beforeContent: before.content,
    afterContent: replaced.value,
    replacedCount: replaced.replaced,
  });
}

function applySingleChange(change, workspaceRoot) {
  if (change.tool === 'text_patch') {
    return textPatch({ workspaceRoot, ...change.input });
  }

  if (change.tool === 'replace_ast_node') {
    return replaceAstNode({ workspaceRoot, ...change.input });
  }

  return { ok: false, error_code: ERROR_CODES.TOOL_UNSUPPORTED };
}

export function applyImplementationPlan(input) {
  const plan = input?.plan;
  const workspaceRoot = input?.workspaceRoot ?? process.cwd();
  const traceId = input?.traceId ?? input?.trace_id ?? makeId('trace');
  const patchBatchId = input?.patchBatchId ?? input?.patch_batch_id ?? makeId('patch_batch');
  const rollbackStore = input?.rollbackStore;

  if (!plan || !Array.isArray(plan.changes)) {
    return { ok: false, error_code: ERROR_CODES.TOOL_UNSUPPORTED, patch_trace: [] };
  }

  const patchTrace = [];
  const snapshots = [];

  for (const change of plan.changes) {
    const result = applySingleChange(change, workspaceRoot);

    patchTrace.push({
      change_id: change.change_id,
      plan_item_id: change.plan_item_id,
      target_path: change.input?.target_path ?? null,
      tool: change.tool,
      success: result.ok,
      error_code: result.ok ? null : result.error_code,
    });

    if (!result.ok) {
      return {
        ok: false,
        error_code: result.error_code,
        patch_trace: patchTrace,
        patch_batch_id: patchBatchId,
      };
    }

    snapshots.push(buildFileSnapshot({
      target_path: result.target_path,
      abs_path: result.abs_path,
      before_exists: result.before_exists,
      before_content: result.before_content,
      after_exists: result.after_exists,
      after_content: result.after_content,
    }));
  }

  let rollbackId = null;
  if (rollbackStore && snapshots.length > 0) {
    const rollback = rollbackStore.createSnapshot({
      trace_id: traceId,
      patch_batch_id: patchBatchId,
      workspace_root: workspaceRoot,
      files: snapshots,
    });
    rollbackId = rollback.rollback_id;
  }

  return {
    ok: true,
    patch_trace: patchTrace,
    patch_batch_id: patchBatchId,
    rollback_id: rollbackId,
  };
}
