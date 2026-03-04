/**
- [INPUT]: 依赖 NDJSON 请求样本文件与 Phase 0 门禁阈值
- [OUTPUT]: 对外提供 Phase 0 基线指标、覆盖报告、审计导出与门禁校验
- [POS]: scripts 模块的 Phase 0 核心执行脚本，供 npm scripts 与执行包复用
- [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
*/

import fs from 'node:fs';
import path from 'node:path';

const TASK_TYPES = ['query', 'design', 'code_change'];

function parseArgs(argv) {
  const args = {
    input: 'artifacts/p0/raw_requests.ndjson',
    outDir: 'artifacts/p0',
    mode: 'all',
    checkGate: false,
  };

  for (let i = 2; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--input' && argv[i + 1]) {
      args.input = argv[++i];
    } else if (arg === '--out-dir' && argv[i + 1]) {
      args.outDir = argv[++i];
    } else if (arg === '--mode' && argv[i + 1]) {
      args.mode = argv[++i];
    } else if (arg === '--check-gate') {
      args.checkGate = true;
    }
  }

  if (!['metrics', 'coverage', 'all'].includes(args.mode)) {
    throw new Error(`Unsupported mode: ${args.mode}`);
  }

  return args;
}

function canonicalTaskType(raw) {
  if (typeof raw !== 'string') return 'other';
  const value = raw.trim().toLowerCase();
  if (TASK_TYPES.includes(value)) return value;
  if (value === 'code-change') return 'code_change';
  return 'other';
}

function canonicalStatus(raw) {
  const value = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (value === 'success' || value === 'passed' || value === 'ok') return 'success';
  if (value === 'cancelled' || value === 'canceled') return 'cancelled';
  return 'failed';
}

function toNumber(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function toBoolean(value, fallback = false) {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 0;
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    if (['true', '1', 'yes', 'y'].includes(normalized)) return true;
    if (['false', '0', 'no', 'n'].includes(normalized)) return false;
  }
  return fallback;
}

function percentile95(values) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.ceil(0.95 * sorted.length) - 1;
  return sorted[Math.max(0, idx)];
}

function round4(value) {
  if (!Number.isFinite(value)) return null;
  return Math.round(value * 10000) / 10000;
}

function ensureDir(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true });
}

function loadRecords(inputPath) {
  if (!fs.existsSync(inputPath)) {
    throw new Error(`Input file not found: ${inputPath}`);
  }

  const raw = fs.readFileSync(inputPath, 'utf8');
  const lines = raw.split('\n').map((line) => line.trim()).filter(Boolean);

  return lines.map((line, idx) => {
    let row;
    try {
      row = JSON.parse(line);
    } catch (error) {
      throw new Error(`Invalid JSON at line ${idx + 1}: ${error.message}`);
    }

    const taskType = canonicalTaskType(row.task_type ?? row.intent ?? row.type);
    const status = canonicalStatus(row.status ?? row.result);
    const fixIterations = toNumber(row.fix_iterations ?? row.retries ?? row.fixIterations) ?? 0;
    const latencyMs = toNumber(row.latency_ms ?? row.latency);
    const tokenCost = toNumber(row.token_cost ?? row.cost_tokens ?? row.tokens);

    return {
      traceId: String(row.trace_id ?? row.traceId ?? `unknown-trace-${idx + 1}`),
      taskType,
      status,
      userAccepted: toBoolean(row.user_accepted ?? row.accepted_by_user, false),
      humanHandoff: toBoolean(row.human_handoff ?? row.manual_handoff, false),
      regression: toBoolean(row.regression ?? row.is_regression, false),
      firstPass: toBoolean(row.first_pass, status === 'success' && fixIterations === 0),
      fixIterations,
      latencyMs,
      tokenCost,
      timestamp: row.timestamp ?? row.ts ?? null,
      raw: row,
    };
  });
}

function buildMetrics(records) {
  const sampleCount = records.length;
  const completed = records.filter((r) => r.status !== 'cancelled');
  const success = completed.filter((r) => r.status === 'success');
  const regressions = completed.filter((r) => r.regression);
  const firstPass = records.filter((r) => r.firstPass);
  const accepted = completed.filter((r) => r.userAccepted);
  const handoff = records.filter((r) => r.humanHandoff);
  const latencyValues = completed.map((r) => r.latencyMs).filter((v) => Number.isFinite(v));
  const tokenValues = completed.map((r) => r.tokenCost).filter((v) => Number.isFinite(v));

  const taskTypeCounts = records.reduce(
    (acc, record) => {
      acc[record.taskType] = (acc[record.taskType] ?? 0) + 1;
      return acc;
    },
    { query: 0, design: 0, code_change: 0, other: 0 },
  );

  const requiredCoverage = TASK_TYPES.reduce((acc, type) => {
    acc[type] = taskTypeCounts[type] > 0;
    return acc;
  }, {});

  const checks = {
    sample_gte_300: sampleCount >= 300,
    coverage_query: requiredCoverage.query,
    coverage_design: requiredCoverage.design,
    coverage_code_change: requiredCoverage.code_change,
  };

  const pass = Object.values(checks).every(Boolean);

  return {
    sampleCount,
    completedCount: completed.length,
    successCount: success.length,
    taskTypeCounts,
    metrics: {
      user_acceptance_rate: completed.length ? round4(accepted.length / completed.length) : null,
      human_handoff_rate: records.length ? round4(handoff.length / records.length) : null,
      first_pass_rate: records.length ? round4(firstPass.length / records.length) : null,
      regression_rate: completed.length ? round4(regressions.length / completed.length) : null,
      success_rate: completed.length ? round4(success.length / completed.length) : null,
      fix_iterations_avg: records.length
        ? round4(records.reduce((sum, r) => sum + (r.fixIterations || 0), 0) / records.length)
        : null,
      p95_latency_ms: percentile95(latencyValues),
      avg_token_cost: tokenValues.length
        ? round4(tokenValues.reduce((sum, v) => sum + v, 0) / tokenValues.length)
        : null,
    },
    gate: {
      pass,
      checks,
    },
  };
}

function buildCoverageMarkdown(summary, reportPath) {
  const lines = [
    '# Phase 0 Sample Coverage Report',
    '',
    `- Generated At: ${new Date().toISOString()}`,
    `- Source: ${reportPath}`,
    '',
    '## Task Type Coverage',
    '',
    '| Task Type | Count | Covered |',
    '| --- | --- | --- |',
  ];

  for (const type of TASK_TYPES) {
    const count = summary.taskTypeCounts[type] ?? 0;
    lines.push(`| ${type} | ${count} | ${count > 0 ? 'YES' : 'NO'} |`);
  }

  lines.push('', '## Gate Checks', '');

  for (const [key, passed] of Object.entries(summary.gate.checks)) {
    lines.push(`- ${key}: ${passed ? 'PASS' : 'FAIL'}`);
  }

  lines.push('', `- Overall Gate: ${summary.gate.pass ? 'PASS' : 'FAIL'}`);
  return `${lines.join('\n')}\n`;
}

function buildInstrumentationChecklist(records) {
  const required = [
    'trace_id',
    'task_type',
    'status',
    'user_accepted',
    'human_handoff',
    'regression',
    'fix_iterations',
    'latency_ms',
    'token_cost',
  ];

  const stats = required.map((field) => {
    const present = records.filter((record) => {
      const raw = record.raw;
      switch (field) {
        case 'trace_id':
          return raw.trace_id !== undefined || raw.traceId !== undefined;
        case 'task_type':
          return raw.task_type !== undefined || raw.intent !== undefined || raw.type !== undefined;
        case 'status':
          return raw.status !== undefined || raw.result !== undefined;
        case 'user_accepted':
          return raw.user_accepted !== undefined || raw.accepted_by_user !== undefined;
        case 'human_handoff':
          return raw.human_handoff !== undefined || raw.manual_handoff !== undefined;
        case 'regression':
          return raw.regression !== undefined || raw.is_regression !== undefined;
        case 'fix_iterations':
          return raw.fix_iterations !== undefined || raw.retries !== undefined || raw.fixIterations !== undefined;
        case 'latency_ms':
          return raw.latency_ms !== undefined || raw.latency !== undefined;
        case 'token_cost':
          return raw.token_cost !== undefined || raw.cost_tokens !== undefined || raw.tokens !== undefined;
        default:
          return false;
      }
    }).length;

    return {
      field,
      present,
      ratio: records.length ? round4(present / records.length) : 0,
    };
  });

  const lines = [
    '# Phase 0 Instrumentation Checklist',
    '',
    `- Generated At: ${new Date().toISOString()}`,
    `- Sample Size: ${records.length}`,
    '',
    '| Field | Present Count | Presence Ratio |',
    '| --- | --- | --- |',
  ];

  for (const stat of stats) {
    lines.push(`| ${stat.field} | ${stat.present} | ${stat.ratio} |`);
  }

  lines.push('', '## Check Rule', '', '- 建议关键字段 Presence Ratio >= 0.95。');
  return `${lines.join('\n')}\n`;
}

function writeMetricsArtifacts(records, summary, outDir, inputPath) {
  const baselinePath = path.join(outDir, 'baseline_metrics_report.json');
  const tracePath = path.join(outDir, 'trace_audit_export.ndjson');

  const baselinePayload = {
    generated_at: new Date().toISOString(),
    source: inputPath,
    sample_count: summary.sampleCount,
    completed_count: summary.completedCount,
    success_count: summary.successCount,
    task_type_counts: summary.taskTypeCounts,
    metrics: summary.metrics,
    gate: summary.gate,
  };

  fs.writeFileSync(baselinePath, `${JSON.stringify(baselinePayload, null, 2)}\n`, 'utf8');

  const traceLines = records.map((record) => JSON.stringify({
    trace_id: record.traceId,
    task_type: record.taskType,
    status: record.status,
    timestamp: record.timestamp,
  }));
  fs.writeFileSync(tracePath, `${traceLines.join('\n')}\n`, 'utf8');

  return { baselinePath, tracePath };
}

function writeCoverageArtifacts(records, summary, outDir, inputPath) {
  const coveragePath = path.join(outDir, 'sample_coverage_report.md');
  const checklistPath = path.join(outDir, 'instrumentation_checklist.md');

  fs.writeFileSync(coveragePath, buildCoverageMarkdown(summary, inputPath), 'utf8');
  fs.writeFileSync(checklistPath, buildInstrumentationChecklist(records), 'utf8');

  return { coveragePath, checklistPath };
}

function run() {
  const args = parseArgs(process.argv);
  const inputPath = path.resolve(args.input);
  const outDir = path.resolve(args.outDir);

  ensureDir(outDir);
  const records = loadRecords(inputPath);
  const summary = buildMetrics(records);

  const outputs = {};
  if (args.mode === 'metrics' || args.mode === 'all') {
    Object.assign(outputs, writeMetricsArtifacts(records, summary, outDir, inputPath));
  }

  if (args.mode === 'coverage' || args.mode === 'all') {
    Object.assign(outputs, writeCoverageArtifacts(records, summary, outDir, inputPath));
  }

  console.log(JSON.stringify({
    mode: args.mode,
    sample_count: summary.sampleCount,
    gate_pass: summary.gate.pass,
    outputs,
  }, null, 2));

  if (args.checkGate && !summary.gate.pass) {
    process.exitCode = 2;
  }
}

run();
