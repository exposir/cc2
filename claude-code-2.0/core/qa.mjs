/**
- [INPUT]: 依赖 Coder 输出的变更文件列表与可选测试命令队列
- [OUTPUT]: 对外提供静态检查、测试编排执行与统一验证报告
- [POS]: core 模块的质检节点，负责在交付前进行最小质量兜底
- [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
*/

import { spawnSync } from 'node:child_process';
import { ERROR_CODES } from './constants.mjs';

function isCheckableScript(filePath) {
  return /\.(mjs|cjs|js)$/.test(filePath);
}

export function runStaticAnalysis(input) {
  const changedFiles = Array.isArray(input?.changedFiles) ? input.changedFiles : [];
  const failures = [];

  for (const file of changedFiles) {
    if (!isCheckableScript(file)) continue;

    const proc = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
    if (proc.status !== 0) {
      failures.push({
        file,
        stderr: proc.stderr || proc.stdout,
      });
    }
  }

  return {
    ok: failures.length === 0,
    error_code: failures.length === 0 ? null : ERROR_CODES.STATIC_ANALYSIS_FAILED,
    failures,
  };
}

export function runTestSuite(input) {
  const command = String(input?.command ?? '').trim();
  const cwd = input?.cwd ?? process.cwd();

  if (!command) {
    return { ok: true, skipped: true, code: 0, output: '' };
  }

  const proc = spawnSync(command, {
    cwd,
    shell: true,
    encoding: 'utf8',
  });

  return {
    ok: proc.status === 0,
    skipped: false,
    code: proc.status ?? 1,
    output: `${proc.stdout || ''}${proc.stderr || ''}`,
    error_code: proc.status === 0 ? null : ERROR_CODES.TEST_SUITE_FAILED,
  };
}

export function runTestCommands(input) {
  const rawCommands = Array.isArray(input?.commands) ? input.commands : [];
  const commands = rawCommands
    .map((command) => String(command ?? '').trim())
    .filter(Boolean);
  const cwd = input?.cwd ?? process.cwd();

  if (commands.length === 0) {
    return { ok: true, skipped: true, steps: [], error_code: null };
  }

  const steps = [];

  for (const command of commands) {
    const step = runTestSuite({ command, cwd });
    steps.push({
      command,
      ok: step.ok,
      code: step.code,
      output: step.output,
    });

    if (!step.ok) {
      return {
        ok: false,
        skipped: false,
        error_code: ERROR_CODES.TEST_SUITE_FAILED,
        failed_command: command,
        steps,
      };
    }
  }

  return {
    ok: true,
    skipped: false,
    error_code: null,
    steps,
  };
}

export function verifyChangeSet(input) {
  const changedFiles = Array.isArray(input?.changedFiles) ? input.changedFiles : [];
  const staticResult = runStaticAnalysis({ changedFiles });
  if (!staticResult.ok) {
    return {
      ok: false,
      stage: 'static_analysis',
      error_code: staticResult.error_code,
      static: staticResult,
      tests: null,
    };
  }

  const fallbackCommand = typeof input?.testCommand === 'string' ? input.testCommand : '';
  const testCommands = Array.isArray(input?.testCommands)
    ? input.testCommands
    : (fallbackCommand ? [fallbackCommand] : []);

  const testResult = runTestCommands({
    commands: testCommands,
    cwd: input?.cwd,
  });

  if (!testResult.ok) {
    return {
      ok: false,
      stage: 'test_suite',
      error_code: testResult.error_code,
      static: staticResult,
      tests: testResult,
    };
  }

  return {
    ok: true,
    stage: 'passed',
    error_code: null,
    static: staticResult,
    tests: testResult,
  };
}
