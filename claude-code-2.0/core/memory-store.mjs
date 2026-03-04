/**
- [INPUT]: 依赖工作区记忆文件与自然语言查询文本
- [OUTPUT]: 对外提供本地向量检索、低置信扩检与命中结果归一化
- [POS]: core 模块的记忆检索节点，负责 Phase 2 的 memory 精度增强链路
- [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
*/

import fs from 'node:fs';
import path from 'node:path';

const DEFAULT_MEMORY_FILE = 'artifacts/memory/rules.ndjson';
const WORD_RE = /[\p{L}\p{N}_-]+/gu;

function tokenize(text) {
  const normalized = String(text || '').toLowerCase();
  const tokens = normalized.match(WORD_RE) || [];
  return tokens.filter(Boolean);
}

function buildVector(text) {
  const vec = new Map();
  for (const token of tokenize(text)) {
    vec.set(token, (vec.get(token) || 0) + 1);
  }
  return vec;
}

function dotProduct(a, b) {
  let sum = 0;
  for (const [token, av] of a.entries()) {
    const bv = b.get(token);
    if (!bv) continue;
    sum += av * bv;
  }
  return sum;
}

function magnitude(a) {
  let sum = 0;
  for (const value of a.values()) {
    sum += value * value;
  }
  return Math.sqrt(sum);
}

function cosineSimilarity(a, b) {
  const ma = magnitude(a);
  const mb = magnitude(b);
  if (!ma || !mb) return 0;
  return dotProduct(a, b) / (ma * mb);
}

function safeReadNdjson(filePath) {
  if (!fs.existsSync(filePath)) return [];
  const raw = fs.readFileSync(filePath, 'utf8');
  const lines = raw.split('\n').map((line) => line.trim()).filter(Boolean);
  const records = [];

  for (const line of lines) {
    try {
      const parsed = JSON.parse(line);
      if (parsed && typeof parsed === 'object') {
        records.push(parsed);
      }
    } catch {
      // skip malformed lines
    }
  }

  return records;
}

function normalizeEntry(entry, index) {
  const text = String(entry?.text || entry?.content || '').trim();
  if (!text) return null;

  return {
    id: String(entry?.id || entry?.memory_id || `mem_${index + 1}`),
    text,
    source: String(entry?.source || 'local_memory'),
    tags: Array.isArray(entry?.tags) ? entry.tags.map((tag) => String(tag)) : [],
    vector: buildVector(text),
  };
}

function createDefaultSeeds() {
  const defaults = [
    {
      id: 'rule-approval-gate',
      text: '未审批通过时，不允许执行任何代码写入操作。',
      source: 'default_policy',
      tags: ['gate', 'approval'],
    },
    {
      id: 'rule-rollback-idempotent',
      text: '同一个 rollback_id 重放必须幂等，检测冲突后停止自动回滚。',
      source: 'default_policy',
      tags: ['rollback', 'idempotent'],
    },
    {
      id: 'rule-qa-priority',
      text: '优先通过静态检查与测试门禁，再交付用户。',
      source: 'default_policy',
      tags: ['qa', 'quality'],
    },
  ];

  return defaults.map((item, idx) => normalizeEntry(item, idx)).filter(Boolean);
}

export class MemoryStore {
  constructor(input = {}) {
    this.workspaceRoot = path.resolve(input.workspaceRoot || process.cwd());
    this.memoryFile = path.resolve(
      this.workspaceRoot,
      input.memoryFile || DEFAULT_MEMORY_FILE,
    );

    const fromFile = safeReadNdjson(this.memoryFile)
      .map((entry, idx) => normalizeEntry(entry, idx))
      .filter(Boolean);
    const fromInput = Array.isArray(input.seedEntries)
      ? input.seedEntries.map((entry, idx) => normalizeEntry(entry, idx)).filter(Boolean)
      : [];

    this.entries = [...fromFile, ...fromInput];
    if (this.entries.length === 0) {
      this.entries = createDefaultSeeds();
    }
  }

  query(input = {}) {
    const text = String(input.query || '').trim();
    if (!text) {
      return {
        ok: true,
        hits: [],
        k_requested: Number(input.k || 2),
        k_used: Number(input.k || 2),
        escalated: false,
        confidence: 0,
      };
    }

    const requestedK = Number(input.k || 2);
    const lowConfidenceK = Number(input.lowConfidenceK || 5);
    const threshold = Number(input.lowConfidenceThreshold ?? 0.35);

    const queryVec = buildVector(text);
    const scored = this.entries
      .map((entry) => ({
        id: entry.id,
        text: entry.text,
        source: entry.source,
        tags: entry.tags,
        score: Number(cosineSimilarity(queryVec, entry.vector).toFixed(6)),
      }))
      .filter((item) => item.score > 0)
      .sort((a, b) => b.score - a.score);

    const topScore = scored[0]?.score || 0;
    const escalated = topScore < threshold;
    const usedK = escalated ? lowConfidenceK : requestedK;

    return {
      ok: true,
      hits: scored.slice(0, usedK),
      k_requested: requestedK,
      k_used: usedK,
      escalated,
      confidence: topScore,
    };
  }
}

export function createMemoryStore(input = {}) {
  return new MemoryStore(input);
}
