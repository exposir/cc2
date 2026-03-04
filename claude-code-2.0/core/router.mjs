/**
- [INPUT]: 依赖用户请求文本、活跃文件列表与工作区路径
- [OUTPUT]: 对外提供意图分类与动态上下文构建能力
- [POS]: core 模块的入口前置节点，负责把请求路由到后续执行链路
- [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
*/

import fs from 'node:fs';
import path from 'node:path';
import { INTENTS } from './constants.mjs';

const KEYWORDS = {
  code_change: ['修改', '改', 'patch', 'refactor', 'bug', 'fix', '实现', '开发', '代码'],
  design: ['设计', '架构', '方案', 'tradeoff', 'protocol', 'contract'],
  query: ['什么', '解释', 'why', 'how', '分析', '总结'],
};

function scoreIntent(text, candidates) {
  const lower = String(text || '').toLowerCase();
  return candidates.reduce((score, key) => {
    return lower.includes(key) ? score + 1 : score;
  }, 0);
}

export function classifyIntent(input) {
  const text = input?.prompt ?? input?.text ?? '';
  const forcedIntent = input?.intent;

  if (forcedIntent && INTENTS.includes(forcedIntent)) {
    return { intent: forcedIntent, confidence: 1 };
  }

  const codeScore = scoreIntent(text, KEYWORDS.code_change);
  const designScore = scoreIntent(text, KEYWORDS.design);
  const queryScore = scoreIntent(text, KEYWORDS.query);

  const scores = [
    { intent: 'code_change', score: codeScore },
    { intent: 'design', score: designScore },
    { intent: 'query', score: queryScore },
  ].sort((a, b) => b.score - a.score);

  if (scores[0].score <= 0) {
    return { intent: 'chat', confidence: 0.4 };
  }

  const top = scores[0];
  const second = scores[1]?.score ?? 0;
  const confidence = Math.max(0.5, Math.min(0.95, 0.5 + (top.score - second) * 0.1));

  return { intent: top.intent, confidence };
}

function sliceSnippet(content, maxChars = 1200) {
  if (content.length <= maxChars) return content;
  return `${content.slice(0, maxChars)}\n...`;
}

function safeReadFile(workspaceRoot, relativePath) {
  const resolved = path.resolve(workspaceRoot, relativePath);
  const root = path.resolve(workspaceRoot);
  const normalizedRoot = root.endsWith(path.sep) ? root : `${root}${path.sep}`;

  if (!resolved.startsWith(normalizedRoot) && resolved !== root) {
    return null;
  }

  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
    return null;
  }

  const content = fs.readFileSync(resolved, 'utf8');
  return {
    path: relativePath,
    absPath: resolved,
    snippet: sliceSnippet(content),
    bytes: Buffer.byteLength(content, 'utf8'),
  };
}

export function buildDynamicContext(input) {
  const workspaceRoot = path.resolve(input?.workspaceRoot ?? process.cwd());
  const activeFiles = Array.isArray(input?.activeFiles) ? input.activeFiles : [];
  const selection = String(input?.selection ?? '').trim();

  const files = activeFiles
    .map((file) => safeReadFile(workspaceRoot, file))
    .filter(Boolean);

  return {
    workspaceRoot,
    selection,
    files,
    file_count: files.length,
  };
}
