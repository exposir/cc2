/**
- [INPUT]: 依赖自然语言到 changes[] 的结构化生成与澄清分支
- [OUTPUT]: 对外提供 NL->changes 正常路径与澄清路径测试并记录 P2 样本
- [POS]: tools 模块的 Phase 2 自然语言解析测试入口，供 npm run test:nl-changes 调用
- [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
*/

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runMvpWorkflow } from '../src/core/orchestrator.mjs';
import { BLOCKER_CODES } from '../src/core/constants.mjs';
import { appendP2Record, sessionToP2Record } from './phase2-session-utils.mjs';

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function main() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase2-nl-'));
  const targetFile = path.join(tmpDir, 'app.mjs');

  fs.writeFileSync(targetFile, 'export const value = 1;\n', 'utf8');

  const successPrompt = [
    '请根据下面 changes 执行修改：',
    '<changes>',
    '[',
    '  {',
    '    "tool": "replace_ast_node",',
    '    "target_path": "app.mjs",',
    '    "node_id": "line:1",',
    '    "new_code": "export const value = 3;"',
    '  }',
    ']',
    '</changes>',
  ].join('\n');

  const successSession = runMvpWorkflow({
    workspaceRoot: tmpDir,
    autoApprove: true,
    request: {
      request_id: 'phase2-nl-success',
      intent: 'code_change',
      nl_to_changes: true,
      use_llm: true,
      prompt: successPrompt,
      active_files: ['app.mjs'],
      reviewer: 'phase2-nl-success',
      qa_commands: [`${process.execPath} --version`],
    },
  });

  const content = fs.readFileSync(targetFile, 'utf8');
  assert(successSession.status === 'completed', `Expected completed, got ${successSession.status}`);
  assert(content.includes('export const value = 3;'), 'NL parsed change did not apply');

  appendP2Record(sessionToP2Record(successSession, {
    scenario: 'nl_to_changes_success',
    nl_schema_pass: true,
  }));

  const clarifySession = runMvpWorkflow({
    workspaceRoot: tmpDir,
    autoApprove: false,
    request: {
      request_id: 'phase2-nl-clarification',
      intent: 'code_change',
      nl_to_changes: true,
      use_llm: true,
      prompt: '帮我改一下这个文件，但我不说具体改哪里',
      active_files: ['app.mjs'],
      reviewer: 'phase2-nl-clarification',
    },
  });

  assert(clarifySession.status === 'waiting_clarification', `Expected waiting_clarification, got ${clarifySession.status}`);
  assert(clarifySession.blocker_code === BLOCKER_CODES.NL_PARSE_UNSTABLE, `Unexpected blocker code: ${clarifySession.blocker_code}`);

  appendP2Record(sessionToP2Record(clarifySession, {
    scenario: 'nl_to_changes_clarification',
    nl_schema_pass: null,
  }));

  console.log('Phase 2 nl changes test passed.');
}

main();
