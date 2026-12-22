// npm test: every tests/*.test.mjs in name order, then missions.mjs and campaign.mjs (--quick, or --full), then
// missions.mjs --fp (every mission again, in 3D mode).
// Usage: node tests/run.mjs [--full] [name-filter]
// Fails closed: a job passes only if it exits 0 AND prints its summary line with at least one check counted, so a
// harness whose CLI branch silently did nothing (or a test file that registered no tests) is a failure.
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
if (existsSync(join(dir, 'missions.mjs'))) jobs.push(['missions.mjs', ['--fp']]); // every mission once more, flown in 3D mode

// The line each job must print, with at least one check counted. *.test.mjs: the harness summary
// (tests/lib/harness.mjs); the two campaign-scale harnesses print their own tier line.
const SUMMARY = {
  'missions.mjs': /^missions --(?:quick|full)(?: --fp)?: (\d+) passed, (\d+) failed/m,
  'campaign.mjs': /^campaign: (\d+) won, (\d+) failed/m,
};
const summaryOf = (f) => SUMMARY[f] || new RegExp(`^${f.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}: (\\d+) passed, (\\d+) failed`, 'm');
const counted = (f, out) => { const m = summaryOf(f).exec(out); return m ? Number(m[1]) + Number(m[2]) : -1; };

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
const failed = [], times = [];
for (const [f, extra] of jobs) {
  if (filter && !f.includes(filter)) continue;
  console.log(`\n=== ${f} ${extra.join(' ')}`);
  const s = Date.now(), r = await runJob(f, extra), n = counted(f, r.out);
  if (r.code !== 0) failed.push(`${f} (exit ${r.code})`);
  else if (n < 0) failed.push(`${f} (no summary line: did it run anything?)`);
  else if (n === 0) failed.push(`${f} (ran no checks)`);
  times.push(`${f} ${Math.round((Date.now() - s) / 1000)} s`);
}
console.log(`\ntimes: ${times.join(', ')}`);
console.log(`\n${failed.length ? `FAILED: ${failed.join(', ')}` : 'all green'} (${Math.round((Date.now() - t0) / 1000)} s)`);
process.exit(failed.length ? 1 : 0);
