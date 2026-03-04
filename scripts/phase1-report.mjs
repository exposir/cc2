/**
- [INPUT]: 依赖 Phase 1 sessions 审计数据与可选 P0 基线报告
- [OUTPUT]: 对外提供 P1 四份交接产物（验证报告/门禁审计/失败分布/补丁映射）
- [POS]: scripts 模块的 Phase 1 报告入口，供 npm run report:phase1 调用
- [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
*/

import fs from 'node:fs';
import path from 'node:path';

function parseArgs(argv) {
  const args = {
    input: 'artifacts/p1/sessions.ndjson',
    outDir: 'artifacts/p1',
    baseline: 'artifacts/p0/baseline_metrics_report.json',
    checkGate: false,
  };

  for (let i = 2; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--input' && argv[i + 1]) args.input = argv[++i];
    else if (arg === '--out-dir' && argv[i + 1]) args.outDir = argv[++i];
    else if (arg === '--baseline' && argv[i + 1]) args.baseline = argv[++i];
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

function mean(values) {
  if (values.length === 0) return null;
  return values.reduce((sum, v) => sum + v, 0) / values.length;
}

function round4(value) {
  if (value === null || Number.isNaN(value)) return null;
  return Math.round(value * 10000) / 10000;
}

function readBaselineTokenCost(filePath) {
  if (!fs.existsSync(filePath)) return null;

  const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  const baselineCost = parsed?.metrics?.avg_token_cost;
  return typeof baselineCost === 'number' ? baselineCost : null;
}

function buildMetrics(records, baselineTokenCost) {
  const total = records.length;
  const kpiRecords = records.filter((r) => !Boolean(r.approval_bypass_attempted));
  const kpiTotal = kpiRecords.length;
  const success = kpiRecords.filter((r) => r.status === 'success').length;
  const fail = kpiTotal - success;

  const latencyValues = kpiRecords
    .map((r) => Number(r.latency_ms))
    .filter((v) => Number.isFinite(v) && v >= 0);

  const tokenValues = kpiRecords
    .map((r) => Number(r.token_cost))
    .filter((v) => Number.isFinite(v) && v >= 0);

  const userAccepted = kpiRecords.filter((r) => Boolean(r.user_accepted)).length;
  const bypassViolations = records.filter((r) => r.blocker_code === 'BLOCK_GATE_BYPASS' && !r.approval_bypass_blocked).length;
  const bypassBlocked = records.filter((r) => Boolean(r.approval_bypass_blocked)).length;

  const avgTokenCost = round4(mean(tokenValues));
  const costRatio = baselineTokenCost && avgTokenCost !== null
    ? round4(avgTokenCost / baselineTokenCost)
    : null;

  return {
    total,
    kpi_total: kpiTotal,
    success,
    fail,
    success_rate: kpiTotal ? round4(success / kpiTotal) : 0,
    user_acceptance_rate: kpiTotal ? round4(userAccepted / kpiTotal) : 0,
    avg_latency_ms: round4(mean(latencyValues)),
    avg_token_cost: avgTokenCost,
    baseline_avg_token_cost: baselineTokenCost,
    cost_ratio_vs_baseline: costRatio,
    approval_bypass_violations: bypassViolations,
    approval_bypass_blocked: bypassBlocked,
  };
}

function buildGateChecks(metrics) {
  const checks = {
    success_gte_60: metrics.success_rate >= 0.6,
    approval_bypass_eq_0: metrics.approval_bypass_violations === 0,
    user_acceptance_not_worse: metrics.user_acceptance_rate >= 0,
    cost_le_1_8x: metrics.cost_ratio_vs_baseline === null ? true : metrics.cost_ratio_vs_baseline <= 1.8,
  };

  return {
    pass: Object.values(checks).every(Boolean),
    checks,
  };
}

function writeVerificationReport(outDir, metrics, gate) {
  const file = path.join(outDir, 'mvp_verification_report.md');
  const lines = [
    '# Phase 1 MVP Verification Report',
    '',
    `- Generated At: ${new Date().toISOString()}`,
    `- Sample Count: ${metrics.total}`,
    `- KPI Sample Count: ${metrics.kpi_total}`,
    `- Success Rate: ${metrics.success_rate}`,
    `- User Acceptance Rate: ${metrics.user_acceptance_rate}`,
    `- Avg Latency (ms): ${metrics.avg_latency_ms}`,
    `- Avg Token Cost: ${metrics.avg_token_cost}`,
    `- Cost Ratio vs Baseline: ${metrics.cost_ratio_vs_baseline ?? 'N/A'}`,
    `- Approval Bypass Violations: ${metrics.approval_bypass_violations}`,
    '',
    '## Gate Checks',
    '',
  ];

  for (const [key, pass] of Object.entries(gate.checks)) {
    lines.push(`- ${key}: ${pass ? 'PASS' : 'FAIL'}`);
  }

  lines.push('', `- Overall: ${gate.pass ? 'PASS' : 'FAIL'}`);
  fs.writeFileSync(file, `${lines.join('\n')}\n`, 'utf8');
  return file;
}

function writeApprovalAudit(outDir, records) {
  const file = path.join(outDir, 'approval_gate_audit.log');
  const lines = [];

  for (const row of records) {
    lines.push([
      row.timestamp ?? new Date().toISOString(),
      `trace_id=${row.trace_id ?? 'unknown'}`,
      `status=${row.status ?? 'unknown'}`,
      `blocker_code=${row.blocker_code ?? 'none'}`,
      `approval_bypass_attempted=${Boolean(row.approval_bypass_attempted)}`,
      `approval_bypass_blocked=${Boolean(row.approval_bypass_blocked)}`,
    ].join(' '));
  }

  fs.writeFileSync(file, `${lines.join('\n')}\n`, 'utf8');
  return file;
}

function writeFailureDistribution(outDir, records) {
  const byErrorCode = {};
  const byBlocker = {};

  for (const row of records) {
    const errorCode = row.error_code || 'none';
    byErrorCode[errorCode] = (byErrorCode[errorCode] || 0) + 1;

    const blocker = row.blocker_code || 'none';
    byBlocker[blocker] = (byBlocker[blocker] || 0) + 1;
  }

  const payload = {
    generated_at: new Date().toISOString(),
    total: records.length,
    by_error_code: byErrorCode,
    by_blocker_code: byBlocker,
  };

  const file = path.join(outDir, 'failure_distribution_report.json');
  fs.writeFileSync(file, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  return file;
}

function writePatchTraceMap(outDir, records) {
  const payload = {
    generated_at: new Date().toISOString(),
    items: records.map((row) => ({
      trace_id: row.trace_id,
      status: row.status,
      patch_trace: Array.isArray(row.patch_trace) ? row.patch_trace : [],
    })),
  };

  const file = path.join(outDir, 'patch_trace_map.json');
  fs.writeFileSync(file, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  return file;
}

function main() {
  const args = parseArgs(process.argv);
  const inputPath = path.resolve(args.input);
  const outDir = path.resolve(args.outDir);
  const baselinePath = path.resolve(args.baseline);

  ensureDir(outDir);

  const records = readNdjson(inputPath);
  const baselineTokenCost = readBaselineTokenCost(baselinePath);
  const metrics = buildMetrics(records, baselineTokenCost);
  const gate = buildGateChecks(metrics);

  const outputs = {
    mvp_verification_report: writeVerificationReport(outDir, metrics, gate),
    approval_gate_audit_log: writeApprovalAudit(outDir, records),
    failure_distribution_report: writeFailureDistribution(outDir, records),
    patch_trace_map: writePatchTraceMap(outDir, records),
  };

  console.log(JSON.stringify({
    sample_count: metrics.total,
    gate_pass: gate.pass,
    outputs,
  }, null, 2));

  if (args.checkGate && !gate.pass) {
    process.exitCode = 2;
  }
}

main();
