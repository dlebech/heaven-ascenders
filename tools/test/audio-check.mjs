// Audio smoke check: loads src/audio.js in headless Chrome with a real (muted) AudioContext,
// instruments every AudioParam method to reject NaN / negative / non-finite values, then
// hammers every sfx.* and setMusicLevel(0/1/2). Usage: node tools/test/audio-check.mjs
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const src = fs.readFileSync(path.join(root, 'src/audio.js'), 'utf8');

const browser = await chromium.launch({
  executablePath: process.env.CHROME || '/usr/bin/google-chrome',
  args: ['--mute-audio', '--autoplay-policy=no-user-gesture-required'],
});
const page = await browser.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
await page.route('http://audio.test/**', (r) => {
  const u = new URL(r.request().url());
  if (u.pathname === '/audio.js') return r.fulfill({ contentType: 'text/javascript', body: src });
  return r.fulfill({ contentType: 'text/html', body: '<!doctype html><title>audio</title>' });
});
await page.goto('http://audio.test/');

const result = await page.evaluate(async () => {
  const bad = [];
  let paramCalls = 0;
  // ---- instrument AudioParam
  const P = AudioParam.prototype;
  for (const m of ['setValueAtTime', 'linearRampToValueAtTime', 'exponentialRampToValueAtTime', 'setTargetAtTime', 'cancelScheduledValues']) {
    const orig = P[m];
    P[m] = function (...a) {
      paramCalls++;
      a.forEach((x, i) => {
        if (typeof x !== 'number' || !Number.isFinite(x)) bad.push(`${m} arg${i}=${x}`);
        else if (i > 0 && x < 0) bad.push(`${m} time arg${i}=${x}`);
        else if (m === 'exponentialRampToValueAtTime' && i === 0 && x <= 0) bad.push(`${m} value=${x}`);
      });
      return orig.apply(this, a);
    };
  }
  const desc = Object.getOwnPropertyDescriptor(P, 'value');
  Object.defineProperty(P, 'value', {
    get: desc.get,
    set(x) { if (!Number.isFinite(x)) bad.push(`value=${x}`); desc.set.call(this, x); },
  });
  // count live source nodes to check the voice cap
  let live = 0, peak = 0;
  for (const C of [OscillatorNode, AudioBufferSourceNode]) {
    const start = C.prototype.start;
    C.prototype.start = function (...a) {
      live++; peak = Math.max(peak, live);
      this.addEventListener('ended', () => live--);
      return start.apply(this, a);
    };
  }

  const A = await import('http://audio.test/audio.js');
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const exports = Object.keys(A).sort();

  // calls before init must be harmless; level remembered
  A.setMusicLevel(1);
  A.sfx.shot(1); A.sfx.giggle(1);
  A.initAudio();
  A.initAudio();
  await wait(300);

  const names = Object.keys(A.sfx).sort();
  const sfxErrors = [];
  const weird = [undefined, 0, 1, 0.5, 2, -1, NaN, Infinity];
  for (const n of names) {
    for (const v of weird) {
      try { n === 'boom' ? (A.sfx.boom(v, true), A.sfx.boom(v, false)) : n === 'beamCharge' ? A.sfx.beamCharge(v, NaN) : A.sfx[n](v); }
      catch (e) { sfxErrors.push(`${n}(${v}): ${e.message}`); }
      await wait(30);
    }
  }
  // flood: 16 cherubs + 4 rifles for a second
  for (let i = 0; i < 60; i++) {
    for (let k = 0; k < 16; k++) A.sfx.giggle(Math.random());
    for (let k = 0; k < 4; k++) A.sfx.shot(1);
    A.sfx.step(1); A.sfx.hit(0.8);
    await wait(16);
  }
  const peakDuringFlood = peak;
  // music level churn: repeated calls must not stack schedulers
  for (let r = 0; r < 3; r++) for (const l of [0, 1, 2, 2, 1, 0, 2]) { A.setMusicLevel(l); await wait(120); }
  A.setMusicLevel(2); await wait(1500);
  const liveL2 = live;
  A.setMusicLevel(0); await wait(5000);
  const liveL0 = live;
  A.setMuted(true); A.setMuted(false);
  return { exports, names, bad: bad.slice(0, 20), badCount: bad.length, sfxErrors, paramCalls, peakDuringFlood, liveL2, liveL0, muted: A.isMuted() };
});

await browser.close();
console.log(JSON.stringify(result, null, 1));
const fails = [];
if (errors.length) fails.push(...errors);
if (result.badCount) fails.push(`${result.badCount} bad AudioParam values`);
if (result.sfxErrors.length) fails.push(...result.sfxErrors);
for (const n of ['giggle', 'squeal', 'hiss', 'roar', 'step', 'hum', 'drink', 'flaskDone', 'shot', 'hit', 'boom', 'impact', 'thud', 'pop', 'charge'])
  if (!result.names.includes(n)) fails.push(`missing sfx.${n}`);
for (const e of ['initAudio', 'sfx', 'setMuted', 'isMuted', 'setMusicLevel'])
  if (!result.exports.includes(e)) fails.push(`missing export ${e}`);
if (result.liveL0 > 60) fails.push(`too many live nodes at level 0 (${result.liveL0}) — schedulers stacking?`);
if (fails.length) { console.error('FAIL\n' + fails.join('\n')); process.exit(1); }
console.log('OK');
