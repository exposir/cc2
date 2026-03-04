/**
- [INPUT]: 依赖补丁执行前后快照、rollback_id 与工作区路径
- [OUTPUT]: 对外提供回滚事务存储、冲突检测与幂等回滚结果
- [POS]: core 模块的回滚内核，负责 Phase 2 的事务回退与一致性保障
- [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
*/

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { ERROR_CODES, makeId } from './constants.mjs';

function hashContent(text) {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

function fileState(absPath) {
  if (!fs.existsSync(absPath)) {
    return {
      exists: false,
      content: '',
      hash: 'missing',
    };
  }

  const content = fs.readFileSync(absPath, 'utf8');
  return {
    exists: true,
    content,
    hash: hashContent(content),
  };
}

function ensureParentDir(absPath) {
  fs.mkdirSync(path.dirname(absPath), { recursive: true });
}

export class RollbackStore {
  constructor() {
    this.snapshots = new Map();
    this.rollbackResults = new Map();
  }

  createSnapshot(input) {
    const rollbackId = input?.rollback_id || makeId('rollback');
    const snapshot = {
      rollback_id: rollbackId,
      trace_id: input?.trace_id ?? null,
      patch_batch_id: input?.patch_batch_id ?? null,
      workspace_root: path.resolve(input?.workspace_root ?? process.cwd()),
      files: Array.isArray(input?.files) ? input.files : [],
      created_at: new Date().toISOString(),
    };

    this.snapshots.set(rollbackId, snapshot);

    return {
      ok: true,
      rollback_id: rollbackId,
      snapshot,
    };
  }

  rollback(input) {
    const rollbackId = input?.rollback_id;
    if (!rollbackId) {
      return {
        ok: false,
        error_code: ERROR_CODES.ROLLBACK_NOT_FOUND,
        idempotent: false,
      };
    }

    if (this.rollbackResults.has(rollbackId)) {
      return {
        ...this.rollbackResults.get(rollbackId),
        idempotent: true,
      };
    }

    const snapshot = this.snapshots.get(rollbackId);
    if (!snapshot) {
      return {
        ok: false,
        error_code: ERROR_CODES.ROLLBACK_NOT_FOUND,
        idempotent: false,
      };
    }

    for (const file of snapshot.files) {
      const current = fileState(file.abs_path);
      const expectedAfterHash = file.after_exists ? hashContent(file.after_content) : 'missing';
      const currentHash = current.exists ? current.hash : 'missing';

      if (currentHash !== expectedAfterHash) {
        const result = {
          ok: false,
          error_code: ERROR_CODES.ROLLBACK_CONFLICT,
          rollback_id: rollbackId,
          conflict_file: file.target_path,
          idempotent: false,
        };
        this.rollbackResults.set(rollbackId, result);
        return result;
      }
    }

    for (const file of [...snapshot.files].reverse()) {
      if (!file.before_exists) {
        if (fs.existsSync(file.abs_path)) {
          fs.unlinkSync(file.abs_path);
        }
        continue;
      }

      ensureParentDir(file.abs_path);
      fs.writeFileSync(file.abs_path, file.before_content, 'utf8');
    }

    const result = {
      ok: true,
      error_code: null,
      rollback_id: rollbackId,
      restored_files: snapshot.files.map((item) => item.target_path),
      idempotent: false,
    };
    this.rollbackResults.set(rollbackId, result);
    return result;
  }
}

export function createRollbackStore() {
  return new RollbackStore();
}

export function buildFileSnapshot(input) {
  const absPath = path.resolve(input?.abs_path ?? '');
  const beforeContent = String(input?.before_content ?? '');
  const afterContent = String(input?.after_content ?? '');
  const beforeExists = Boolean(input?.before_exists);
  const afterExists = Boolean(input?.after_exists);

  return {
    target_path: input?.target_path ?? absPath,
    abs_path: absPath,
    before_exists: beforeExists,
    before_content: beforeContent,
    after_exists: afterExists,
    after_content: afterContent,
  };
}
