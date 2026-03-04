/**
- [INPUT]: 依赖 MemoryStore 检索能力与 Orchestrator 记忆注入链路
- [OUTPUT]: 对外提供默认检索与低置信扩检测试并记录 P2 样本
- [POS]: tools 模块的 Phase 2 记忆检索测试入口，供 npm run test:memory 调用
- [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
*/

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runMvpWorkflow } from '../src/core/orchestrator.mjs';
import { createMemoryStore } from '../src/core/memory-store.mjs';
import { appendP2Record, sessionToP2Record } from './phase2-session-utils.mjs';

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function main() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase2-memory-'));

  const memoryStore = createMemoryStore({
    workspaceRoot: tmpDir,
    seedEntries: [
      {
        id: 'mem-quality-1',
        text: '代码修改必须先通过静态检查再进入测试阶段。',
        source: 'test_seed',
        tags: ['qa', 'quality'],
      },
      {
        id: 'mem-rollback-1',
        text: 'rollback_id 需要幂等，冲突时立即停止自动回滚。',
        source: 'test_seed',
        tags: ['rollback'],
      },
    ],
  });

  const normalSession = runMvpWorkflow({
    workspaceRoot: tmpDir,
    autoApprove: true,
    memoryStore,
    memoryTopK: 2,
    memoryLowConfidenceThreshold: 0.05,
    request: {
      request_id: 'phase2-memory-normal',
      intent: 'query',
      prompt: '如何保证 rollback_id 幂等并减少冲突？',
    },
  });

  assert(normalSession.status === 'completed', `Expected completed, got ${normalSession.status}`);
  assert(normalSession.metrics.memory_k === 2, `Expected memory_k=2, got ${normalSession.metrics.memory_k}`);
  assert(normalSession.metrics.memory_hit_count >= 1, 'Expected at least one memory hit');

  appendP2Record(sessionToP2Record(normalSession, {
    scenario: 'memory_query_normal_k2',
    nl_schema_pass: null,
  }));

  const lowConfidenceSession = runMvpWorkflow({
    workspaceRoot: tmpDir,
    autoApprove: true,
    memoryStore,
    memoryTopK: 2,
    memoryLowConfidenceK: 5,
    request: {
      request_id: 'phase2-memory-low-confidence',
      intent: 'query',
      prompt: 'zxqv unmatch token stream',
    },
  });

  assert(lowConfidenceSession.status === 'completed', `Expected completed, got ${lowConfidenceSession.status}`);
  assert(lowConfidenceSession.metrics.memory_k === 5, `Expected memory_k=5, got ${lowConfidenceSession.metrics.memory_k}`);
  assert(
    lowConfidenceSession.events.some((item) => item.type === 'MemoryQueried' && item.escalated === true),
    'Expected MemoryQueried event with escalated=true',
  );

  appendP2Record(sessionToP2Record(lowConfidenceSession, {
    scenario: 'memory_query_low_confidence_escalated',
    nl_schema_pass: null,
  }));

  console.log('Phase 2 memory test passed.');
}

main();
