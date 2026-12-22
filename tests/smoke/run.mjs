// Browser smoke: node tests/smoke/run.mjs <phase | all> [scenario-name-filter]
// Serves the repo on a free private port, runs the phase's scenarios through shot.mjs (headless Chrome), and fails on
// any page exception, any console error, or any check that is not true. Screenshots go to tests/smoke/out/<phase>/.
// `all` runs every phase list once (scenarios deduplicated by name, so p5's copy of the ui.mjs runs is the only one),
// then tests/smoke/ui.mjs's Node stage (the swap screen, the title picker and the menus router driven headless).
// { keep: 'name', eval } stores an eval's JSON value across scenarios; { after: (kept) => bool, label } checks
// those values in Node (it fails when a value it needs was not kept, e.g. its scenario was filtered out).
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve } from './serve.mjs';
import { SCENARIOS, allScenarios } from './scenarios.mjs';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const SHOT = fileURLToPath(new URL('./shot.mjs', import.meta.url));
const UI = fileURLToPath(new URL('./ui.mjs', import.meta.url));
const phase = process.argv[2] || 'p0';
const filter = process.argv[3];
const list = phase === 'all' ? allScenarios() : SCENARIOS[phase];
if (!list) { console.error(`unknown phase "${phase}" (known: ${Object.keys(SCENARIOS).join(', ')}, all)`); process.exit(1); }
const OUT = join(ROOT, 'tests/smoke/out', phase);
mkdirSync(OUT, { recursive: true });

function runShot(url, steps, size, pads) {
  const args = [SHOT, url, JSON.stringify(steps), '--size', size];
  if (pads) args.push('--pads', String(pads));
  return runNode(args);
}
function runNode(args) {
  return new Promise((ok) => {
    const child = spawn(process.execPath, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { out += d; });
    child.on('close', (code) => ok({ code, out }));
  });
}

const server = await serve(ROOT);
console.log(`smoke ${phase}: serving the repo at ${server.url}`);
let failed = 0;
const kept = {};
try {
  for (const sc of list) {
    if (filter && !sc.name.includes(filter)) continue;
    const t0 = Date.now();
    const checks = [], after = [];
    const steps = sc.steps.filter((st) => (st.after ? (after.push(st), false) : true)).map((st) => {
      if (st.check != null) { checks.push(st.label || st.check); return { eval: `!!(${st.check})`, check: true }; }
      if (st.shot) return { shot: join(OUT, st.shot) };
      return st;
    });
    const { code, out } = await runShot(server.url + sc.url, steps, sc.size || '1280x720', sc.pads || 0);
    const lines = out.split('\n');
    const evals = lines.filter((l) => l.startsWith('EVAL:') || l.startsWith('EVAL ERROR:'));
    const problems = [];
    let k = 0;
    steps.forEach((st) => {
      if (st.eval == null) return;
      const line = evals.shift() || 'EVAL ERROR: no result';
      if (!st.check) {
        if (line.startsWith('EVAL ERROR')) problems.push(line);
        else if (st.keep) { try { kept[st.keep] = JSON.parse(line.slice(5)); } catch { problems.push(`keep ${st.keep}: ${line}`); } }
        return;
      }
      const label = checks[k++];
      if (line !== 'EVAL: true') problems.push(`check failed: ${label} (${line})`);
    });
    for (const l of lines) if (/^\[(exception|console\.error|log\.error)\]/.test(l)) problems.push(l);
    for (const a of after) {
      let ok = false;
      try { ok = !!a.after(kept); } catch (e) { problems.push(`check threw: ${a.label} (${e.message})`); continue; }
      if (!ok) problems.push(`check failed: ${a.label} (${JSON.stringify(kept)})`);
    }
    if (code !== 0 && !problems.length) problems.push(`shot.mjs exited with ${code}`);
    const ok = !problems.length;
    if (!ok) failed++;
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${sc.name} ${sc.url || '(title)'} (${Math.round((Date.now() - t0) / 1000)} s)`);
    for (const l of lines) if (l.startsWith('EVAL:') || l.startsWith('SHOT:')) console.log(`      ${l}`);
    for (const p of problems) console.log(`      ${p}`);
  }
} finally {
  await server.close();
}
if (phase === 'all' && (!filter || 'logic'.includes(filter))) {
  const t0 = Date.now(), { code, out } = await runNode([UI, '--logic']);
  const ok = code === 0;
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ui.mjs --logic (${Math.round((Date.now() - t0) / 1000)} s)`);
  for (const l of out.split('\n')) if (/^(ok|FAIL) /.test(l) || /^ {6}/.test(l)) console.log(`      ${l.trim()}`);
}
console.log(`\nsmoke ${phase}: ${failed ? `${failed} failed` : 'all passed'}; screenshots in ${OUT}`);
process.exit(failed ? 1 : 0);
