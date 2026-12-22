// Tiny test harness: test(name, fn) and skip(name) register tests; they run in order once the file has
// loaded (async fns are awaited). A failure is reported and the file carries on; the exit code is 1 if any failed.
// Assertions are node:assert/strict, re-exported (import { test, assert } or { test, equal, ok, ... }).
import { basename } from 'node:path';

export { default as assert } from 'node:assert/strict';
export * from 'node:assert/strict';

export const FULL = process.argv.includes('--full'); // tests/run.mjs --full passes this through

const tests = [];
const t0 = performance.now();
let scheduled = false;

export function test(name, fn) { tests.push({ name, fn }); schedule(); }
export function skip(name) { tests.push({ name, skip: true }); schedule(); }

function schedule() {
  if (!scheduled) { scheduled = true; setImmediate(runAll); }
}

const ms = (since) => `${Math.round(performance.now() - since)} ms`;

async function runAll() {
  let pass = 0, fail = 0, skipped = 0;
  for (const t of tests) {
    if (t.skip) { skipped++; console.log(`skip  ${t.name}`); continue; }
    const s = performance.now();
    try {
      await t.fn();
      pass++;
      console.log(`ok    ${t.name} (${ms(s)})`);
    } catch (e) {
      fail++;
      console.log(`FAIL  ${t.name} (${ms(s)})\n${String((e && e.stack) || e).replace(/^/gm, '      ')}`);
    }
  }
  console.log(`\n${basename(process.argv[1] || 'tests')}: ${pass} passed, ${fail} failed, ${skipped} skipped (${ms(t0)})`);
  if (fail) process.exitCode = 1;
}
