/**
- [INPUT]: 依赖 Architect 的 LLM 计划生成能力与结构化输出约束
- [OUTPUT]: 对外提供 LLM plan/changes 生成链路测试并记录 P2 会话样本
- [POS]: tools 模块的 Phase 2 LLM 计划测试入口，供 npm run test:llm-plan 调用
- [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
*/

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { generatePlanWithLlm } from '../src/core/architect.mjs';
import { runMvpWorkflow } from '../src/core/orchestrator.mjs';
import { appendP2Record, sessionToP2Record } from './phase2-session-utils.mjs';

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function main() {
  const context = {
    files: [{ path: 'demo.mjs' }],
  };

  const llmOutput = [
    {
      tool: 'replace_ast_node',
      target_path: 'demo.mjs',
      node_id: 'line:1',
      new_code: 'export const count = 2;',
    },
  ];

  const planResult = generatePlanWithLlm({
    intent: 'code_change',
    userGoal: '把 count 从 1 改成 2',
    context,
    request: {
      prompt: '把 count 从 1 改成 2',
      llm_output: llmOutput,
    },
  });

  assert(planResult.ok === true, `LLM plan generation failed: ${planResult.error_code}`);
  assert(Array.isArray(planResult.plan.changes), 'LLM plan changes missing');
  assert(planResult.plan.changes.length === 1, 'LLM plan should contain 1 change');
  assert(planResult.plan.changes[0].tool === 'replace_ast_node', 'LLM plan tool mismatch');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase2-llm-plan-'));
  const targetFile = path.join(tmpDir, 'demo.mjs');
  fs.writeFileSync(targetFile, 'export const count = 1;\n', 'utf8');

  const session = runMvpWorkflow({
    workspaceRoot: tmpDir,
    autoApprove: true,
    useLlm: true,
    request: {
      request_id: 'phase2-llm-plan-test',
      intent: 'code_change',
      prompt: '将 count 改成 2',
      active_files: ['demo.mjs'],
      llm_output: llmOutput,
      reviewer: 'phase2-llm-plan-test',
      qa_commands: [`${process.execPath} --version`],
    },
  });

  const content = fs.readFileSync(targetFile, 'utf8');

  assert(session.status === 'completed', `Unexpected workflow status: ${session.status}`);
  assert(content.includes('export const count = 2;'), 'LLM plan workflow did not update file');
  assert(session.events.some((item) => item.type === 'ChangesSynthesized'), 'Missing ChangesSynthesized event');

  appendP2Record(sessionToP2Record(session, {
    scenario: 'llm_plan_generation',
    nl_schema_pass: true,
  }));

  console.log('Phase 2 llm plan test passed.');
}

main();
