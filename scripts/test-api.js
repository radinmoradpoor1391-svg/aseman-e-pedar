/* End-to-end API smoke test — run: node scripts/test-api.js (server must be up)
 *
 * Credentials come from the environment, never from a file:
 *   ADMIN_PASSWORD        password that MUST work (the current one)
 *   OLD_ADMIN_PASSWORD    password that MUST be rejected (the retired one)
 */

const BASE = process.env.BASE || 'http://127.0.0.1:3000';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';
const OLD_ADMIN_PASSWORD = process.env.OLD_ADMIN_PASSWORD || '';

let csrfCookie = '';
let sessionCookie = '';
let pass = 0, fail = 0;
let lastSubmitAt = 0; // ms of the last *successful* public submission

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function req(method, path, { body, withCsrf = true, withSession = false, headers = {} } = {}) {
  const h = { Accept: 'application/json', ...headers };
  if (body !== undefined) h['Content-Type'] = 'application/json';
  if (withCsrf && csrfCookie) h['X-CSRF-Token'] = csrfCookie;
  const cookies = [];
  if (csrfCookie) cookies.push('sky_csrf=' + csrfCookie);
  if (withSession && sessionCookie) cookies.push('sid=' + sessionCookie);
  if (cookies.length) h.Cookie = cookies.join('; ');

  const res = await fetch(BASE + path, {
    method,
    headers: h,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  const setCookies = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
  for (const c of setCookies) {
    const m = c.match(/^sky_csrf=([^;]+)/);
    if (m) csrfCookie = m[1];
    const s = c.match(/^sid=([^;]+)/);
    if (s && s[1]) sessionCookie = s[1];
  }

  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data, headers: res.headers, text };
}

function check(name, cond, extra = '') {
  if (cond) { pass++; console.log(`  ok   ${name}`); }
  else { fail++; console.log(`  FAIL ${name} ${extra}`); }
}

async function main() {
  console.log('— health & static —');
  let r = await req('GET', '/api/health');
  check('health 200', r.status === 200 && r.data.ok === true);

  r = await req('GET', '/api/sky');
  check('empty sky 200', r.status === 200 && r.data.total === 0 && r.data.stars.length === 0);

  r = await req('GET', '/');
  check('index served', r.status === 200 && r.text.includes('آسمان پدر'));
  check('CSP header', !!r.headers.get('content-security-policy'));
  check('nosniff', r.headers.get('x-content-type-options') === 'nosniff');

  r = await req('GET', '/sw.js');
  check('service worker served', r.status === 200 && r.text.includes('showNotification'));

  r = await req('GET', '/admin');
  check('admin served', r.status === 200 && r.text.includes('ورود مدیر'));

  r = await req('GET', '/nope');
  check('404 page', r.status === 404);

  r = await req('GET', '/../server/config.js');
  check('traversal blocked', r.status === 404 || r.status === 400);

  r = await req('GET', '/sitemap.xml');
  check('sitemap 200', r.status === 200 && r.text.includes('<loc>'));

  console.log('— CSRF protection —');
  const raw = await fetch(BASE + '/api/messages', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: 'x', consent: true }),
  });
  check('POST without csrf 403', raw.status === 403);

  console.log('— submission publishes immediately —');
  await req('GET', '/'); // prime csrf cookie

  r = await req('POST', '/api/messages', {
    body: {
      message: 'بابا، ممنونم که همیشه کنارم بودی. دوستت دارم.',
      nickname: 'سینا', consent: true, hp: '', ts: Date.now() - 10000,
    },
  });
  const firstId = r.data && r.data.id;
  check('valid submit 201 + approved', r.status === 201 && r.data.status === 'approved', JSON.stringify(r.data));
  check('response carries a star', r.data.star && typeof r.data.star.x === 'number' && r.data.star.size > 0);
  lastSubmitAt = Date.now();

  r = await req('GET', '/api/sky');
  check('star is on the sky immediately', r.data.total === 1 && r.data.stars[0].id === firstId, JSON.stringify(r.data.total));

  r = await req('GET', '/api/messages');
  check('message is in the feed immediately', r.data.total === 1 && r.data.items[0].message.includes('بابا'));

  r = await req('POST', '/api/messages', { body: { message: '   ', consent: true, hp: '', ts: Date.now() - 10000 } });
  check('empty message 400', r.status === 400);

  r = await req('POST', '/api/messages', { body: { message: 'x'.repeat(201), consent: true, hp: '', ts: Date.now() - 10000 } });
  check('over-length 400', r.status === 400);

  r = await req('POST', '/api/messages', { body: { message: 'سلام', consent: false, hp: '', ts: Date.now() - 10000 } });
  check('no consent 400', r.status === 400);

  r = await req('POST', '/api/messages', { body: { message: '<script>alert(1)</script>سلام', consent: true, hp: '', ts: Date.now() - 10000 } });
  check('script tag rejected', r.status === 400);

  r = await req('POST', '/api/messages', { body: { message: 'test bot', consent: true, hp: 'bot-site', ts: Date.now() - 10000 } });
  check('honeypot silently accepted', r.status === 201 && r.data.status === 'pending');
  r = await req('GET', '/api/sky');
  check('honeypot message never published', r.data.total === 1);

  r = await req('POST', '/api/messages', { body: { message: 'test fast', consent: true, hp: '', ts: Date.now() } });
  check('too-fast rejected', r.status === 429);

  console.log('— read APIs —');
  r = await req('GET', `/api/messages/${firstId}`);
  check('single message by id', r.status === 200 && r.data.nickname === 'سینا');

  r = await req('GET', '/api/messages/999999');
  check('unknown id 404', r.status === 404);

  r = await req('GET', '/api/messages/random');
  check('random message', r.status === 200 && r.data.id === firstId);

  r = await req('GET', '/api/messages?q=بابا');
  check('search hit', r.data.total === 1);
  r = await req('GET', '/api/messages?q=zzzzzz');
  check('search miss', r.data.total === 0);

  console.log('— admin auth —');
  r = await req('POST', '/api/admin/login', { body: { password: 'definitely-wrong' } });
  check('wrong password 401', r.status === 401);

  if (OLD_ADMIN_PASSWORD) {
    r = await req('POST', '/api/admin/login', { body: { password: OLD_ADMIN_PASSWORD } });
    check('retired password rejected', r.status === 401, String(r.status));
  }

  if (!ADMIN_PASSWORD) {
    console.log('  skip remaining admin tests (ADMIN_PASSWORD not set)');
    return finish();
  }

  r = await req('POST', '/api/admin/login', { body: { password: ADMIN_PASSWORD } });
  check('current password 200', r.status === 200 && r.data.ok === true, JSON.stringify(r.data));

  r = await req('GET', '/api/admin/me', { withSession: true });
  check('session works', r.status === 200 && r.data.authenticated === true);

  r = await req('GET', '/api/admin/me');
  check('no session 401', r.status === 401);

  console.log('— moderation —');
  r = await req('GET', '/api/admin/stats', { withSession: true });
  check('stats approved=1', r.status === 200 && r.data.approved === 1, JSON.stringify(r.data));

  r = await req('GET', '/api/admin/messages?status=all', { withSession: true });
  check('all messages listed', r.status === 200 && r.data.total >= 1);

  // reject removes the star from the public sky
  r = await req('POST', `/api/admin/messages/${firstId}/reject`, { body: {}, withSession: true });
  check('reject 200', r.status === 200);
  r = await req('GET', '/api/sky');
  check('star gone after reject', r.data.total === 0, String(r.data.total));
  r = await req('GET', '/api/admin/stats', { withSession: true });
  check('stats rejected=1', r.data.rejected === 1 && r.data.approved === 0, JSON.stringify(r.data));

  // approve brings it back with a star
  r = await req('POST', `/api/admin/messages/${firstId}/approve`, { body: {}, withSession: true });
  check('approve 200 + star', r.status === 200 && typeof r.data.star.x === 'number');
  r = await req('GET', '/api/sky');
  check('star back after approve', r.data.total === 1 && r.data.stars[0].id === firstId);

  console.log('— browser notifications (Web Push) —');
  r = await req('GET', '/api/admin/push/config', { withSession: true });
  let pubOk = false;
  try {
    const raw = Buffer.from(r.data.publicKey, 'base64url');
    pubOk = raw.length === 65 && raw[0] === 0x04;
  } catch { pubOk = false; }
  check('push config returns VAPID public key', r.status === 200 && pubOk, JSON.stringify(r.data));

  r = await req('GET', '/api/admin/push/config');
  check('push config requires session', r.status === 401);

  // a syntactically valid subscription (any well-formed P-256 pair works)
  const fakeSub = {
    endpoint: 'https://push.example.test/subscriptions/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
    keys: {
      p256dh: Buffer.concat([Buffer.from([0x04]), Buffer.alloc(64, 7)]).toString('base64url'),
      auth: Buffer.alloc(16, 9).toString('base64url'),
    },
  };
  r = await req('POST', '/api/admin/push/subscribe', { body: fakeSub, withSession: true });
  check('subscribe 200', r.status === 200 && r.data.subscriptions === 1, JSON.stringify(r.data));

  r = await req('POST', '/api/admin/push/subscribe', {
    body: { ...fakeSub, endpoint: 'https://push.example.test/subscriptions/BBBB', keys: { p256dh: 'AAAA', auth: 'AAAA' } },
    withSession: true,
  });
  check('malformed subscription 400', r.status === 400);

  r = await req('POST', '/api/admin/push/subscribe', {
    body: { ...fakeSub, endpoint: 'http://evil.example.test/x' },
    withSession: true,
  });
  check('insecure endpoint rejected', r.status === 400);

  r = await req('GET', '/api/admin/push/config', { withSession: true });
  check('subscription stored', r.data.subscriptions === 1, String(r.data.subscriptions));

  r = await req('POST', '/api/admin/push/unsubscribe', { body: { endpoint: fakeSub.endpoint }, withSession: true });
  check('unsubscribe 200', r.status === 200 && r.data.subscriptions === 0, JSON.stringify(r.data));

  console.log('— delete removes the star —');
  r = await req('DELETE', `/api/admin/messages/${firstId}`, { withSession: true });
  check('delete 200', r.status === 200);
  r = await req('GET', '/api/sky');
  check('sky empty after delete', r.data.total === 0, String(r.data.total));
  r = await req('GET', '/api/messages');
  check('feed empty after delete', r.data.total === 0);
  r = await req('GET', `/api/admin/messages/${firstId}`);
  check('admin list reflects delete', r.status === 404);

  console.log('— SQL injection attempts —');
  r = await req('GET', "/api/messages?q=' OR 1=1 --");
  check('sqlinject handled', r.status === 200 && typeof r.data.total === 'number');

  console.log('— rate limiting (submit): 3 / 10 min · 10 / day · 15 s cooldown —');
  // invalid requests are rejected before the gate runs — a burst of them
  // must leave every quota slot untouched
  let invalidAll400 = true;
  for (let i = 0; i < 5; i++) {
    const ir = await req('POST', '/api/messages', {
      body: { message: '   ', consent: true, hp: '', ts: Date.now() - 10000 },
    });
    if (ir.status !== 400) invalidAll400 = false;
  }
  check('invalid requests do not consume quota', invalidAll400);

  // wait out the 15 s cooldown measured from the last successful post
  const waitCooldown = async () => {
    const left = lastSubmitAt + 15000 - Date.now();
    if (left > 0) await sleep(left + 60);
  };

  // quota so far: 1 successful post (the publish test above) → two more fit
  await waitCooldown();
  r = await req('POST', '/api/messages', { body: { message: 'پیام دوم سهمیه', consent: true, hp: '', ts: Date.now() - 10000 } });
  check('2nd post allowed after cooldown', r.status === 201, String(r.status));
  lastSubmitAt = Date.now();

  r = await req('POST', '/api/messages', { body: { message: 'پیام خیلی سریع', consent: true, hp: '', ts: Date.now() - 10000 } });
  check('15 s cooldown blocks the next post', r.status === 429 && r.data.scope === 'cooldown', JSON.stringify(r.data));
  check(
    'cooldown error is Persian and shows the remaining time',
    String(r.data.error).includes('۱۵ ثانیه') && Number(r.data.retryAfter) >= 1,
    String(r.data.error)
  );
  check('Retry-After header set', r.headers.get('Retry-After') !== null);

  await waitCooldown();
  r = await req('POST', '/api/messages', { body: { message: 'پیام سوم سهمیه', consent: true, hp: '', ts: Date.now() - 10000 } });
  check('3rd post allowed (3 per 10 min)', r.status === 201, String(r.status));
  lastSubmitAt = Date.now();

  await waitCooldown();
  r = await req('POST', '/api/messages', { body: { message: 'پیام چهارم سهمیه', consent: true, hp: '', ts: Date.now() - 10000 } });
  check('4th post blocked by the 10-min window', r.status === 429 && r.data.scope === 'short', JSON.stringify(r.data));
  check(
    'window error is Persian and shows the remaining time',
    String(r.data.error).includes('کمی آرام‌تر') && Number(r.data.retryAfter) >= 1,
    String(r.data.error)
  );

  // still a perfectly valid body — the answer must stay 429 while full
  r = await req('POST', '/api/messages', { body: { message: 'پیام پنجم سهمیه', consent: true, hp: '', ts: Date.now() - 10000 } });
  check('valid body still blocked while window is full', r.status === 429, String(r.status));

  console.log('  (24-hour window + full release covered by scripts/test-ratelimit.js — fake clock)');

  finish();
}

function finish() {
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
