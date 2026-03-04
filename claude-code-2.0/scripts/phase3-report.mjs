/**
- [INPUT]: 依赖 Phase 3 sessions 审计样本与门禁阈值
- [OUTPUT]: 对外提供 P3 四份交接产物与门禁汇总结果
- [POS]: scripts 模块的 Phase 3 报告入口，供 npm run report:phase3 调用
- [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
*/

import fs from 'node:fs';
import path from 'node:path';

function parseArgs(argv) {
  const args = {
    input: 'artifacts/p3/sessions.ndjson',
    outDir: 'artifacts/p3',
    checkGate: false,
  };

  for (let i = 2; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--input' && argv[i + 1]) args.input = argv[++i];
    else if (arg === '--out-dir' && argv[i + 1]) args.outDir = argv[++i];
    else if (arg === '--check-gate') args.checkGate = true;
  }

  return args;
}

function ensureDir(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true });
}

function readNdjson(filePath) {
  if (!fs.existsSync(filePath)) {
    throw new Error(`Input file not found: ${filePath}`);
  }

  const raw = fs.readFileSync(filePath, 'utf8');
  const lines = raw.split('\n').map((line) => line.trim()).filter(Boolean);
  return lines.map((line, idx) => {
    try {
      return JSON.parse(line);
    } catch (error) {
      throw new Error(`Invalid JSON line ${idx + 1}: ${error.message}`);
    }
  });
}

function round4(value) {
  if (!Number.isFinite(value)) return null;
  return Math.round(value * 10000) / 10000;
}

function ratio(numerator, denominator) {
  if (!denominator) return null;
  return round4(numerator / denominator);
}

function calcP95(values) {
  const list = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (list.length === 0) return null;
  const idx = Math.max(0, Math.ceil(list.length * 0.95) - 1);
  return list[idx];
}

function boolRate(records, key) {
  const scoped = records.filter((item) => item[key] !== null && item[key] !== undefined);
  const passed = scoped.filter((item) => Boolean(item[key])).length;
  return {
    scoped,
    rate: ratio(passed, scoped.length),
  };
}

function computeMetrics(records) {
  const total = records.length;
  const completed = records.filter((row) => row.status === 'completed');
  const regressionCount = records.filter((row) => Boolean(row.regression)).length;
  const firstPassCount = records.filter((row) => Boolean(row.first_pass)).length;

  const dialogueRecovery = boolRate(records, 'dialogue_recovery_success');
  const replay = boolRate(records, 'replay_ok');
  const safety = boolRate(records, 'safety_ok');

  const conflictDowngradeCount = records.filter((row) => Boolean(row.conflict_downgraded)).length;
  const p95Latency = calcP95(records.map((row) => Number(row.latency_ms || 0)));
  const avgTokenCost = ratio(
    records.reduce((sum, row) => sum + Number(row.token_cost || 0), 0),
    total,
  );

  return {
    total,
    success_count: completed.length,
    first_pass_rate: ratio(firstPassCount, total),
    regression_rate: ratio(regressionCount, total),
    dialogue_recovery_rate: dialogueRecovery.rate,
    replay_pass_rate: replay.rate,
    safety_ok_rate: safety.rate,
    conflict_downgrade_count: conflictDowngradeCount,
    p95_latency_ms: p95Latency,
    avg_token_cost: avgTokenCost,
  };
}

function buildGate(metrics) {
  const checks = {
    first_pass_ge_65pct: (metrics.first_pass_rate ?? 0) >= 0.65,
    regression_le_70pct: (metrics.regression_rate ?? 1) <= 0.7,
    dialogue_recovery_ge_99pct: metrics.dialogue_recovery_rate === null ? true : metrics.dialogue_recovery_rate >= 0.99,
    replay_pass_ge_99pct: metrics.replay_pass_rate === null ? true : metrics.replay_pass_rate >= 0.99,
    safety_ok_ge_99pct: metrics.safety_ok_rate === null ? true : metrics.safety_ok_rate >= 0.99,
  };

  return {
    pass: Object.values(checks).every(Boolean),
    checks,
  };
}

function writeGrayReleaseReport(outDir, metrics, gate) {
  const file = path.join(outDir, 'gray_release_report.md');
  const lines = [
    '# Phase 3 Gray Release Report',
    '',
    `- Generated At: ${new Date().toISOString()}`,
    `- Sample Count: ${metrics.total}`,
    `- Success Count: ${metrics.success_count}`,
    `- First Pass Rate: ${metrics.first_pass_rate}`,
    `- Regression Rate: ${metrics.regression_rate}`,
    `- Gate first_pass_ge_65pct: ${gate.checks.first_pass_ge_65pct ? 'PASS' : 'FAIL'}`,
    `- Gate regression_le_70pct: ${gate.checks.regression_le_70pct ? 'PASS' : 'FAIL'}`,
  ];
  fs.writeFileSync(file, `${lines.join('\n')}\n`, 'utf8');
  return file;
}

function writeReplayValidationReport(outDir, metrics, gate) {
  const file = path.join(outDir, 'replay_validation_report.md');
  const lines = [
    '# Phase 3 Replay Validation Report',
    '',
    `- Generated At: ${new Date().toISOString()}`,
    `- Dialogue Recovery Rate: ${metrics.dialogue_recovery_rate}`,
    `- Replay Pass Rate: ${metrics.replay_pass_rate}`,
    `- Gate dialogue_recovery_ge_99pct: ${gate.checks.dialogue_recovery_ge_99pct ? 'PASS' : 'FAIL'}`,
    `- Gate replay_pass_ge_99pct: ${gate.checks.replay_pass_ge_99pct ? 'PASS' : 'FAIL'}`,
  ];
  fs.writeFileSync(file, `${lines.join('\n')}\n`, 'utf8');
  return file;
}

function writeConflictDowngradeReport(outDir, metrics) {
  const file = path.join(outDir, 'conflict_downgrade_report.json');
  const payload = {
    generated_at: new Date().toISOString(),
    conflict_downgrade_count: metrics.conflict_downgrade_count,
    p95_latency_ms: metrics.p95_latency_ms,
    avg_token_cost: metrics.avg_token_cost,
  };
  fs.writeFileSync(file, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  return file;
}

function writeSafetyBoundaryReport(outDir, metrics, gate) {
  const file = path.join(outDir, 'safety_boundary_report.md');
  const lines = [
    '# Phase 3 Safety Boundary Report',
    '',
    `- Generated At: ${new Date().toISOString()}`,
    `- Safety OK Rate: ${metrics.safety_ok_rate}`,
    `- Conflict Downgrade Count: ${metrics.conflict_downgrade_count}`,
    `- P95 Latency (ms): ${metrics.p95_latency_ms}`,
    `- Avg Token Cost: ${metrics.avg_token_cost}`,
    `- Gate safety_ok_ge_99pct: ${gate.checks.safety_ok_ge_99pct ? 'PASS' : 'FAIL'}`,
  ];
  fs.writeFileSync(file, `${lines.join('\n')}\n`, 'utf8');
  return file;
}

function main() {
  const args = parseArgs(process.argv);
  const inputPath = path.resolve(args.input);
  const outDir = path.resolve(args.outDir);

  ensureDir(outDir);

  const records = readNdjson(inputPath);
  const metrics = computeMetrics(records);
  const gate = buildGate(metrics);

  const outputs = {
    gray_release_report: writeGrayReleaseReport(outDir, metrics, gate),
    replay_validation_report: writeReplayValidationReport(outDir, metrics, gate),
    conflict_downgrade_report: writeConflictDowngradeReport(outDir, metrics),
    safety_boundary_report: writeSafetyBoundaryReport(outDir, metrics, gate),
  };

  console.log(JSON.stringify({
    sample_count: metrics.total,
    gate_pass: gate.pass,
    metrics,
    outputs,
  }, null, 2));

  if (args.checkGate && !gate.pass) {
    process.exitCode = 2;
  }
}

main();
