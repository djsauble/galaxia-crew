// Every mission template completed by the bot crew (30 §7): runTemplate, --quick (npm test), --full, sweep.
// Phase 0 placeholder: there are no templates yet. Phase 3 writes the templates and this harness.
// tests/run.mjs needs a line starting with "missions" on stdout, or it counts the run as failed.
import { MISSIONS } from '../src/sim/missiondata.js';
import { isMain } from './lib/cli.mjs';

export function runTemplate() {
  throw new Error('runTemplate arrives in phase 3');
}

if (isMain(import.meta.url)) {
  const mode = process.argv[2] || '--quick';
  console.log(`missions ${mode}: ${Object.keys(MISSIONS).length} templates, nothing to run until phase 3`);
}
