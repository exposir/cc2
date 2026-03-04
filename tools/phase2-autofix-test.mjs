/**
- [INPUT]: 依赖 Orchestrator 自动修复闭环与 LLM 重试回调
- [OUTPUT]: 对外提供 QA 失败后自动修复重试路径测试并记录 P2 样本
- [POS]: tools 模块的 Phase 2 自动修复测试入口，供 npm run test:autofix 调用
- [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
*/

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runWorkflowWithAutoFix } from '../src/core/orchestrator.mjs';
import { appendP2Record, sessionToP2Record } from './phase2-session-utils.mjs';

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

async function main() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase2-autofix-'));
  const targetFile = path.join(tmpDir, 'autofix.mjs');
  fs.writeFileSync(targetFile, 'export const value = 1;\n', 'utf8');

  const badChanges = [
    {
      tool: 'replace_ast_node',
      target_path: 'autofix.mjs',
      node_id: '__FULL_FILE__',
      new_code: 'export const value = ;',
    },
  ];

  const goodChanges = [
    {
      tool: 'replace_ast_node',
      target_path: 'autofix.mjs',
      node_id: '__FULL_FILE__',
      new_code: 'export const value = 2;\n',
    },
  ];

  let regenCalled = 0;
  const session = await runWorkflowWithAutoFix({
    workspaceRoot: tmpDir,
    autoApprove: true,
    maxRetry: 2,
    useLlm: true,
    request: {
      request_id: 'phase2-autofix-test',
      intent: 'code_change',
      prompt: '把 value 改为 2，并通过语法检查',
      reviewer: 'phase2-autofix-test',
      active_files: ['autofix.mjs'],
      llm_output: badChanges,
      qa_commands: [`${process.execPath} --check autofix.mjs`],
    },
    llmRegenerateChanges: async () => {
      regenCalled += 1;
      return {
        ok: true,
        reason: '',
        provider: 'test-provider',
        model: 'test-model',
        usage: { total_tokens: 11 },
        changes: goodChanges,
      };
    },
  });

  const content = fs.readFileSync(targetFile, 'utf8');

  assert(session.status === 'completed', `Unexpected session status: ${session.status}`);
  assert(session.metrics.fix_iterations === 1, `Expected fix_iterations=1, got ${session.metrics.fix_iterations}`);
  assert(regenCalled === 1, `Expected single regenerate call, got ${regenCalled}`);
  assert(content.includes('export const value = 2;'), 'Autofix did not produce expected file content');
  assert(
    session.events.some((item) => item.type === 'FixIterationStarted'),
    'Missing FixIterationStarted event',
  );
  assert(
    session.events.some((item) => item.type === 'FixIterationSucceeded'),
    'Missing FixIterationSucceeded event',
  );

  appendP2Record(sessionToP2Record(session, {
    scenario: 'autofix_closed_loop_success',
    nl_schema_pass: true,
  }));

  console.log('Phase 2 autofix test passed.');
}

main();
