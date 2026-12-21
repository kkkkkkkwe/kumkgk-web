import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createECDH, randomBytes } from 'node:crypto';
import { clientIp, consumeLocalLimit, isSameOrigin, readBody } from '../server/requestSecurity.js';
import { validPushEndpoint, validateSubscription } from '../server/pushSecurity.js';
import { equalFilter } from '../server/supabase.js';
import { getTeacherSession, sessionCookie, verifyTeacherCode } from '../server/teacherAuth.js';
import { TEACHER_ACCOUNTS } from '../src/teacherAccounts.js';
import { getSchedule, parseScheduleHtml } from '../server/scheduleService.js';
import auth from '../api/teacher-auth.js';
import subscribe from '../api/push-subscribe.js';
import announcement from '../api/teacher-announcement.js';
import schedule from '../api/schedule.js';

const teacher = TEACHER_ACCOUNTS[0];
const code = randomBytes(18).toString('base64url');
process.env.TEACHER_AUTH_SECRET = randomBytes(32).toString('hex');
process.env.TEACHER_CODES_JSON = JSON.stringify({ [teacher]: code });
process.env.SUPABASE_URL = 'https://storage.example.test';
process.env.SUPABASE_SECRET_KEY = 'test-secret';
delete process.env.VERCEL;
delete process.env.NODE_ENV;

const same = { method: 'POST', headers: { host: 'localhost:3000', origin: 'http://localhost:3000', 'content-type': 'application/json' }, socket: { remoteAddress: '127.0.0.1' } };
function response() {
  const result = { statusCode: 0, body: undefined as unknown, headers: {} as Record<string, string> };
  return { result, res: { setHeader: (k: string, v: string) => { result.headers[k] = v; }, status: (s: number) => ({
    json: (body: unknown) => { result.statusCode = s; result.body = body; }, end: () => { result.statusCode = s; },
  }) } };
}
const fixture = '<html><body>Расписание на 18 декабря 2026 г.<table><tr><th>Группа</th><th>1 пара</th></tr><tr><td>время</td><td>08:30–10:05</td></tr><tr><td>1ТОР-23</td><td>Механика<br>' + teacher + '<br>ауд. 101</td></tr></table></body></html>';

test('Reject cross-origin, absent origin, different scheme and non-JSON writes', () => {
  assert.equal(isSameOrigin(same), true);
  assert.equal(isSameOrigin({ ...same, headers: { ...same.headers, origin: 'http://other.test', 'x-forwarded-host': 'other.test' } }), false);
  assert.equal(isSameOrigin({ ...same, headers: { ...same.headers, origin: 'https://localhost:3000' } }), false);
  assert.equal(isSameOrigin({ ...same, headers: { ...same.headers, origin: '' } }), false);
  assert.equal(isSameOrigin({ ...same, headers: { ...same.headers, 'content-type': 'text/plain' } }), false);
  assert.equal(isSameOrigin({ ...same, headers: { ...same.headers, 'sec-fetch-site': 'cross-site' } }), false);
});
test('Ignore user-supplied forwarding headers outside Vercel', () => {
  assert.equal(clientIp({ ...same, headers: { ...same.headers, 'x-forwarded-for': '203.0.113.1' } }), '127.0.0.1');
});
test('Bound request body and rate limits', () => {
  assert.equal(readBody('{"action":"login"}')?.action, 'login');
  assert.equal(readBody('{"input":"' + 'a'.repeat(17000) + '"}'), null);
  assert.equal(readBody([]), null);
  assert.equal(consumeLocalLimit('unit', 2, 60), true);
  assert.equal(consumeLocalLimit('unit', 2, 60), true);
  assert.equal(consumeLocalLimit('unit', 2, 60), false);
});
test('Only recognized HTTPS push providers and real subscription keys', () => {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  const sub = { endpoint: 'https://fcm.googleapis.com/fcm/send/testing', keys: { auth: randomBytes(16).toString('base64url'), p256dh: ecdh.getPublicKey().toString('base64url') } };
  assert.ok(validateSubscription(sub));
  for (const endpoint of ['http://fcm.googleapis.com/x', 'https://localhost/x', 'https://127.0.0.1/x', 'https://fcm.googleapis.com.evil.test/x', 'https://fcm.googleapis.com:444/x', 'https://user@fcm.googleapis.com/x', 'https://fcm.googleapis.com/x#fragment']) {
    assert.equal(validPushEndpoint(endpoint), false);
    assert.equal(validateSubscription({ ...sub, endpoint }), null);
  }
  assert.equal(validateSubscription({ ...sub, keys: { ...sub.keys, p256dh: Buffer.alloc(65, 4).toString('base64url') } }), null);
  assert.equal(validateSubscription({ ...sub, keys: { ...sub.keys, auth: 'short' } }), null);
  assert.equal(validateSubscription({ ...sub, expirationTime: 1 }), null);
});
test('PostgREST filter escaping and cookie flags', () => {
  assert.equal(equalFilter('a"b'), 'eq."a\\"b"');
  assert.match(sessionCookie('token', true), /HttpOnly; SameSite=Strict; Secure/);
  assert.equal(verifyTeacherCode(teacher, code), true);
  assert.equal(verifyTeacherCode(teacher, 'wrong'), false);
});
test('Schedule parser handles table, line breaks and rejects prototype-like groups', () => {
  const parsed = parseScheduleHtml(fixture);
  assert.equal(parsed.dateIso, '2026-12-18');
  assert.equal(parsed.groups['1ТОР-23'][0].title, 'Механика');
  assert.equal(parsed.groups['1ТОР-23'][0].room, 'Ауд. 101');
  assert.equal(Object.getPrototypeOf(parsed.groups), null);
});
test('Anonymous and cross-origin teacher requests fail before contacting the database', async () => {
  const orig = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error('Unexpected request'); };
  try {
    let r = response();
    await announcement({ ...same, body: { group: '1ТОР-23', pairNumber: 1, message: 'Test' } }, r.res);
    assert.equal(r.result.statusCode, 401);
    r = response();
    await auth({ ...same, headers: { ...same.headers, origin: 'http://external.test' }, body: { action: 'login', teacher, code } }, r.res);
    assert.equal(r.result.statusCode, 403);
    r = response();
    await subscribe({ ...same, body: { group: '1ТОР-23', subscription: { endpoint: 'https://localhost/test' } } }, r.res);
    assert.equal(r.result.statusCode, 400);
  } finally { globalThis.fetch = orig; }
});
test('Session creation, code rotation and logout invalidate an earlier token; rate limiter fails closed', async () => {
  const orig = globalThis.fetch;
  let row: { token_hash: string; teacher: string; code_version: string; expires_at: string } | null = null;
  let limit = true;
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith('/rpc/kgk_consume_limit')) return Response.json(limit);
    if (url.pathname.endsWith('/kgk_teacher_sessions')) {
      if (init?.method === 'POST') { row = JSON.parse(String(init.body)); return new Response(null, { status: 201 }); }
      if (init?.method === 'DELETE') { row = null; return new Response(null, { status: 204 }); }
      return Response.json(row && url.searchParams.get('token_hash') === equalFilter(row.token_hash) ? [row] : []);
    }
    throw new Error('Unexpected request');
  };
  try {
    let r = response();
    await auth({ ...same, body: { action: 'login', teacher, code } }, r.res);
    assert.equal(r.result.statusCode, 200);
    const cookie = r.result.headers['Set-Cookie'].split(';')[0];
    const request = { ...same, headers: { ...same.headers, cookie } };
    assert.equal((await getTeacherSession(request))?.teacher, teacher);
    assert.equal(await getTeacherSession({ ...request, headers: { ...request.headers, cookie: cookie + 'a' } }), null);
    process.env.TEACHER_CODES_JSON = JSON.stringify({ [teacher]: randomBytes(18).toString('base64url') });
    assert.equal(await getTeacherSession(request), null);
    process.env.TEACHER_CODES_JSON = JSON.stringify({ [teacher]: code });
    r = response();
    await auth({ ...request, body: { action: 'logout' } }, r.res);
    assert.equal(r.result.statusCode, 200);
    assert.equal(await getTeacherSession(request), null);
    limit = false;
    r = response();
    await auth({ ...same, body: { action: 'login', teacher, code } }, r.res);
    assert.equal(r.result.statusCode, 429);
    globalThis.fetch = async () => { throw new Error('private storage detail'); };
    r = response();
    await auth({ ...same, body: { action: 'login', teacher, code } }, r.res);
    assert.equal(r.result.statusCode, 503);
    assert.doesNotMatch(JSON.stringify(r.result.body), /private storage detail/);
  } finally { globalThis.fetch = orig; }
});
test('Concurrent schedule requests share one upstream fetch; API handles HEAD', async () => {
  const orig = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async (input) => {
    if(String(input).endsWith('/raspisanie-sessii'))return new Response('Not published',{status:404});
    assert.equal(String(input), 'https://kumgk.ru/raspisanie-zanyatij');
    calls++;
    return new Response(fixture, { headers: { 'content-type': 'text/html' } });
  };
  try {
    await Promise.all([getSchedule(), getSchedule(), getSchedule()]);
    assert.equal(calls, 1);
    const r = response();
    await schedule({ method: 'HEAD', headers: {}, socket: same.socket }, r.res);
    assert.equal(r.result.statusCode, 200);
    assert.equal(r.result.body, undefined);
  } finally { globalThis.fetch = orig; }
});
