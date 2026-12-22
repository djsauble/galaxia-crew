// npm test: every tests/*.test.mjs in name order, then missions.mjs and campaign.mjs (--quick, or --full).
// Usage: node tests/run.mjs [--full] [name-filter]
// Fails closed: a job passes only if it exits 0 AND prints its summary line, so a harness whose CLI branch
// silently did nothing (or a test file that registered no tests) is a failure, not "all green".
import { readdirSync, existsSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const dir = fileURLToPath(new URL('.', import.meta.url));
const args = process.argv.slice(2);
const full = args.includes('--full');
const filter = args.find((a) => !a.startsWith('--'));
const tier = full ? '--full' : '--quick';

const jobs = readdirSync(dir).filter((f) => f.endsWith('.test.mjs')).sort().map((f) => [f, full ? ['--full'] : []]);
for (const f of ['missions.mjs', 'campaign.mjs']) if (existsSync(join(dir, f))) jobs.push([f, [tier]]);

// The line each job must print. *.test.mjs: the harness summary (tests/lib/harness.mjs).
const SUMMARY = { 'missions.mjs': /^missions\b/m, 'campaign.mjs': /^campaign: \d+ won, \d+ failed/m };
const summaryOf = (f) => SUMMARY[f] || new RegExp(`^${f.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}: \\d+ passed, \\d+ failed`, 'm');

// Runs one job, echoing its stdout as it comes and keeping a copy to look for the summary.
function runJob(f, extra) {
  return new Promise((done) => {
    const child = spawn(process.execPath, [join(dir, f), ...extra], { stdio: ['ignore', 'pipe', 'inherit'] });
    let out = '';
    child.stdout.on('data', (d) => { out += d; process.stdout.write(d); });
    child.on('error', (e) => done({ code: -1, out: `${out}\n${e.message}` }));
    child.on('close', (code, signal) => done({ code: code ?? signal, out }));
  });
}

const t0 = Date.now();
const failed = [];
for (const [f, extra] of jobs) {
  if (filter && !f.includes(filter)) continue;
  console.log(`\n=== ${f} ${extra.join(' ')}`);
  const r = await runJob(f, extra);
  if (r.code !== 0) failed.push(`${f} (exit ${r.code})`);
  else if (!summaryOf(f).test(r.out)) failed.push(`${f} (no summary line: did it run anything?)`);
}
console.log(`\n${failed.length ? `FAILED: ${failed.join(', ')}` : 'all green'} (${Math.round((Date.now() - t0) / 1000)} s)`);
process.exit(failed.length ? 1 : 0);
