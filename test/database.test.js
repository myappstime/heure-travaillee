import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';

const admin = '11111111-0000-4000-8000-000000000001';
const alice = '11111111-0000-4000-8000-000000000002';
const bob = '11111111-0000-4000-8000-000000000003';
const fresh = '11111111-0000-4000-8000-000000000004';
const thread = '22222222-0000-4000-8000-000000000001';
const direct = '22222222-0000-4000-8000-000000000002';
const failed = '22222222-0000-4000-8000-000000000003';
const message = '33333333-0000-4000-8000-000000000001';
const second = '33333333-0000-4000-8000-000000000002';

test('la migration conserve les lignes et applique les permissions, notifications et révisions', async t => {
  const db = await PGlite.create();
  t.after(() => db.close());
  const fixture = await readFile(new URL('./database-fixture.sql', import.meta.url), 'utf8');
  const migration = await readFile(new URL('../supabase/migrations/20261213143011_version_1_multi_utilisateur.sql', import.meta.url), 'utf8');
  const rows = async (q, params) => (await db.query(q, params)).rows;
  const count = async (table) => (await rows('select count(*)::int as n from public.' + table))[0].n;
  const login = async (id, role = 'authenticated') => {
    await db.exec('reset role');
    await rows("select set_config('request.jwt.claim.sub', $1, false)", [id]);
    await db.exec('set role ' + role);
  };
  const open = (actor, id, firstMessage, category, body, member = null) => rows(
    "select public.ht_open_request($1, $2, $3, 'Objet', $4, $5, $6)",
    [actor, id, firstMessage, category, body, member]
  );
  const reject = promise => assert.rejects(promise, error => ['42501', '23514'].includes(error.code));

  await db.exec(fixture);
  await rows("insert into auth.users (id,email,email_confirmed_at) values ($1,'tm--13@msn.com',now()),($2,'alice@example.com',now())", [admin, alice]);
  await rows('insert into public.ht_admin (user_id) values ($1)', [admin]);
  await rows("insert into public.ht_data (user_id,payload) values ($1,'{\"entries\":{\"2026-12-01\":{\"note\":\"ancien\"}},\"settings\":{}}')", [alice]);
  await db.exec(migration);
  assert.equal(await count('ht_members'), 2);
  assert.equal((await rows('select payload from public.ht_data'))[0].payload.entries['2026-12-01'].note, 'ancien');

  await rows("insert into auth.users (id,email,email_confirmed_at) values ($1,'bob@example.com',now()),($2,'fresh@example.com',null)", [bob, fresh]);

  await login('', 'anon');
  for (const table of ['ht_admin', 'ht_data', 'ht_data_backups', 'ht_members', 'ht_requests', 'ht_messages', 'ht_notifications']) {
    await reject(count(table));
  }
  await reject(open(alice, thread, message, 'bug', 'description'));

  await login(fresh);
  assert.equal(await count('ht_data'), 0);
  await reject(rows("insert into public.ht_data(payload) values ('{}')"));
  await reject(open(fresh, failed, second, 'bug', 'description'));

  await login(alice);
  const initial = (await rows('select revision,payload from public.ht_data'))[0];
  assert.equal(Number(initial.revision), 1);
  assert.equal((await rows("update public.ht_data set payload=payload || '{\"synced\":true}' where revision=1 returning revision"))[0].revision, 2);
  assert.equal((await rows("update public.ht_data set payload='{}' where revision=1 returning revision")).length, 0);
  await reject(rows("update public.ht_data set revision=1"));
  await reject(rows("delete from public.ht_data"));
  await reject(rows("insert into public.ht_data(user_id,payload) values ($1,'{}')", [bob]));
  await reject(rows("insert into public.ht_data_backups(user_id,payload) values ($1,'{}')", [bob]));
  await rows("insert into public.ht_data_backups(payload) values ('{}')");
  assert.equal((await rows('update public.ht_members set suspended=true returning user_id')).length, 0);
  await reject(open(bob, failed, second, 'request', 'acteur différent'));
  await reject(open(alice, failed, second, 'request', '   '));
  assert.equal(await count('ht_requests'), 0);
  await open(alice, thread, message, 'bug', 'Description du bug');
  assert.equal(await count('ht_requests'), 1);
  assert.equal(await count('ht_messages'), 1);
  assert.equal((await rows("update public.ht_requests set status='closed' returning id")).length, 0);
  await reject(rows('insert into public.ht_messages (request_id,sender_id,body) values ($1,$2,$3)', [thread, admin, 'identité usurpée']));
  assert.equal(await count('ht_notifications'), 0);

  await login(bob);
  for (const table of ['ht_admin', 'ht_data', 'ht_data_backups', 'ht_requests', 'ht_messages', 'ht_notifications']) {
    assert.equal(await count(table), 0);
  }
  assert.equal(await count('ht_members'), 1);
  await reject(rows('insert into public.ht_messages (request_id,body) values ($1,$2)', [thread, 'hors conversation']));
  assert.equal((await rows('update public.ht_notifications set read_at=now() returning id')).length, 0);

  await login(admin);
  assert.equal(await count('ht_admin'), 1);
  assert.equal(await count('ht_data'), 0);
  assert.equal(await count('ht_data_backups'), 0);
  assert.equal(await count('ht_members'), 4);
  assert.equal(await count('ht_requests'), 1);
  assert.equal(await count('ht_messages'), 1);
  assert.deepEqual((await rows('select kind from public.ht_notifications order by id')).map(n => n.kind),
    ['signup', 'signup', 'request']);
  await rows("update public.ht_requests set status='in_progress' where id=$1", [thread]);
  await rows('insert into public.ht_messages (request_id,body) values ($1,$2)', [thread, 'Réponse de l’administration']);
  await open(admin, direct, second, 'message', 'Bonjour', bob);
  await reject(rows("update public.ht_requests set user_id=$1", [bob]));
  await rows('update public.ht_members set suspended=true where user_id=$1', [bob]);
  assert.equal((await rows('update public.ht_members set suspended=true where user_id=$1 returning user_id', [admin])).length, 0);

  await login(bob);
  assert.equal(await count('ht_requests'), 0);
  assert.equal(await count('ht_messages'), 0);
  await reject(rows("insert into public.ht_data(payload) values ('{}')"));
  assert.deepEqual(await rows('select kind from public.ht_notifications'), [{ kind: 'reply' }]);

  await login(alice);
  assert.equal(await count('ht_requests'), 1);
  assert.equal(await count('ht_messages'), 2);
  assert.deepEqual(await rows('select kind from public.ht_notifications'), [{ kind: 'reply' }]);
  assert.equal((await rows('update public.ht_notifications set read_at=now() returning id')).length, 1);
  assert.equal((await rows('select id from public.ht_notifications where read_at is null')).length, 0);

  await login(admin);
  await rows("update public.ht_requests set status='closed' where id=$1", [thread]);
  await login(alice);
  await reject(rows('insert into public.ht_messages (request_id,body) values ($1,$2)', [thread, 'Conversation déjà fermée']));
});

test('les cadeaux Premium et les vidéos confirmées respectent les droits et les doublons', async t => {
  const db = await PGlite.create();
  t.after(() => db.close());
  const query = async (sql, params) => (await db.query(sql, params)).rows[0];
  const login = async (role, user = '') => {
    await db.exec('reset role');
    await query("select set_config('request.jwt.claim.sub', $1, false)", [user]);
    await db.exec('set role ' + role);
  };
  await db.exec(await readFile(new URL('./database-fixture.sql', import.meta.url), 'utf8'));
  await query("insert into auth.users (id,email,email_confirmed_at) values ($1,'tm--13@msn.com',now()),($2,'alice@example.com',now()),($3,'bob@example.com',now())", [admin, alice, bob]);
  await query('insert into public.ht_admin (user_id) values ($1)', [admin]);
  await db.exec(await readFile(new URL('../supabase/migrations/20261213143011_version_1_multi_utilisateur.sql', import.meta.url), 'utf8'));
  await db.exec('create role service_role bypassrls');
  await db.exec(await readFile(new URL('../supabase/migrations/20261215200243_publicites_acces_premium.sql', import.meta.url), 'utf8'));
  await db.exec(await readFile(new URL('../supabase/migrations/20261215201304_compteur_premium_prive.sql', import.meta.url), 'utf8'));
  await db.exec(await readFile(new URL('../supabase/migrations/20261216222149_cadeaux_premium_duree_personnalisee.sql', import.meta.url), 'utf8'));
  await db.exec(await readFile(new URL('../supabase/migrations/20261217062434_gestion_jours_premium.sql', import.meta.url), 'utf8'));

  await login('anon');
  await assert.rejects(query('select public.ht_remove_premium_days($1,7)', [bob]), { code: '42501' });
  await assert.rejects(query("select public.ht_credit_premium_video($1,'fake')", [alice]), { code: '42501' });
  await login('authenticated', alice);
  await assert.rejects(query("select public.ht_credit_premium_video($1,'fake')", [alice]), { code: '42501' });
  await assert.rejects(query('select public.ht_offer_premium_month($1)', [alice]), { code: '42501' });
  await assert.rejects(query('select * from public.ht_member_premium_status(array[$1]::uuid[])', [bob]), { code: '42501' });
  await assert.rejects(query('select public.ht_remove_premium_days($1,7)', [bob]), { code: '42501' });
  assert.equal(await query('update public.ht_ad_settings set ads_enabled=true returning ads_enabled'), undefined);
  await assert.rejects(query('insert into public.ht_premium(user_id, premium_until) values ($1,now())', [alice]), { code: '42501' });

  await login('service_role');
  const credit = (member, event) => query('select public.ht_credit_premium_video($1,$2) as accepted', [member, event]);
  assert.deepEqual(await credit(alice, 'disabled'), { accepted: false });
  await login('authenticated', admin);
  assert.deepEqual(await query('update public.ht_ad_settings set ads_enabled=true returning ads_enabled'), { ads_enabled: true });
  const firstGift = await query('select public.ht_offer_premium_month($1) as expires', [bob]);
  const secondGift = await query('select public.ht_offer_premium_month($1) as expires', [bob]);
  assert.ok(+secondGift.expires > +firstGift.expires);
  const status = await query('select * from public.ht_member_premium_status(array[$1]::uuid[])', [bob]);
  assert.deepEqual(status, { user_id: bob, premium_until: secondGift.expires });
  await assert.rejects(query('select public.ht_remove_premium_days($1,31)', [bob]), { code: '22023' });
  const reduced = await query('select public.ht_remove_premium_days($1,7) as expires', [bob]);
  assert.equal(+reduced.expires, +secondGift.expires - 7 * 86400000);

  await login('service_role');
  for (let view = 1; view < 15; view++) assert.deepEqual(await credit(alice, 'view-' + view), { accepted: true });
  assert.deepEqual(await credit(alice, 'view-1'), { accepted: false });
  assert.deepEqual(await query('select premium_until, confirmed_videos from public.ht_premium where user_id=$1', [alice]),
    { premium_until: null, confirmed_videos: 14 });
  await login('authenticated', admin);
  assert.equal(await query('select confirmed_videos from public.ht_premium where user_id=$1', [alice]), undefined);
  assert.equal(await query('select confirmed_videos from public.ht_premium where user_id=$1', [bob]), undefined);
  await assert.rejects(query('update public.ht_premium set premium_until=now() where user_id=$1', [alice]), { code: '42501' });
  await login('authenticated', alice);
  assert.deepEqual(await query('select confirmed_videos from public.ht_premium where user_id=$1', [alice]), { confirmed_videos: 14 });
  assert.equal(await query('select confirmed_videos from public.ht_premium where user_id=$1', [bob]), undefined);
  await login('service_role');
  assert.deepEqual(await credit(alice, 'view-15'), { accepted: true });
  assert.deepEqual(await credit(alice, 'view-16'), { accepted: false });

  await login('authenticated', alice);
  assert.equal(await query('select premium_until from public.ht_premium where user_id=$1', [bob]), undefined);
  assert.deepEqual(await query('select premium_until > now() as live, confirmed_videos from public.ht_premium where user_id=$1', [alice]),
    { live: true, confirmed_videos: 0 });
  await login('authenticated', admin);
  await query('select public.ht_remove_premium_days($1,30)', [alice]);
  await query('select public.ht_remove_premium_days($1,30)', [alice]);
  assert.deepEqual(await query('select premium_until > now() as live from public.ht_member_premium_status(array[$1]::uuid[])', [alice]), { live: false });
  await login('authenticated', alice);
  assert.deepEqual(await query('select confirmed_videos from public.ht_premium where user_id=$1', [alice]), { confirmed_videos: 0 });
  await assert.rejects(query('update public.ht_premium set premium_until=null where user_id=$1 returning user_id', [alice]), { code: '42501' });
});
