/**
- [INPUT]: 依赖 cc2 CLI 命令入口与临时工作区样本
- [OUTPUT]: 对外提供 run/session 命令冒烟验证结果
- [POS]: scripts 模块的 Phase 3 CLI 冒烟测试入口，供 npm run cc2:smoke 调用
- [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
*/

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function runCli(args, cwd) {
  const cliPath = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../bin/cc2.mjs');
  const proc = spawnSync(process.execPath, [cliPath, ...args], {
    cwd,
    encoding: 'utf8',
  });

  if (proc.status !== 0) {
    throw new Error(`cc2 ${args.join(' ')} failed: ${proc.stderr || proc.stdout}`);
  }

  const text = String(proc.stdout || '').trim();
  if (!text) return {};
  return JSON.parse(text);
}

function main() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase3-cli-smoke-'));

  const runFile = path.join(tmpDir, 'run-smoke.mjs');
  fs.writeFileSync(runFile, 'export const v = 1;\n', 'utf8');

  const runInput = {
    request_id: 'phase3-cli-run-smoke',
    intent: 'code_change',
    prompt: '通过 llm_output 修改 run-smoke.mjs',
    reviewer: 'phase3-cli-smoke',
    active_files: ['run-smoke.mjs'],
    qa_commands: [`${process.execPath} --check run-smoke.mjs`],
    llm_output: [
      {
        tool: 'replace_ast_node',
        target_path: 'run-smoke.mjs',
        node_id: 'line:1',
        new_code: 'export const v = 2;',
      },
    ],
  };
  const runInputPath = path.join(tmpDir, 'run-input.json');
  fs.writeFileSync(runInputPath, `${JSON.stringify(runInput, null, 2)}\n`, 'utf8');

  const runResult = runCli([
    'run',
    '--workspace-root',
    tmpDir,
    '--input',
    runInputPath,
    '--auto-approve',
  ], tmpDir);

  assert(runResult.status === 'completed', `run command did not complete: ${runResult.status}`);

  const runContent = fs.readFileSync(runFile, 'utf8');
  assert(runContent.includes('export const v = 2;'), 'run command did not update target file');

  const sessionStart = runCli([
    'session',
    'start',
    '--workspace-root',
    tmpDir,
    '--user',
    'phase3-cli-smoke',
  ], tmpDir);
  const sessionId = sessionStart.session_id;
  assert(Boolean(sessionId), 'session start did not return session_id');

  const sessionFile = path.join(tmpDir, 'session-smoke.mjs');
  fs.writeFileSync(sessionFile, 'export const score = 1;\n', 'utf8');

  const askResult = runCli([
    'session',
    'ask',
    '--workspace-root',
    tmpDir,
    '--session-id',
    sessionId,
    '--files',
    'session-smoke.mjs',
    '--qa-command',
    `${process.execPath} --check session-smoke.mjs`,
    '--prompt',
    [
      '请按以下 changes 生成计划：',
      '<changes>',
      '[{"tool":"replace_ast_node","target_path":"session-smoke.mjs","node_id":"line:1","new_code":"export const score = 2;"}]',
      '</changes>',
    ].join('\n'),
  ], tmpDir);

  assert(
    ['awaiting_approval', 'completed'].includes(askResult.status),
    `session ask status unexpected: ${askResult.status}`,
  );

  runCli([
    'session',
    'approve',
    '--workspace-root',
    tmpDir,
    '--session-id',
    sessionId,
  ], tmpDir);

  const resumeResult = runCli([
    'session',
    'resume',
    '--workspace-root',
    tmpDir,
    '--session-id',
    sessionId,
  ], tmpDir);

  assert(resumeResult.status === 'completed', `session resume did not complete: ${resumeResult.status}`);

  const replayResult = runCli([
    'session',
    'replay',
    '--workspace-root',
    tmpDir,
    '--session-id',
    sessionId,
  ], tmpDir);

  assert(Number(replayResult.execution_count || 0) >= 1, 'session replay missing execution_count');

  const sessionContent = fs.readFileSync(sessionFile, 'utf8');
  assert(sessionContent.includes('export const score = 2;'), 'session command chain did not update file');

  console.log('Phase 3 CLI smoke test passed.');
}

main();
