/**
- [INPUT]: 依赖 Phase 2 sessions 审计样本与门禁阈值
- [OUTPUT]: 对外提供 P2 四份交接产物与门禁汇总结果
- [POS]: scripts 模块的 Phase 2 报告入口，供 npm run report:phase2 调用
- [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
*/

import fs from 'node:fs';
import path from 'node:path';

function parseArgs(argv) {
  const args = {
    input: 'artifacts/p2/sessions.ndjson',
    outDir: 'artifacts/p2',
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

function computeMetrics(records) {
  const total = records.length;
  const successRecords = records.filter((row) => row.status === 'success');

  const astUsedCount = successRecords.filter((row) => Boolean(row.ast_used)).length;
  const astAdoptionRate = ratio(astUsedCount, successRecords.length);

  const rollbackRecords = records.filter((row) => row.rollback_success !== null && row.rollback_success !== undefined);
  const rollbackCandidate = rollbackRecords.filter((row) => !Boolean(row.rollback_conflict));
  const rollbackSuccessCount = rollbackCandidate.filter((row) => Boolean(row.rollback_success)).length;
  const rollbackSuccessRate = ratio(rollbackSuccessCount, rollbackCandidate.length);

  const nlSchemaRecords = records.filter((row) => row.nl_schema_pass !== null && row.nl_schema_pass !== undefined);
  const nlSchemaPassCount = nlSchemaRecords.filter((row) => Boolean(row.nl_schema_pass)).length;
  const nlSchemaPassRate = ratio(nlSchemaPassCount, nlSchemaRecords.length);

  const conflictCount = records.filter((row) => Boolean(row.rollback_conflict)).length;
  const autofixSuccessCount = records.filter((row) => Number(row.fix_iterations || 0) > 0 && row.status === 'success').length;
  const memoryEscalatedCount = records.filter((row) => Number(row.memory_k || 0) >= 5).length;

  return {
    total,
    success_count: successRecords.length,
    ast_adoption_rate: astAdoptionRate,
    rollback_success_rate: rollbackSuccessRate,
    nl_schema_pass_rate: nlSchemaPassRate,
    rollback_conflict_count: conflictCount,
    autofix_success_count: autofixSuccessCount,
    memory_escalated_count: memoryEscalatedCount,
  };
}

function buildGate(metrics) {
  const checks = {
    ast_adoption_ge_50pct: (metrics.ast_adoption_rate ?? 0) >= 0.5,
    rollback_success_ge_99pct: (metrics.rollback_success_rate ?? 0) >= 0.99,
    nl_schema_pass_ge_95pct: (metrics.nl_schema_pass_rate ?? 0) >= 0.95,
  };

  return {
    pass: Object.values(checks).every(Boolean),
    checks,
  };
}

function writeAstAdoptionReport(outDir, metrics, gate) {
  const file = path.join(outDir, 'ast_adoption_report.md');
  const lines = [
    '# Phase 2 AST Adoption Report',
    '',
    `- Generated At: ${new Date().toISOString()}`,
    `- Sample Count: ${metrics.total}`,
    `- Success Count: ${metrics.success_count}`,
    `- AST Adoption Rate: ${metrics.ast_adoption_rate}`,
    `- Gate ast_adoption_ge_50pct: ${gate.checks.ast_adoption_ge_50pct ? 'PASS' : 'FAIL'}`,
  ];

  fs.writeFileSync(file, `${lines.join('\n')}\n`, 'utf8');
  return file;
}

function writeRollbackReport(outDir, metrics, gate) {
  const file = path.join(outDir, 'rollback_reliability_report.json');
  const payload = {
    generated_at: new Date().toISOString(),
    rollback_success_rate: metrics.rollback_success_rate,
    rollback_conflict_count: metrics.rollback_conflict_count,
    gate_check: gate.checks.rollback_success_ge_99pct,
  };
  fs.writeFileSync(file, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  return file;
}

function writeMemoryPrecisionReport(outDir, metrics, gate) {
  const file = path.join(outDir, 'memory_precision_report.md');
  const lines = [
    '# Phase 2 Memory Precision Report',
    '',
    `- Generated At: ${new Date().toISOString()}`,
    '- Default retrieval config: `k=2` (low confidence escalate to `k=3~5`).',
    `- NL Schema Pass Rate: ${metrics.nl_schema_pass_rate}`,
    `- Memory Escalated Count (k>=5): ${metrics.memory_escalated_count}`,
    `- Auto Fix Success Count: ${metrics.autofix_success_count}`,
    `- Gate nl_schema_pass_ge_95pct: ${gate.checks.nl_schema_pass_ge_95pct ? 'PASS' : 'FAIL'}`,
  ];
  fs.writeFileSync(file, `${lines.join('\n')}\n`, 'utf8');
  return file;
}

function writeConflictStats(outDir, records) {
  const file = path.join(outDir, 'conflict_stats_report.json');
  const byScenario = {};

  for (const row of records) {
    if (!row.rollback_conflict) continue;
    const scenario = row.scenario || 'unknown';
    byScenario[scenario] = (byScenario[scenario] || 0) + 1;
  }

  const payload = {
    generated_at: new Date().toISOString(),
    total_conflicts: Object.values(byScenario).reduce((sum, v) => sum + v, 0),
    by_scenario: byScenario,
  };

  fs.writeFileSync(file, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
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
    ast_adoption_report: writeAstAdoptionReport(outDir, metrics, gate),
    rollback_reliability_report: writeRollbackReport(outDir, metrics, gate),
    memory_precision_report: writeMemoryPrecisionReport(outDir, metrics, gate),
    conflict_stats_report: writeConflictStats(outDir, records),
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
