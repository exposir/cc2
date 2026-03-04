/**
- [INPUT]: 依赖 phase0-baseline 脚本与临时生成的 NDJSON 样本
- [OUTPUT]: 对外提供 Phase 0 基线脚本的最小端到端冒烟验证
- [POS]: scripts 模块的 test 入口，供 npm run test 调用
- [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
*/

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

function buildSampleLine(index) {
  const taskTypes = ['query', 'design', 'code_change'];
  const taskType = taskTypes[index % taskTypes.length];

  let status = 'success';
  if (index % 20 === 0) status = 'failed';
  if (index % 37 === 0) status = 'cancelled';

  const fixIterations = status === 'success' ? (index % 3 === 0 ? 1 : 0) : 1;

  return JSON.stringify({
    trace_id: `trace-${String(index).padStart(4, '0')}`,
    task_type: taskType,
    status,
    user_accepted: status === 'success' && index % 5 !== 0,
    human_handoff: index % 12 === 0,
    regression: status !== 'cancelled' && index % 25 === 0,
    fix_iterations: fixIterations,
    latency_ms: 100 + (index % 50) * 10,
    token_cost: 150 + (index % 40) * 5,
    timestamp: new Date(Date.UTC(2026, 0, 1, 0, 0, index)).toISOString(),
  });
}

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function main() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase0-selftest-'));
  const inputPath = path.join(tmpDir, 'raw_requests.ndjson');
  const outDir = path.join(tmpDir, 'out');

  const sampleLines = [];
  for (let i = 1; i <= 360; i += 1) {
    sampleLines.push(buildSampleLine(i));
  }
  fs.writeFileSync(inputPath, `${sampleLines.join('\n')}\n`, 'utf8');

  const baselineScript = path.resolve(path.dirname(new URL(import.meta.url).pathname), 'phase0-baseline.mjs');

  const proc = spawnSync(
    process.execPath,
    [baselineScript, '--input', inputPath, '--out-dir', outDir, '--mode', 'all', '--check-gate'],
    { encoding: 'utf8' },
  );

  if (proc.status !== 0) {
    throw new Error(`phase0-baseline failed: ${proc.stderr || proc.stdout}`);
  }

  const requiredFiles = [
    'baseline_metrics_report.json',
    'trace_audit_export.ndjson',
    'sample_coverage_report.md',
    'instrumentation_checklist.md',
  ];

  for (const file of requiredFiles) {
    const fullPath = path.join(outDir, file);
    assert(fs.existsSync(fullPath), `Missing expected output: ${file}`);
  }

  const report = JSON.parse(fs.readFileSync(path.join(outDir, 'baseline_metrics_report.json'), 'utf8'));
  assert(report.sample_count === 360, 'Unexpected sample_count in baseline report');
  assert(report.gate.pass === true, 'Gate should pass for selftest sample');

  console.log('Phase 0 selftest passed.');
}

main();
