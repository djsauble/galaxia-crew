#!/usr/bin/env node
// Headless-Chrome driver for Galaxia Crew (no dependencies; talks CDP over Node's built-in WebSocket).
//
// Usage:
//   node shot.mjs '<url>' '<steps-json>' [--size 1280x720]
//
// steps-json is a JSON array run in order. Each step is one of:
//   {"wait": 1500}                      wait real milliseconds (the game keeps running)
//   {"eval": "window.__game.mode"}      evaluate JS in the page, print the JSON result
//   {"shot": "/abs/path/file.png"}      save a PNG screenshot
//   {"key": "Space"}                    tap a key (KeyboardEvent.code, e.g. Space, KeyW, Enter, Escape, ArrowDown)
//   {"down": "KeyW"} / {"up": "KeyW"}   hold / release a key
//   {"mouse": [x, y]}                   move the mouse (CSS px)
//   {"click": [x, y]}                   left click
//   {"pads": 3}                         plug in N fake standard gamepads (indexes 0..N-1); also available as --pads N
//   {"pad": [0, "a"]}                   tap a button on pad 0. Names: a b x y lb rb lt rt back start ls rs up down left right
//   {"padDown": [0, "rt"]} / {"padUp": [0, "rt"]}    hold / release a pad button
//   {"stick": [0, "l", 1, 0]}           set pad 0's left ("l") or right ("r") stick to (x, y); y is +down like the Gamepad API
// Console errors and uncaught exceptions are always printed at the end, all of them (warnings: the first 40);
// exit code 2 if any exception.
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const args = process.argv.slice(2);
const url = args[0];
const steps = JSON.parse(args[1] || '[]');
const sizeArg = args.includes('--size') ? args[args.indexOf('--size') + 1] : '1280x720';
const [W, H] = sizeArg.split('x').map(Number);
if (!url) { console.error('usage: node shot.mjs <url> <steps-json> [--size WxH]'); process.exit(1); }

const profile = mkdtempSync(join(tmpdir(), 'gc-chrome-'));
const chrome = spawn(CHROME, [
  '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--disable-extensions',
  '--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist', '--mute-audio',
  '--autoplay-policy=no-user-gesture-required', '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
  `--window-size=${W},${H}`, '--hide-scrollbars', 'about:blank',
], { stdio: ['ignore', 'ignore', 'pipe'] });

const cleanup = () => { try { chrome.kill('SIGKILL'); } catch { /* gone */ } try { rmSync(profile, { recursive: true, force: true }); } catch { /* busy */ } };
process.on('exit', cleanup);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const wsUrl = await new Promise((resolve, reject) => {
  let buf = '';
  const to = setTimeout(() => reject(new Error('Chrome did not start: ' + buf.slice(-400))), 20000);
  chrome.stderr.on('data', (d) => {
    buf += d;
    const m = buf.match(/DevTools listening on (ws:\/\/\S+)/);
    if (m) { clearTimeout(to); resolve(m[1]); }
  });
});

const ws = new WebSocket(wsUrl);
await new Promise((r, j) => { ws.onopen = r; ws.onerror = () => j(new Error('ws failed')); });
let nextId = 1;
const pending = new Map();
const logs = [], errors = [];
ws.onmessage = (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) {
    const { resolve, reject } = pending.get(msg.id); pending.delete(msg.id);
    if (msg.error) reject(new Error(msg.error.message)); else resolve(msg.result);
    return;
  }
  if (msg.method === 'Runtime.consoleAPICalled') {
    const t = msg.params.type;
    const text = msg.params.args.map((a) => a.value ?? a.description ?? '').join(' ');
    if (t === 'error' || t === 'warning') logs.push(`[console.${t}] ${text}`);
  } else if (msg.method === 'Runtime.exceptionThrown') {
    const d = msg.params.exceptionDetails;
    errors.push(`[exception] ${d.exception?.description || d.text} @ ${d.url || ''}:${d.lineNumber}`);
  } else if (msg.method === 'Log.entryAdded' && msg.params.entry.level === 'error') {
    logs.push(`[log.error] ${msg.params.entry.text} ${msg.params.entry.url || ''}`);
  }
};
const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
  const id = nextId++;
  pending.set(id, { resolve, reject });
  ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
});

const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
const S = (m, p) => send(m, p, sessionId);
await S('Page.enable'); await S('Runtime.enable'); await S('Log.enable');
await S('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false });
await S('Page.addScriptToEvaluateOnNewDocument', { source: `
  window.__pads = [];
  window.__mkPad = (i) => ({ index: i, connected: true, id: 'Fake Pad ' + i, mapping: 'standard', timestamp: 0, axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })), vibrationActuator: null });
  window.__setPads = (n) => { while (window.__pads.length < n) window.__pads.push(window.__mkPad(window.__pads.length)); };
  Object.defineProperty(navigator, 'getGamepads', { value: () => window.__pads, configurable: true });
  window.__setPads(${args.includes('--pads') ? Number(args[args.indexOf('--pads') + 1]) : 0});
` });
await S('Page.navigate', { url });
await sleep(600);

const key = async (type, code) => {
  const named = { Space: ' ', Enter: 'Enter', Escape: 'Escape', Tab: 'Tab', Backspace: 'Backspace' };
  const k = named[code] ?? (code.startsWith('Key') ? code.slice(3).toLowerCase() : code.startsWith('Digit') ? code.slice(5) : code);
  await S('Input.dispatchKeyEvent', { type, code, key: k, windowsVirtualKeyCode: code === 'Enter' ? 13 : code === 'Escape' ? 27 : code === 'Space' ? 32 : 0, text: type === 'keyDown' && k.length === 1 ? k : undefined });
};

const PADBTN = { a: 0, b: 1, x: 2, y: 3, lb: 4, rb: 5, lt: 6, rt: 7, back: 8, start: 9, ls: 10, rs: 11, up: 12, down: 13, left: 14, right: 15 };
const padSet = (i, name, on) => S('Runtime.evaluate', { expression: `(()=>{window.__setPads(${i}+1);const b=window.__pads[${i}].buttons[${PADBTN[name]}];b.pressed=${on};b.value=${on ? 1 : 0};})()` });
for (const st of steps) {
  if (st.wait != null) await sleep(st.wait);
  else if (st.pads != null) await S('Runtime.evaluate', { expression: `window.__setPads(${st.pads})` });
  else if (st.pad) { await padSet(st.pad[0], st.pad[1], true); await sleep(110); await padSet(st.pad[0], st.pad[1], false); await sleep(110); }
  else if (st.padDown) await padSet(st.padDown[0], st.padDown[1], true);
  else if (st.padUp) await padSet(st.padUp[0], st.padUp[1], false);
  else if (st.stick) { const [i, side, x, y] = st.stick; await S('Runtime.evaluate', { expression: `(()=>{window.__setPads(${i}+1);const a=window.__pads[${i}].axes;a[${side === 'r' ? 2 : 0}]=${x};a[${side === 'r' ? 3 : 1}]=${y};})()` }); }
  else if (st.eval != null) {
    const r = await S('Runtime.evaluate', { expression: st.eval, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) console.log('EVAL ERROR:', r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    else console.log('EVAL:', JSON.stringify(r.result.value));
  } else if (st.shot) {
    const r = await S('Page.captureScreenshot', { format: 'png' });
    writeFileSync(st.shot, Buffer.from(r.data, 'base64'));
    console.log('SHOT:', st.shot);
  } else if (st.key) { await key('keyDown', st.key); await sleep(70); await key('keyUp', st.key); await sleep(70); } else if (st.down) await key('keyDown', st.down);
  else if (st.up) await key('keyUp', st.up);
  else if (st.mouse) await S('Input.dispatchMouseEvent', { type: 'mouseMoved', x: st.mouse[0], y: st.mouse[1] });
  else if (st.click) {
    await S('Input.dispatchMouseEvent', { type: 'mousePressed', x: st.click[0], y: st.click[1], button: 'left', clickCount: 1 });
    await sleep(60);
    await S('Input.dispatchMouseEvent', { type: 'mouseReleased', x: st.click[0], y: st.click[1], button: 'left', clickCount: 1 });
  }
}
// Every error-level line is printed (tests/smoke/run.mjs fails on them); only warnings are capped.
const warnings = logs.filter((l) => l.startsWith('[console.warning]'));
for (const l of logs) if (!l.startsWith('[console.warning]')) console.log(l);
for (const l of warnings.slice(0, 40)) console.log(l);
if (warnings.length > 40) console.log(`(${warnings.length - 40} more warnings not shown)`);
for (const e of errors) console.log(e);
console.log(`DONE: ${errors.length} exceptions, ${logs.length} console errors/warnings`);
ws.close();
cleanup();
process.exit(errors.length ? 2 : 0);
