/* Unit tests for the submit gate — run: node scripts/test-ratelimit.js
 *
 * Uses a fake clock, so the 10-minute, 24-hour and 15-second windows are
 * exercised end-to-end without waiting for real time to pass.
 * Companion to scripts/test-api.js (which covers the HTTP layer live).
 */

import { SubmitGate } from '../server/ratelimit.js';
import { faDigits, faDuration } from '../server/util.js';

let pass = 0, fail = 0;
function check(name, cond, extra = '') {
  if (cond) { pass++; console.log(`  ok   ${name}`); }
  else { fail++; console.log(`  FAIL ${name} ${extra}`); }
}

/* fake clock */
let now = 1_700_000_000_000;
const clock = () => now;
const advance = (ms) => { now += ms; };
const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;

console.log('— short window: 3 per 10 minutes —');
{
  const g = new SubmitGate({ now: clock });
  const ip = 'ip-a';
  for (let i = 1; i <= 3; i++) {
    check(`post ${i} allowed`, g.peek(ip).allowed === true, JSON.stringify(g.peek(ip)));
    g.record(ip);
    advance(16_000); // a real client waits out the 15 s cooldown
  }
  const r = g.peek(ip);
  check('4th post blocked', r.allowed === false && r.scope === 'short', JSON.stringify(r));
  check('retryAfter within the window', r.retryAfter >= 1 && r.retryAfter <= 600, String(r.retryAfter));
}

console.log('— window release after 10 minutes —');
{
  const g = new SubmitGate({ now: clock });
  const ip = 'ip-b';
  g.record(ip); g.record(ip); g.record(ip);
  check('full window blocks', g.peek(ip).allowed === false);
  advance(10 * MIN + 1000);
  check('released after 10 min', g.peek(ip).allowed === true, JSON.stringify(g.peek(ip)));
}

console.log('— cooldown: 15 s between posts —');
{
  const g = new SubmitGate({ now: clock });
  const ip = 'ip-c';
  g.record(ip);
  let r = g.peek(ip);
  check('immediately after a post → cooldown', r.allowed === false && r.scope === 'cooldown', JSON.stringify(r));
  check('cooldown shows remaining seconds', r.retryAfter >= 1 && r.retryAfter <= 15, String(r.retryAfter));
  advance(14_000);
  check('still cooling at 14 s', g.peek(ip).allowed === false && g.peek(ip).scope === 'cooldown');
  advance(2_000);
  check('released after 15 s', g.peek(ip).allowed === true, JSON.stringify(g.peek(ip)));
}

console.log('— daily window: 10 per 24 hours —');
{
  const g = new SubmitGate({ now: clock });
  const ip = 'ip-d';
  const start = now;
  for (let i = 0; i < 10; i++) {
    now = start + i * 11 * MIN; // spaced past cooldown & the 10-min window
    g.record(ip);
  }
  now = start + 9 * 11 * MIN + 1000; // just after the 10th post
  const r = g.peek(ip);
  check('11th post blocked by the daily window', r.allowed === false && r.scope === 'daily', JSON.stringify(r));
  check('daily retryAfter is hours away', r.retryAfter > 3600, String(r.retryAfter));
  check('daily copy is Persian', faDuration(r.retryAfter).includes('ساعت'), faDuration(r.retryAfter));
  now = start + DAY + 2000;
  check('released after 24 h', g.peek(ip).allowed === true, JSON.stringify(g.peek(ip)));
}

console.log('— peek never consumes quota —');
{
  const g = new SubmitGate({ now: clock });
  const ip = 'ip-e';
  g.record(ip);
  advance(16_000); // past the cooldown, so only the short window can answer
  for (let i = 0; i < 100; i++) g.peek(ip);
  check('100 peeks leave the slot count at 1', g.peek(ip).allowed === true, JSON.stringify(g.peek(ip)));
}

console.log('— limits are per IP —');
{
  const g = new SubmitGate({ now: clock });
  g.record('ip-f'); g.record('ip-f'); g.record('ip-f');
  check('ip-f is full', g.peek('ip-f').allowed === false);
  check('ip-g untouched', g.peek('ip-g').allowed === true);
}

console.log('— Persian time helpers —');
{
  check('faDigits', faDigits(45) === '۴۵', faDigits(45));
  check('faDuration seconds', faDuration(45) === '۴۵ ثانیه', faDuration(45));
  check('faDuration minutes+seconds', faDuration(450) === '۷ دقیقه و ۳۰ ثانیه', faDuration(450));
  check('faDuration hours', faDuration(12600) === '۳ ساعت و ۳۰ دقیقه', faDuration(12600));
  check('faDuration days', faDuration(90000) === '۱ روز و ۱ ساعت', faDuration(90000));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
