import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const root = process.cwd();
const reportsDir = path.join(root, 'reports');
fs.mkdirSync(reportsDir, { recursive: true });

const testFiles = fs
  .readdirSync(path.join(root, 'tests'))
  .filter((f) => f.endsWith('.test.js'))
  .sort()
  .map((f) => path.join('tests', f));

const result = spawnSync(
  process.execPath,
  ['--test', '--experimental-test-coverage', ...testFiles],
  { cwd: root, encoding: 'utf8' },
);

const output = `${result.stdout || ''}${result.stderr || ''}`;
const clean = output.replace(/\x1b\[[0-9;]*m/g, '');
fs.writeFileSync(path.join(reportsDir, 'coverage-report.txt'), clean, 'utf8');

const num = (re) => {
  const m = clean.match(re);
  return m ? Number(m[1]) : null;
};
const allRow = clean.match(/all files\s*\|\s*([\d.]+)\s*\|\s*([\d.]+)\s*\|\s*([\d.]+)/i);

const summary = {
  generatedAt: new Date().toISOString(),
  nodeVersion: process.version,
  exitCode: result.status ?? 1,
  tests: {
    total: num(/tests\s+(\d+)/i),
    passed: num(/pass\s+(\d+)/i),
    failed: num(/fail\s+(\d+)/i),
    durationMs: num(/duration_ms\s+([\d.]+)/i),
  },
  coverage: {
    linesPct: allRow ? Number(allRow[1]) : null,
    branchesPct: allRow ? Number(allRow[2]) : null,
    functionsPct: allRow ? Number(allRow[3]) : null,
  },
};

fs.writeFileSync(
  path.join(reportsDir, 'coverage-summary.json'),
  `${JSON.stringify(summary, null, 2)}\n`,
  'utf8',
);

console.log(
  `Coverage: ${summary.coverage.linesPct}% linii | ${summary.coverage.branchesPct}% branch | ${summary.coverage.functionsPct}% functii (${summary.tests.passed}/${summary.tests.total} teste PASS)`,
);
process.exit(summary.exitCode);
