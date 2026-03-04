/**
- [INPUT]: 依赖 Phase 2 会话结果与附加质量字段
- [OUTPUT]: 对外提供 artifacts/p2/sessions.ndjson 的统一落盘工具
- [POS]: scripts 模块的 Phase 2 公共工具，供测试与报告脚本复用
- [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
*/

import fs from 'node:fs';
import path from 'node:path';

export function ensureP2Dir(rootDir = process.cwd()) {
  const outDir = path.resolve(rootDir, 'artifacts/p2');
  fs.mkdirSync(outDir, { recursive: true });
  return outDir;
}

export function appendP2Record(record, rootDir = process.cwd()) {
  const outDir = ensureP2Dir(rootDir);
  const outFile = path.join(outDir, 'sessions.ndjson');
  fs.appendFileSync(outFile, `${JSON.stringify(record)}\n`, 'utf8');
  return outFile;
}

export function sessionToP2Record(session, extras = {}) {
  const success = session?.status === 'completed';
  const astCount = Array.isArray(session?.patch_trace)
    ? session.patch_trace.filter((item) => item?.tool === 'replace_ast_node' && item?.success).length
    : 0;

  return {
    scenario: extras.scenario || 'phase2_session',
    trace_id: session?.request_id ?? 'unknown',
    status: success ? 'success' : 'failed',
    blocker_code: session?.blocker_code ?? 'none',
    error_code: session?.error_code ?? null,
    ast_used: astCount > 0,
    ast_patch_count: astCount,
    rollback_id: session?.rollback_id ?? null,
    rollback_success: extras.rollback_success ?? null,
    rollback_idempotent: extras.rollback_idempotent ?? null,
    rollback_conflict: extras.rollback_conflict ?? null,
    nl_schema_pass: extras.nl_schema_pass ?? null,
    llm_path: Boolean(session?.metrics?.llm_path),
    fix_iterations: Number(session?.metrics?.fix_iterations || 0),
    memory_k: Number(session?.metrics?.memory_k || 0),
    memory_hit_count: Number(session?.metrics?.memory_hit_count || 0),
    memory_confidence: Number(session?.metrics?.memory_confidence || 0),
    latency_ms: Number(session?.metrics?.latency_ms || 0),
    token_cost: Number(session?.metrics?.token_cost || 0),
    timestamp: new Date().toISOString(),
  };
}
