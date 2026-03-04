/**
- [INPUT]: 依赖 Phase 3 会话执行结果与附加质量字段
- [OUTPUT]: 对外提供 artifacts/p3/sessions.ndjson 的统一落盘工具
- [POS]: scripts 模块的 Phase 3 公共工具，供测试与报告脚本复用
- [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
*/

import fs from 'node:fs';
import path from 'node:path';

export function ensureP3Dir(rootDir = process.cwd()) {
  const outDir = path.resolve(rootDir, 'artifacts/p3');
  fs.mkdirSync(outDir, { recursive: true });
  return outDir;
}

export function appendP3Record(record, rootDir = process.cwd()) {
  const outDir = ensureP3Dir(rootDir);
  const outFile = path.join(outDir, 'sessions.ndjson');
  fs.appendFileSync(outFile, `${JSON.stringify(record)}\n`, 'utf8');
  return outFile;
}

export function sessionToP3Record(session, extras = {}) {
  return {
    scenario: extras.scenario || 'phase3_session',
    session_id: extras.session_id || session?.session_id || null,
    trace_id: session?.request_id || extras.trace_id || 'unknown',
    status: session?.status || extras.status || 'unknown',
    first_pass: Boolean(session?.metrics?.first_pass),
    regression: Boolean(session?.metrics?.regression),
    user_accepted: Boolean(session?.metrics?.user_accepted),
    human_handoff: Boolean(session?.metrics?.human_handoff),
    latency_ms: Number(session?.metrics?.latency_ms || 0),
    token_cost: Number(session?.metrics?.token_cost || 0),
    dialogue_recovery_success: extras.dialogue_recovery_success ?? null,
    replay_ok: extras.replay_ok ?? null,
    conflict_downgraded: extras.conflict_downgraded ?? null,
    safety_ok: extras.safety_ok ?? null,
    timestamp: new Date().toISOString(),
  };
}
