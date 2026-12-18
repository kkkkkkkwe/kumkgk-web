import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

test('Database migration is idempotent and restricts security tables and functions', async () => {
  const db = await PGlite.create();
  try {
    await db.exec('create role anon; create role authenticated; create role service_role bypassrls; grant usage on schema public to service_role;');
    const migration = await readFile(new URL('../supabase-setup.sql', import.meta.url), 'utf8');
    await db.exec(migration);
    await db.exec(migration);
    await db.exec('set role service_role');
    const key = 'a'.repeat(64);
    for (let i=0; i<3; i++) {
      const result = await db.query<{ allowed: boolean }>('select public.kgk_consume_limit($1, 2, 60) as allowed', [key]);
      assert.equal(result.rows[0].allowed, i<2);
    }
    const sub = { endpoint: 'https://fcm.googleapis.com/fcm/send/testing', keys: { auth: 'a', p256dh: 'b' } };
    async function save(s: typeof sub, group: string) {
      return (await db.query<{ ok: boolean }>('select public.kgk_save_subscription($1,$2,$3::jsonb) as ok', [s.endpoint, group, JSON.stringify(s)])).rows[0].ok;
    }
    assert.equal(await save(sub, '1ТОР-23'), true);
    assert.equal(await save({ ...sub, keys: { auth: 'changed', p256dh: 'b' } }, '2ТОР-23'), false);
    assert.equal(await save(sub, '2ТОР-23'), true);
    for (const role of ['anon', 'authenticated']) {
      await db.exec('reset role; set role ' + role);
      await assert.rejects(db.query('select * from public.kgk_teacher_sessions'));
      await assert.rejects(db.query('select * from public.kgk_push_subscriptions'));
      await assert.rejects(db.query('select public.kgk_consume_limit($1,2,60)', [key]));
      await assert.rejects(db.query('select public.kgk_save_subscription($1,$2,$3::jsonb)', [sub.endpoint, '1ТОР-23', JSON.stringify(sub)]));
    }
  } finally { await db.close(); }
});
