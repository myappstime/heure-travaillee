import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { chromium, devices, webkit } from 'playwright';
import { SUPABASE_URL } from '../supabase-public.js';

const alice = { email: 'alice@example.com', id: 'alice-id' };
const bob = { email: 'bob@example.com', id: 'bob-id' };
const admin = { email: 'tm--13@msn.com', id: 'admin-id' };
const users = [alice, bob, admin];
const userFor = email => users.find(user => user.email === email);
const enc = value => Buffer.from(JSON.stringify(value)).toString('base64url');

function session(user) {
  return {
    access_token: enc({ alg: 'HS256', typ: 'JWT' }) + '.' + enc({
      sub: user.id, exp: Math.floor(Date.now() / 1000) + 3600, email: user.email
    }) + '.test',
    token_type: 'bearer', refresh_token: 'refresh-' + user.id, expires_in: 3600,
    user: { ...user, email_confirmed_at: '2026-12-01T10:00:00Z', aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {} }
  };
}

function fixture() {
  const premium = new Map(), coinBalances = new Map();
  let adsEnabled = false;
  const datasets = new Map(), requests = [], messages = [], notices = [], backups = [];
  const calls = [];
  let smtpForbidden = false;
  function notify(recipient_id, kind, request_id) {
    notices.unshift({ id: notices.length + 1, recipient_id, kind, request_id, read_at: null,
      created_at: new Date().toISOString() });
  }
  async function route(handler) {
    const request = handler.request();
    const url = new URL(request.url());
    const method = request.method();
    const headers = {
      'access-control-allow-origin': '*', 'access-control-allow-headers': '*',
      'access-control-allow-methods': 'GET, HEAD, POST, PATCH, OPTIONS',
      'access-control-expose-headers': 'content-range'
    };
    const respond = (json, status = 200) => handler.fulfill({ json, status, headers });
    if (method === 'OPTIONS') return handler.fulfill({ status: 204, headers });
    const body = request.postDataJSON();
    const params = url.searchParams;
    const field = name => params.get(name)?.slice(3);
    const single = request.headers().accept?.includes('vnd.pgrst.object');
    const result = values => respond(single ? values[0] ?? null : values);
    const named = url.pathname.split('/').at(-1);
    calls.push({ named, method, redirectTo: params.get('redirect_to') || body?.redirect_to });
    if (url.pathname.includes('/auth/v1/')) {
      if (named === 'token') {
        const profile = params.get('grant_type') === 'pkce' ? alice : userFor(body.email);
        return profile ? respond(session(profile)) : respond({ code: 'invalid_credentials' }, 400);
      }
      if (named === 'signup') return smtpForbidden
        ? respond({ error_code: 'over_email_send_rate_limit' }, 429)
        : respond({ user: { id: userFor(body.email)?.id || 'new-id', email: body.email, identities: [{ provider: 'email' }] } });
      if (named === 'recover') {
        assert.ok(body.code_challenge);
        return respond({});
      }
      if (named === 'user') return respond({ ...alice, role: 'authenticated', app_metadata: {}, user_metadata: {} });
      if (named === 'logout') return handler.fulfill({ status: 204, headers });
      throw Error('Route Auth inattendue ' + named);
    }
    const token = request.headers().authorization?.split('.')[1];
    const actor = token && JSON.parse(Buffer.from(token, 'base64url')).sub;
    if (!actor) return respond({ code: '42501' }, 401);
    if (named === 'ht_admin') return result(actor === admin.id ? [{ user_id: actor }] : []);
    if (named === 'ht_ad_settings') {
      if (method === 'PATCH') {
        if (actor !== admin.id) return respond({ code: '42501' }, 403);
        adsEnabled = body.ads_enabled;
      }
      return result([{ ads_enabled: adsEnabled }]);
    }
    if (named === 'ht_timecoin_status') {
      if(actor===admin.id)return respond({code:'42501'},403);
      return respond({balance:coinBalances.get(actor)??5000,progress:0,steps:[10,15,20,25,30,40,50,60],enabled:false,
        premium:Date.parse(premium.get(actor)?.premium_until)>Date.now(),
        offers:[{days:1,cost:250},{days:7,cost:1250},{days:15,cost:2600},{days:30,cost:5000}],history:[]});
    }
    if (named === 'ht_redeem_timecoin') {
      if(actor===admin.id)return respond({code:'42501'},403);
      const cost={1:250,7:1250,15:2600,30:5000}[body.duration_days];
      const balance=coinBalances.get(actor)??5000;
      if(!cost||balance<cost)return respond({code:'22023'},400);
      coinBalances.set(actor,balance-cost);
      const until=new Date(Date.now()+body.duration_days*86400000).toISOString();
      premium.set(actor,{premium_until:until});
      return respond(until);
    }
    if (named === 'ht_premium') {
      const owner = field('user_id');
      return result(owner === actor && premium.has(owner) ? [premium.get(owner)] : []);
    }
    if (named === 'ht_member_premium_status') {
      if (actor !== admin.id) return respond({ code: '42501' }, 403);
      return respond(body.member_ids.map(user_id => ({ user_id, premium_until: premium.get(user_id)?.premium_until ?? null })));
    }
    if (named === 'ht_remove_premium_days') {
      if (actor !== admin.id) return respond({ code: '42501' }, 403);
      const old = premium.get(body.member_id);
      const until = new Date(Math.max(Date.now(), Date.parse(old.premium_until) - body.duration_days * 86400000)).toISOString();
      premium.set(body.member_id, { ...old, premium_until: until });
      return respond(until);
    }
    if (named === 'ht_offer_premium_month' || named === 'ht_offer_premium_days') {
      if (actor !== admin.id) return respond({ code: '42501' }, 403);
      const days=named==='ht_offer_premium_month'?30:body.duration_days;
      if(!Number.isInteger(days)||days<1||days>30)return respond({code:'22023'},400);
      const previous=premium.get(body.member_id);
      const until = new Date(Math.max(Date.now(),Date.parse(previous?.premium_until)||0) + days * 24 * 60 * 60 * 1000).toISOString();
      premium.set(body.member_id, { premium_until: until, confirmed_videos: previous?.confirmed_videos||0 });
      return respond(until);
    }
    if (named === 'ht_members') {
      const members = users.filter(user => field('user_id')?.startsWith('.') || !field('user_id') || user.id === field('user_id'))
        .filter(user => actor === admin.id || user.id === actor);
      return result(members.map(user => ({ user_id: user.id, email: user.email,
        suspended: false, created_at: '2026-12-01T10:00:00Z' })));
    }
    if (named === 'ht_data') {
      const row = datasets.get(actor);
      if (method === 'GET') return result(row ? [
        params.get('select') === 'revision' ? { revision: row.revision } : row
      ] : []);
      if (method === 'POST' && row) return respond({ code: '23505' }, 409);
      if (method === 'PATCH' && (!row || row.revision !== Number(field('revision')))) return result([]);
      if ((method === 'POST' && body.user_id !== actor) || (method === 'PATCH' && field('user_id') !== actor)) {
        return respond({ code: '42501' }, 403);
      }
      const updated = { revision: (row?.revision || 0) + 1, payload: body.payload };
      datasets.set(actor, updated);
      return result([{ revision: updated.revision }]);
    }
    if (named === 'ht_data_backups') {
      if (method === 'POST') {
        backups.push({ ...body, id: crypto.randomUUID(), created_at: new Date().toISOString() });
        return respond([]);
      }
      return result(backups.filter(backup => backup.user_id === actor));
    }
    if (named === 'ht_notifications') {
      let matched = notices.filter(notice => notice.recipient_id === actor && !notice.read_at);
      if (field('request_id')) matched = matched.filter(notice => notice.request_id === field('request_id'));
      if (params.get('id')?.startsWith('lte.')) matched = matched.filter(notice => notice.id <= Number(field('id').slice(1)));
      if (params.get('id')?.startsWith('eq.')) matched = matched.filter(notice => notice.id === Number(field('id')));
      if (method === 'PATCH') {
        matched.forEach(notice => { notice.read_at = body.read_at; });
        return handler.fulfill({ status: 204, headers });
      }
      return handler.fulfill({ json: matched, headers: { ...headers,
        'content-range': matched.length ? '0-' + (matched.length - 1) + '/' + matched.length : '*/0' } });
    }
    if (named === 'ht_open_request') {
      assert.equal(body.actor_id, actor);
      const request = { id: body.request_id, subject: body.subject, category: body.category,
        status: 'pending', user_id: body.member_id || actor };
      requests.unshift(request);
      messages.unshift({ id: body.message_id, request_id: body.request_id, body: body.body,
        sender_id: actor, created_at: new Date().toISOString() });
      notify(actor === admin.id ? request.user_id : admin.id, actor === admin.id ? 'reply' : 'request', request.id);
      return respond(request.id);
    }
    if (named === 'ht_requests') {
      const accessible = requests.filter(r => (actor === admin.id || actor === r.user_id) && (!field('id') || r.id === field('id')));
      if (method === 'PATCH') accessible.forEach(r => { r.status = body.status; });
      return result(accessible);
    }
    if (named === 'ht_messages') {
      const thread = requests.find(r => r.id === (field('request_id') || body?.request_id));
      if (!thread || (actor !== admin.id && thread.user_id !== actor)) return respond([], 403);
      if (method === 'POST') {
        messages.unshift({ ...body, created_at: new Date().toISOString() });
        notify(actor === admin.id ? thread.user_id : admin.id, actor === admin.id ? 'reply' : 'message', thread.id);
        return handler.fulfill({ status: 204, headers });
      }
      return result(messages.filter(message => message.request_id === thread.id));
    }
    throw Error('Route REST inattendue ' + named);
  }
  return { route, datasets, calls, premium, forbidEmail: () => { smtpForbidden = true; } };
}

async function start(t) {
  const mime = { '.html': 'text/html', '.js': 'application/javascript', '.json': 'application/json',
    '.svg': 'image/svg+xml', '.png': 'image/png' };
  const server = createServer(async (req, res) => {
    try {
      const path = new URL(req.url, 'http://localhost').pathname.replace(/^\/(?:timepilot|heure-travaillee)\//, '');
      const file = path || 'index.html';
      const data = await readFile(new URL('../' + file, import.meta.url));
      res.writeHead(200, { 'content-type': mime[file.slice(file.lastIndexOf('.'))] || 'text/plain' });
      res.end(data);
    } catch { res.writeHead(404).end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const browser = await chromium.launch({ executablePath: process.env.HT_CHROMIUM || '/usr/bin/chromium',
    args: ['--no-sandbox'] });
  t.after(() => browser.close());
  const safari = process.env.HT_WEBKIT ? await webkit.launch() : browser;
  if (safari !== browser) t.after(() => safari.close());
  const backend = fixture();
  const url = 'http://127.0.0.1:' + server.address().port + '/timepilot/';
  const errors = [];
  async function device(profile, { pwa = false, weatherPrompt = false, homeStart = false } = {}) {
    const engine = profile.startsWith('iPhone') ? safari : browser;
    const context = await engine.newContext({ ...devices[profile], serviceWorkers: pwa ? 'allow' : 'block' });
    await context.route(SUPABASE_URL + '/**', route =>
      context.htOffline ? route.abort('internetdisconnected') : backend.route(route));
    const page = await context.newPage();
    if (!homeStart) await page.addInitScript(() => { if (window === top && !localStorage.getItem('ht-start-view')) localStorage.setItem('ht-start-view','today'); });
    if (!weatherPrompt) {
      await page.addInitScript(() => {
        if (window !== top) return;
        localStorage.setItem('ht-weather-consent', 'yes');
        navigator.geolocation.getCurrentPosition = (_success, fail) => fail({ code: 2 });
      });
    }
    page.on('pageerror', error => errors.push(error.message));
    page.on('dialog', dialog => dialog.accept());
    return page;
  }
  t.after(() => assert.deepEqual(errors, []));
  return { backend, browser, device, url };
}

async function login(page, user) {
  await page.locator('#authEmail').fill(user.email);
  await page.locator('#authPassword').fill('Ce mot de passe est valide !');
  await page.locator('#authSubmit').click();
  await page.locator('#workApp').waitFor();
}

async function settings(page) {
  await page.locator('[data-tab=settings]').click();
  for (const id of ['settingsAccount','settingsPrivacy','settingsAbout']) {
    const group = page.locator('#'+id);
    if (!await group.evaluate(node => node.open)) await group.locator(':scope > summary').click();
  }
}

async function synchronized(page) {
  await page.locator('#syncNow').click();
  await page.locator('#syncStatus').getByText('Synchronisé', { exact: true }).waitFor();
}

test('migration 1.6, synchronisation et comptes séparés sur profils iPhone et Android', { timeout: 60000 }, async t => {
  const { backend, device, url } = await start(t);
  const iphone = await device('iPhone 13');
  const android = await device('Pixel 7');
  const day = '2026-12-02';
  const picture = 'data:image/jpeg;base64,/9j/2Q==';
  const legacy = { entries: { [day]: { k: 'Travail', w: 420, d: -60, t: 480,
    start: '08:00', end: '16:00', pause: true, interventions: [{ name: 'Chantier historique',
      note: 'Copie privée', photos: [picture] }] } }, settings: { rate: 21 }, pause: true };
  await iphone.goto(url);
  assert.equal(await iphone.title(), 'Chronova – Calculateur d’heures de travail');
  assert.equal(await iphone.locator('#accountGate h1').textContent(), 'Chronova');
  assert.equal(await iphone.locator('#accountGate .brand-slogan').textContent(), 'Ton temps, tes priorités, ta liberté.');
  await iphone.evaluate(value => localStorage.setItem('horabtp', value), JSON.stringify(legacy));
  assert.equal(await iphone.locator('#workApp').isVisible(), false);
  await login(iphone, alice);
  await settings(iphone);
  assert.equal(await iphone.locator('#legacyImport').isVisible(), false);
  await iphone.locator('#dataRecovery > summary').click();
  await iphone.locator('#legacyImport').click();
  await iphone.waitForFunction(() => document.getElementById('legacyStatus').textContent.includes('Import enregistré dans ce compte'));
  assert.equal(backend.datasets.get(alice.id).payload.entries[day].interventions[0].photos[0], picture);
  assert.equal(await iphone.evaluate(() => localStorage.getItem('horabtp')), JSON.stringify(legacy));
  assert.equal(await iphone.getByText('Historique des versions').count(), 0);
  assert.ok(await iphone.getByText('Version installée : 1', { exact: true }).isVisible());

  await android.goto(url);
  await login(android, alice);
  await android.locator('#day').fill(day);
  assert.equal(await android.locator('#start').inputValue(), '08:00');
  assert.equal(await android.locator('.sav-name').inputValue(), 'Chantier historique');
  await android.locator('#end').fill('17:00');
  await android.locator('#save').click();
  await settings(android);
  await synchronized(android);
  await synchronized(iphone);
  await iphone.locator('[data-tab=today]').click();
  await iphone.locator('#day').fill(day);
  assert.equal(await iphone.locator('#end').inputValue(), '17:00');

  await settings(iphone);
  await iphone.locator('#signOut').click();
  await iphone.locator('#authForm').waitFor();
  await login(iphone, bob);
  await settings(iphone);
  await iphone.locator('#dataRecovery > summary').click();
  assert.equal(await iphone.locator('#legacyPanel').isVisible(), false);
  await iphone.locator('[data-tab=today]').click();
  await iphone.locator('#day').fill(day);
  assert.equal(await iphone.locator('.sav-name').count(), 0);
  assert.equal(backend.datasets.has(bob.id), false);
  for (const page of [iphone, android]) {
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
  }
});

test('l’admin ajoute ou retire des jours Premium, le profil du membre suit son statut', { timeout: 60000 }, async t => {
  const { backend, device, url } = await start(t);
  const administrator = await device('Desktop Chrome');
  const member = await device('iPhone 13');
  await member.goto(url);
  await login(member, alice);
  await settings(member);
  await member.locator('#accountPanel').getByText('Offre Premium', { exact: true }).click();
  assert.equal(await member.locator('#managePremium').isVisible(), false);
  assert.equal(await member.locator('#premiumProgress').count(), 0);
  if (await member.locator('#settings').isVisible()) {
    if (!await member.locator('#settingsNotifications').evaluate(node => node.open)) await member.locator('#settingsNotifications > summary').click();
    await member.locator('#settingsInbox').click();
  } else await member.locator('#inboxBell').click();
  assert.equal(await member.locator('#adminAdSettings').isVisible(), false);

  await administrator.goto(url);
  await login(administrator, admin);
  if (await administrator.locator('#settings').isVisible()) {
    if (!await administrator.locator('#settingsNotifications').evaluate(node => node.open)) await administrator.locator('#settingsNotifications > summary').click();
    await administrator.locator('#settingsInbox').click();
  } else await administrator.locator('#inboxBell').click();
  await settings(administrator);
  assert.equal(await administrator.locator('#accountRole').textContent(),'Administrateur · Premium');
  assert.ok(await administrator.locator('#settingsPremiumBadge').isVisible());
  await administrator.locator('#adminMembersShortcut').click();
  const memberRow=administrator.locator('#memberList article').filter({ hasText: alice.email });
  await memberRow.waitFor();
  await administrator.locator('#memberSearch').fill('aucun-membre');
  assert.equal(await memberRow.isVisible(),false);
  await administrator.locator('#memberSearch').fill('alice');
  assert.equal(await memberRow.isVisible(),true);
  await administrator.locator('#memberSearch').clear();
  await memberRow.getByText('Gérer le Premium', { exact: true }).click();
  await memberRow.locator('select').selectOption('1');
  await memberRow.getByRole('button', { name: 'Ajouter des jours' }).click();
  await administrator.locator('#supportStatus').getByText(/Premium offert/).waitFor();
  assert.ok(Date.parse(backend.premium.get(alice.id).premium_until)>Date.now());
  const firstExpiry=Date.parse(backend.premium.get(alice.id).premium_until);
  await memberRow.locator('select').selectOption('month');
  const giftResponse=administrator.waitForResponse(r=>r.url().includes('/rpc/ht_offer_premium_month'));
  await memberRow.getByRole('button', { name: 'Ajouter des jours' }).click();
  await giftResponse;
  assert.ok(Date.parse(backend.premium.get(alice.id).premium_until)>firstExpiry);
  await administrator.locator('#supportStatus').getByText(/Premium offert/).waitFor();

  await member.reload();
  await settings(member);
  await member.locator('#premiumAccount > summary').click();
  await member.locator('#premiumStatus').getByText(/Premium actif jusqu’au/).waitFor();
  assert.equal(await member.locator('#premiumProgress').isVisible(), false);
  assert.ok(await member.locator('#accountPremiumCrown').isVisible());

  const extended = Date.parse(backend.premium.get(alice.id).premium_until);
  await memberRow.locator('select').selectOption('7');
  await memberRow.getByRole('button', { name: 'Retirer des jours' }).click();
  await administrator.locator('#supportStatus').getByText(/Jours Premium retirés/).waitFor();
  assert.equal(Date.parse(backend.premium.get(alice.id).premium_until), extended - 7 * 86400000);
  await memberRow.locator('select').selectOption('30');
  await memberRow.getByRole('button', { name: 'Retirer des jours' }).click();
  await memberRow.getByText('Standard', { exact: true }).waitFor();
  await member.evaluate(() => window.dispatchEvent(new Event('focus')));
  await member.locator('#accountPremiumCrown').waitFor({ state: 'hidden' });
  assert.equal(await member.locator('#accountRole').textContent(), 'Standard');
});

test('notifications privées, réponse administrateur, inscription et récupération', { timeout: 60000 }, async t => {
  const { backend, device, url } = await start(t);
  const member = await device('iPhone 13');
  const desk = await device('Desktop Chrome');
  await member.goto(url);
  await login(member, alice);
  if (await member.locator('#settings').isVisible()) {
    if (!await member.locator('#settingsNotifications').evaluate(node => node.open)) await member.locator('#settingsNotifications > summary').click();
    await member.locator('#settingsInbox').click();
  } else await member.locator('#inboxBell').click();
  await member.locator('#newRequest').click();
  await member.locator('#requestCategory').selectOption('bug');
  await member.locator('#requestSubject').fill('Calendrier');
  await member.locator('#requestBody').fill('<img src=x onerror=alert(1)>');
  await member.locator('#requestForm button[type=submit]').click();
  await member.locator('#threadTitle').getByText('Calendrier').waitFor();
  assert.equal(await member.locator('#threadMessages img').count(), 0);
  await desk.goto(url);
  await login(desk, admin);
  await desk.locator('#inboxBadge').getByText('1').waitFor();
  if (await desk.locator('#settings').isVisible()) {
    if (!await desk.locator('#settingsNotifications').evaluate(node => node.open)) await desk.locator('#settingsNotifications > summary').click();
    await desk.locator('#settingsInbox').click();
  } else await desk.locator('#inboxBell').click();
  await desk.locator('#notificationList button').first().click();
  await desk.locator('#replyBody').fill('Merci pour le signalement.');
  await desk.locator('#replyForm button').click();
  await desk.locator('#threadMessages').getByText('Merci pour le signalement.').waitFor();
  await member.locator('#supportRefresh').click();
  await member.locator('#threadMessages').getByText('Merci pour le signalement.').waitFor();
  await member.locator('#inboxBadge').waitFor({ state: 'hidden' });

  const other = await device('Pixel 7');
  await other.goto(url);
  await other.locator('#authSignup').click();
  await other.locator('#authEmail').fill('nouveau@example.com');
  await other.locator('#authPassword').fill('Mot de passe !');
  await other.locator('#authSubmit').click();
  await other.locator('#authNotice').getByText(/un lien vous a été envoyé/).waitFor();
  backend.forbidEmail();
  await other.locator('#authSignup').click();
  await other.locator('#authPassword').fill('Un autre mot de passe !');
  await other.locator('#authSubmit').click();
  await other.locator('#authNotice').getByText(/Trop de tentatives/).waitFor();
  await other.locator('#authLogin').click();
  await other.locator('#authForgot').click();
  await other.locator('#authEmail').fill(alice.email);
  await other.locator('#authSubmit').click();
  await other.locator('#authNotice').getByText(/Si cette adresse est associée/).waitFor();
  const oldUrl = new URL('/heure-travaillee/', url).href;
  assert.ok(backend.calls.some(call => call.named === 'recover' && call.redirectTo === oldUrl));
  await other.goto(oldUrl + '?code=recovery-fixture');
  await other.waitForURL(/\/timepilot\//);
  await other.locator('#authTitle').getByText('Nouveau mot de passe').waitFor();
  await other.locator('#authPassword').fill('Nouveau mot de passe !');
  await other.locator('#authSubmit').click();
  await other.locator('#authNotice').getByText(/Mot de passe mis à jour/).waitFor();
  assert.ok(backend.calls.some(call => call.named === 'user' && call.method === 'PUT'));
});

test('la copie locale reste disponible hors ligne et un conflit conserve les deux versions', { timeout: 60000 }, async t => {
  const { backend, device, url } = await start(t);
  const local = await device('Pixel 7', { pwa: true });
  const remote = await device('iPhone 13');
  const day = '2026-12-03';
  const save = async (page, end) => {
    await page.locator('#day').fill(day);
    await page.locator('#end').fill(end);
    await page.locator('#save').click();
    await settings(page);
  };
  await local.goto(url);
  await login(local, alice);
  await local.evaluate(() => navigator.serviceWorker.ready);
  await save(local, '17:00');
  await local.waitForFunction(() => document.getElementById('syncStatus').textContent === 'Synchronisé');
  await remote.goto(url);
  await login(remote, alice);
  await local.locator('[data-tab=today]').click();
  local.context().htOffline = true;
  await local.context().setOffline(true);
  await save(local, '18:00');
  await local.locator('#syncStatus').getByText(/reste.*sur cet appareil/).waitFor();
  await local.reload();
  await local.locator('#workApp').waitFor();
  await local.locator('#day').fill(day);
  assert.equal(await local.locator('#end').inputValue(), '18:00');

  await save(remote, '19:00');
  await remote.waitForFunction(() => document.getElementById('syncStatus').textContent === 'Synchronisé');
  assert.equal(backend.datasets.get(alice.id).payload.entries[day].end, '19:00');
  local.context().htOffline = false;
  await local.context().setOffline(false);
  await settings(local);
  await local.locator('#syncNow').click();
  await local.locator('#syncIssue').waitFor();
  await local.locator('#syncChoices select').selectOption('local');
  await local.locator('#syncResolve').click();
  await local.locator('#syncStatus').getByText('Synchronisé', { exact: true }).waitFor();
  assert.equal(backend.datasets.get(alice.id).payload.entries[day].end, '18:00');
  await local.locator('#dataRecovery > summary').click();
  await local.locator('#accountBackups summary').click();
  await local.locator('#backupList').getByText(/Première copie avant fusion/).waitFor();
  await local.locator('#backupList').getByText(/Seconde copie avant fusion/).waitFor();
  await local.locator('#backupList').getByText(/Copie synchronisée avant fusion/).waitFor();
});

test('un visiteur saisit ses heures localement et choisit un thème manuel ou automatique', { timeout: 60000 }, async t => {
  const { backend, device, url } = await start(t);
  const page = await device('Pixel 7');
  await page.clock.setFixedTime(new Date('2026-12-14T06:00:00'));
  await page.goto(url);
  await page.locator('#authGuest').click();
  await page.locator('#workApp').waitFor();
  assert.ok(await page.locator('body.dark').count());
  assert.equal(await page.locator('#inboxBell').isVisible(), false);
  await page.locator('#day').fill('2026-12-14');
  await page.locator('#start').fill('08:00');
  await page.locator('#end').fill('16:00');
  await page.locator('#save').click();
  await page.locator('#theme').click();
  await page.locator('#themeMode').selectOption('light');
  assert.equal(await page.locator('body.dark').count(), 0);
  await page.locator('#themeMode').selectOption('auto');
  assert.ok(await page.locator('body.dark').count());
  await page.locator('#appearanceDialog').getByRole('button', { name: 'Fermer' }).click();
  await settings(page);
  await page.clock.setFixedTime(new Date('2026-12-14T12:00:00'));
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  assert.equal(await page.locator('body.dark').count(), 0);
  await page.locator('#syncStatus').getByText(/Données enregistrées sur cet appareil/).waitFor();
  assert.equal(backend.calls.some(call => call.named === 'ht_data'), false);

  await page.reload();
  await page.locator('#workApp').waitFor();
  await page.locator('#day').fill('2026-12-14');
  assert.equal(await page.locator('#end').inputValue(), '16:00');
  await settings(page);
  await page.locator('#signOut').click();
  await login(page, bob);
  assert.equal(await page.locator('#inboxBell').isVisible(), true);
  assert.notEqual(await page.locator('#start').inputValue(), '08:00', 'La journée visiteur est distincte du compte');
  assert.equal(backend.datasets.has(bob.id), false);
  await settings(page);
  assert.equal(await page.locator('#settingsGuest').count(), 0);
  assert.equal(await page.locator('#authGuest').isVisible(), false);
  await page.locator('#signOut').click();
  await page.locator('#authGuest').click();
  await page.locator('#workApp').waitFor();
  assert.equal(await page.locator('#end').inputValue(), '16:00');
});

test('la date, le mois en cours et la météo suivent les choix de l’utilisateur', { timeout: 60000 }, async t => {
  const { device, url } = await start(t);
  const page = await device('Pixel 7', { weatherPrompt: true });
  let forecastRequests = 0;
  await page.context().route('https://api.open-meteo.com/**', route => {
    ++forecastRequests;
    return route.fulfill({ json: { current: { temperature_2m: 12, weather_code: 0, is_day: 1 } } });
  });
  let place = { city: 'Paris', district: 'Paris 1er Arrondissement', label: 'Adresse de test à Paris' };
  await page.context().route('https://data.geopf.fr/**', route =>
    route.fulfill({ json: { features: [{ properties: place }] } }));
  await page.addInitScript(() => {
    navigator.geolocation.getCurrentPosition = success => success({ coords: { latitude: 48.8, longitude: 2.3 } });
  });
  await page.clock.setFixedTime(new Date('2027-01-01T12:00:00'));
  await page.goto(url);
  await page.locator('#authGuest').click();
  const prompt = page.locator('#weatherPermission');
  await prompt.waitFor();
  await prompt.getByRole('button', { name: 'Pas maintenant' }).click();
  assert.equal(forecastRequests, 0);
  assert.match(await page.locator('#seasonTitle').textContent(), /Joyeuses fêtes/);
  await page.locator('#previousDay').click();
  assert.equal(await page.locator('#day').inputValue(), '2026-12-31');
  await page.locator('#nextDay').click();
  assert.equal(await page.locator('#day').inputValue(), '2027-01-01');

  await page.locator('[data-tab=history]').click();
  await page.locator('#month').fill('2026-12');
  await page.locator('[data-tab=pay]').click();
  const payMonth = page.locator('#pay').getByLabel('Mois sélectionné', { exact: true });
  assert.equal(await payMonth.inputValue(), '2027-01');
  await payMonth.fill('2026-11');
  await page.locator('[data-tab=history]').click();
  assert.equal(await page.locator('#month').inputValue(), '2026-12');
  await page.locator('#openMonthlyReport').click();
  await page.locator('#monthlyReportFormat').selectOption('pauses');
  assert.match(await page.locator('#monthlyReportSms').getAttribute('href'), /^sms:\?body=/);
  await page.locator('#closeMonthlyReport').click();

  await page.reload();
  await prompt.waitFor();
  assert.equal(forecastRequests, 0);
  await page.clock.setFixedTime(new Date('2027-07-14T12:00:00'));
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  assert.match(await page.locator('#seasonTitle').textContent(), /Été/);
  await prompt.getByRole('button', { name: 'Autoriser' }).click();
  await page.locator('#weatherToggle').getByText(/12°/).waitFor();
  await page.getByText('Paris · 1er', { exact: true }).waitFor();
  assert.equal(forecastRequests, 1);
  await page.reload();
  await page.locator('#weatherToggle').getByText(/12°/).waitFor();
  assert.equal(await prompt.isVisible(), false);
  await page.locator('#weatherToggle').click();
  place = { city: 'Lyon', district: 'Lyon 2e Arrondissement', label: 'Adresse de test à Lyon' };
  await page.locator('#weatherRefresh').click();
  await page.getByText('Lyon · 2e', { exact: true }).waitFor();
  place = { city: 'Bordeaux', label: 'Adresse de test à Bordeaux' };
  await page.locator('#weatherRefresh').click();
  await page.getByText('Bordeaux', { exact: true }).waitFor();
  await page.locator('#weatherDisable').click();
  assert.equal(await page.evaluate(() => localStorage.getItem('ht-weather-consent')), null);
});

test('l’anniversaire reste propre à chaque espace et les confettis jouent une fois', { timeout: 60000 }, async t => {
  const { backend, device, url } = await start(t);
  const iphone = await device('iPhone 13', { weatherPrompt: true });
  await iphone.clock.setFixedTime(new Date('2026-12-15T12:00:00'));
  await iphone.goto(url);
  await iphone.locator('#authGuest').click();
  await iphone.locator('#weatherLater').click();
  await settings(iphone);
  await iphone.locator('#accountPanel').getByText('Anniversaire', { exact: true }).click();
  const greeting = iphone.locator('#birthdayGreeting');
  const pieces = iphone.locator('#birthdayConfetti .birthday-confetto');
  await iphone.locator('#birthdayDay').fill('15');
  await iphone.locator('#birthdayMonth').selectOption('12');
  await iphone.locator('#birthdaySave').click();
  await iphone.locator('#birthdayStatus').getByText('Anniversaire enregistré.', { exact: true }).waitFor();
  assert.equal(await pieces.count(), 0);
  await iphone.locator('[data-tab=today]').click();
  assert.ok(await greeting.isVisible());
  assert.ok(await iphone.locator('#weatherToggle').isVisible());
  await pieces.first().waitFor({ state: 'attached' });
  await iphone.reload();
  await greeting.waitFor();
  assert.equal(await pieces.count(), 0);
  await iphone.locator('#weatherLater').click();
  await iphone.clock.setFixedTime(new Date('2027-12-15T12:00:00'));
  await iphone.reload();
  await iphone.locator('#weatherPermission').waitFor();
  assert.equal(await pieces.count(), 0);
  await iphone.locator('#weatherLater').click();
  await pieces.first().waitFor({ state: 'attached' });
  await iphone.clock.setFixedTime(new Date('2026-12-16T12:00:00'));
  await iphone.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  assert.equal(await greeting.isVisible(), false);
  assert.ok(await iphone.locator('#seasonTitle').isVisible());

  await settings(iphone);
  await iphone.locator('#signOut').click();
  await login(iphone, alice);
  await settings(iphone);
  await iphone.locator('#accountPanel').getByText('Anniversaire', { exact: true }).click();
  assert.equal(await iphone.locator('#birthdayDay').inputValue(), '');
  await iphone.locator('#birthdayDay').fill('16');
  await iphone.locator('#birthdayMonth').selectOption('12');
  await iphone.locator('#birthdayAnimation').uncheck();
  await iphone.locator('#birthdaySave').click();
  await iphone.locator('#birthdayStatus').getByText('Anniversaire enregistré.', { exact: true }).waitFor();
  await iphone.locator('[data-tab=today]').click();
  assert.ok(await greeting.isVisible());
  assert.equal(await pieces.count(), 0);
  await settings(iphone);
  await synchronized(iphone);
  assert.deepEqual(backend.datasets.get(alice.id).payload.preferences.birthday, { day: 16, month: 12, animate: false });

  const android = await device('Pixel 7');
  await android.clock.setFixedTime(new Date('2026-12-16T12:00:00'));
  await android.goto(url);
  await login(android, alice);
  assert.ok(await android.locator('#birthdayGreeting').isVisible());
  assert.equal(await android.locator('#birthdayConfetti .birthday-confetto').count(), 0);
  await settings(android);
  await android.locator('#accountPanel').getByText('Anniversaire', { exact: true }).click();
  assert.equal(await android.locator('#birthdayDay').inputValue(), '16');
  await android.locator('#birthdayRemove').click();
  await android.locator('#birthdayStatus').getByText('Date effacée.', { exact: true }).waitFor();
  assert.equal(await android.locator('#birthdayGreeting').isVisible(), false);
});

test('seules les notes de la dernière mise à jour sont affichées, même hors ligne', { timeout: 60000 }, async t => {
  const { device, url } = await start(t);
  const page = await device('Pixel 7', { pwa: true });
  await page.goto(url);
  await page.locator('#authGuest').click();
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await page.context().setOffline(true);
  await page.reload();
  await settings(page);
  await page.locator('#releaseNotes > summary').click();
  const history = page.locator('#releaseHistory');
  const manifest = JSON.parse(await readFile(new URL('../version.json', import.meta.url), 'utf8'));
  const [latest, previous] = manifest.history;
  const recent = history.locator('details[open] > summary').filter({ hasText: latest.title });
  assert.equal(await recent.locator('.release-version').textContent(), 'Version ' + manifest.version);
  assert.ok(await history.getByText(latest.details[0], { exact: true }).isVisible());
  assert.equal(await history.locator('.release-entry').count(), 1);
  assert.equal(await history.locator('.release-previous').textContent(), (previous.version === latest.version ? 'Mise à jour précédente' : 'Version précédente : ' + previous.version) + ' · ' + previous.title);
  assert.equal(await history.getByText(/Le bandeau météo indique la ville/).count(), 0);
  assert.equal(await history.getByText('Version 1.6', { exact: true }).count(), 0);
});

test('un ancien consentement Google Ads ne déclenche aucun suivi des inscriptions', { timeout: 60000 }, async t => {
  const { device, url } = await start(t);
  const page = await device('Pixel 7');
  const requested = [];
  await page.context().route(/^https:\/\/(?:www\.googletagmanager\.com|bauval\.org|abscloud\.org)\//, route => {
    requested.push(route.request().url());
    return route.fulfill({ contentType: 'application/javascript', body: '/* Tag simulée */' });
  });
  await page.addInitScript(() => localStorage.setItem('ht-google-ads-consent', 'yes'));
  await page.goto(url + '?gclid=fictif');
  assert.equal(await page.locator('#adsConsent, [data-ads-settings]').count(), 0);

  await page.locator('#authSignup').click();
  await page.locator('#authEmail').fill(alice.email);
  await page.locator('#authPassword').fill('Mot de passe fictif !');
  await page.locator('#authSubmit').click();
  await page.locator('#authNotice').getByText(/un lien vous a été envoyé/).waitFor();

  await page.goto(url + '?code=fixture-signup');
  await page.locator('#workApp').waitFor();
  await settings(page);
  assert.equal(await page.locator('#settingsGuest').count(), 0);
  assert.equal(await page.locator('#authGuest').isVisible(), false);
  await page.locator('#signOut').click();
  await page.locator('#authGuest').click();
  await page.locator('#today').waitFor();
  assert.equal(await page.locator('#fundingNotice').count(), 0);
  assert.deepEqual(requested, []);
  assert.equal(await page.evaluate(() => typeof window.gtag), 'undefined');
});

test('le relevé mensuel conserve les pauses et détaille les déductions dans le brouillon', { timeout: 60000 }, async t => {
  const { backend, device, url } = await start(t);
  const worked = { k: 'Travail', w: 525, d: 45, t: 480, start: '08:00', end: '17:45', pause: true };
  backend.datasets.set(alice.id, {
    revision: 1,
    payload: {
      entries: {
        '2026-11-30': { ...worked, w: 540, d: 60 },
        '2026-12-01': worked,
        '2026-12-02': { ...worked, w: 420, d: -60, start: '08:00', end: '15:00', pause: false },
        '2026-12-03': { k: 'Absence', w: 0, d: -480, t: 480, pause: false }
      },
      settings: {},
      pause: true
    }
  });
  const page = await device('iPhone 13');
  await page.goto(url);
  await page.locator('#authForm').waitFor();
  assert.ok(await page.locator('#authSubmit').isVisible());
  assert.ok(await page.locator('#authGuest').isVisible());
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
  await login(page, alice);
  await page.locator('[data-tab=history]').click();
  await page.locator('#month').fill('2026-12');
  await page.locator('#openMonthlyReport').click();
  const report = page.locator('#monthlyReportText');
  const preview = page.locator('#monthlyReportPreview');
  assert.equal(await preview.getByRole('heading', { name: 'décembre 2026' }).count(), 1);
  assert.match(await preview.locator('.report-total.debit').first().textContent(), /9 h 00/);
  assert.equal(await preview.locator('.report-row-amount.debit').allTextContents().then(values => values.join(', ')), '−1 h 00, −8 h 00');
  assert.equal(await preview.evaluate(element => element.scrollWidth <= element.clientWidth), true);
  assert.equal(await report.isVisible(), false);
  const extra = await report.inputValue();
  assert.match(extra, /Heures supplémentaires avant déductions : 0 h 45/);
  assert.match(extra, /Écarts à déduire du mois : 9 h 00/);
  assert.match(extra, /Solde cumulé en fin de mois : −7 h 15/);
  assert.match(extra, /02\/12\/2026 · −1 h 00 · Objectif journalier non atteint · 7 h 00 travaillées sur 8 h 00/);
  assert.match(extra, /03\/12\/2026 · −8 h 00 · Absence/);
  assert.doesNotMatch(extra, /30\/11\/2026/);

  await page.locator('#monthlyReportFormat').selectOption('details');
  const details = await report.inputValue();
  assert.ok(await preview.getByText(/08:00 → 17:45 · Pause : oui/).isVisible());
  assert.equal(await preview.locator('time.credit').getAttribute('datetime'), '2026-12-01');
  assert.equal(await preview.locator('.report-row-details strong.credit').textContent(), 'Supplémentaires : +0 h 45');
  assert.equal(await preview.locator('.report-row-details strong.debit').textContent(), 'Pause : non');
  assert.equal(await preview.locator('time[datetime="2026-12-02"].credit').count(), 0);
  assert.ok(await preview.getByText(/Objectif journalier non atteint/).isVisible());
  assert.match(details, /08:00 → 17:45 · Pause : oui \(1 h\)/);
  assert.match(details, /08:00 → 15:00 · Pause : non/);
  await page.locator('#monthlyReportEmail').fill('test+releve@example.com');
  const mailto = new URL(await page.locator('#monthlyReportMail').getAttribute('href'));
  assert.equal(decodeURIComponent(mailto.pathname), 'test+releve@example.com');
  assert.match(mailto.searchParams.get('subject'), /décembre 2026/);
  assert.equal(mailto.searchParams.get('body').replaceAll('\r\n', '\n'), details);

  await page.locator('#monthlyReportFormat').selectOption('pauses');
  const pauses = await report.inputValue();
  assert.match(pauses, /Jours avec pause : 1\nJours sans pause : 1\nPauses déduites : 1 h 00/);
  assert.match(pauses, /02\/12\/2026 · Pause : non/);
  assert.doesNotMatch(pauses, /Absence|supplémentaires/);
  const pauseMail = new URL(await page.locator('#monthlyReportMail').getAttribute('href'));
  assert.equal(pauseMail.searchParams.get('body').replaceAll('\r\n', '\n'), pauses);
  const sms = await page.locator('#monthlyReportSms').getAttribute('href');
  assert.match(sms, /^sms:&body=/);
  assert.equal(decodeURIComponent(sms.split('body=')[1]), pauses);

  await page.locator('#monthlyReportFormat').selectOption('work');
  assert.equal(await page.locator('#monthlyReportSms').isVisible(), false);
  const totals = await report.inputValue();
  assert.match(totals, /Heures travaillées : 15 h 45\nHeures supplémentaires/);
  assert.match(totals, /01\/12\/2026 · 8 h 45 · \+0 h 45 supplémentaires/);
  assert.match(totals, /03\/12\/2026 · −8 h 00 · Absence/);
  await page.locator('#closeMonthlyReport').click();
  await page.locator('#monthlyReport').waitFor({ state: 'hidden' });
  await page.waitForFunction(() => document.getElementById('monthlyReportText').value === '');
  assert.equal(await preview.locator('time').count(), 0);
});

test('le samedi utilise son horaire contractuel sans modifier les données du dimanche', { timeout: 60000 }, async t => {
  const { backend, device, url } = await start(t);
  const oldSunday = { k: 'Travail', w: 120, d: 0, t: 120, start: '08:00', end: '10:00', pause: false };
  backend.datasets.set(alice.id, {
    revision: 1,
    payload: { settings: { sun: 2 }, entries: { '2026-12-13': oldSunday } }
  });
  const iphone = await device('iPhone 13');
  await iphone.goto(url);
  await login(iphone, alice);
  await settings(iphone);
  assert.equal(await iphone.getByLabel('Dimanche (h)', { exact: true }).count(), 0);
  assert.equal(await iphone.locator('#backup').isVisible(), false);
  assert.equal(await iphone.locator('#restore').isVisible(), false);
  assert.equal(await iphone.locator('#accountBackups').isVisible(), false);
  await iphone.locator('#contractDetails > summary').click();
  const saturday = iphone.getByLabel('Samedi (h)', { exact: true });
  assert.equal(await saturday.inputValue(), '0');
  await saturday.fill('4');
  await saturday.press('Tab');
  await synchronized(iphone);
  await iphone.locator('[data-tab=today]').click();
  await iphone.locator('#day').fill('2026-12-19');
  assert.equal(await iphone.locator('#kind').inputValue(), 'Travail');
  await iphone.locator('#start').fill('08:00');
  await iphone.locator('#end').fill('14:00');
  await iphone.locator('#save').click();
  await settings(iphone);
  await synchronized(iphone);

  const android = await device('Pixel 7');
  await android.goto(url);
  await login(android, alice);
  await settings(android);
  assert.equal(await android.getByLabel('Samedi (h)', { exact: true }).inputValue(), '4');
  const { settings: savedSettings, entries } = backend.datasets.get(alice.id).payload;
  assert.equal(savedSettings.sun, 2);
  assert.deepEqual(entries['2026-12-13'], oldSunday);
  assert.equal(entries['2026-12-19'].t, 240);
  assert.equal(entries['2026-12-19'].d, 60);
});

test('aucune publicité pour les visiteurs, membres et administrateurs malgré un ancien consentement', { timeout: 60000 }, async t => {
  const { backend, device, url } = await start(t);
  const adminPage = await device('Desktop Chrome');
  const visitor = await device('iPhone 13');
  const member = await device('Pixel 7');
  const requests = [];
  for (const page of [visitor, member, adminPage]) {
    page.on('request', request => {
      if (/unfoldedtrade|phoroglopsu|googlesyndication|doubleclick|googletagmanager|ads-frame|ht_ad_settings/i.test(request.url())) requests.push(request.url());
    });
    await page.addInitScript(() => {
      localStorage.setItem('ht-hilltopads-consent', 'yes');
      localStorage.setItem('ht-google-ads-consent', 'yes');
    });
    await page.goto(url);
  }
  await visitor.locator('#authGuest').click();
  await login(member, alice);
  await login(adminPage, admin);
  for (const page of [visitor, member, adminPage]) {
    await page.locator('[data-tab=pay]').click();
    await settings(page);
    assert.equal(await page.locator('#advertising, #adPrivacyChoice, #adminAdSettings, #premiumProgress').count(), 0);
  }
  backend.premium.set(alice.id, {premium_until: new Date(Date.now()+86400000).toISOString(), confirmed_videos: 0});
  await member.evaluate(() => window.dispatchEvent(new Event('focus')));
  await member.locator('#settingsPremiumBadge').waitFor();
  assert.deepEqual(requests, []);
});

test('réglages Standard et Premium : cinq rubriques exclusives, révocation et changement de compte', { timeout: 60000 }, async t => {
  const { backend, device, url } = await start(t);
  const page = await device('iPhone 13');
  backend.datasets.set(alice.id, {
    revision: 1,
    payload: { settings: { rate: 20 }, pause: true, entries: {
      '2026-12-01': { k: 'Travail', w: 480, d: 60, t: 420, start: '08:00', end: '17:00', pause: true },
      '2026-11-30': { k: 'Travail', w: 420, d: -60, t: 480, start: '08:00', end: '16:00', pause: true }
    } }
  });
  await page.addInitScript(() => {
    window.print = () => {
      const printed = document.getElementById('premiumPrintSheet');
      document.documentElement.dataset.printedText = printed.textContent;
      window.dispatchEvent(new Event('afterprint'));
    };
  });
  await page.goto(url);
  await login(page, alice);
  await page.locator('[data-tab=settings]').click();
  const labels = () => page.locator('.settings-item:visible > summary > span').allTextContents();
  assert.deepEqual(await labels(), ['Langue','Mon compte','Notifications','Confidentialité','À propos']);
  assert.equal(await page.locator('#settingsPremiumBadge').isVisible(), false);
  await page.locator('[data-tab=history]').click();
  assert.equal(await page.locator('#csv').isVisible(), false);
  backend.premium.set(alice.id, { premium_until: new Date(Date.now()+86400000).toISOString(), confirmed_videos: 0 });
  await page.locator('[data-tab=settings]').click();
  await page.locator('#settingsPremiumBadge').waitFor();
  assert.deepEqual(await labels(), ['Langue','Mon compte','Notifications','Confidentialité','Statistiques détaillées','Export (PDF / Excel)','Personnalisation avancée','Historique complet','Outils exclusifs','À propos']);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.locator('#settingsStats > summary').click();
  await page.locator('#premiumStatsOutput').getByText('Temps travaillé').waitFor();
  assert.equal(await page.locator('#premiumStatsOutput .premium-metric').filter({ hasText: 'Temps travaillé' }).locator('strong').textContent(), '15 h 00');
  await page.locator('#settingsHistory > summary').click();
  assert.equal(await page.locator('#premiumHistoryList article').count(), 2);
  await page.locator('#premiumHistorySearch').fill('2026-11');
  assert.equal(await page.locator('#premiumHistoryList article').count(), 1);
  assert.match(await page.locator('#premiumHistoryList article').textContent(), /2026-11-30/);
  await page.locator('#settingsExport > summary').click();
  const csv = page.waitForEvent('download');
  await page.locator('#premiumCsv').click();
  const download = await csv;
  assert.equal(download.suggestedFilename(), 'chronova.csv');
  await page.locator('#premiumPrint').click();
  assert.match(await page.locator('html').getAttribute('data-printed-text'), /Chronova.*2026-12-01.*2026-11-30/);
  assert.equal(await page.locator('#premiumPrintSheet').textContent(), '');

  await page.locator('#settingsCustomize > summary').click();
  await page.locator('#premiumAccent').selectOption('blue');
  assert.equal(await page.locator('#settings').getAttribute('data-accent'), 'blue');
  await page.locator('#settingsTools > summary').click();
  await page.locator('#premiumHours').fill('1');
  await page.locator('#premiumMinutes').fill('30');
  await page.locator('#premiumRate').fill('20');
  assert.match(await page.locator('#premiumToolsOutput').textContent(), /1,5 h décimales.*30,00/);
  backend.premium.set(alice.id, { premium_until: new Date(Date.now()-1000).toISOString(), confirmed_videos: 0 });
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.locator('#settingsPremiumBadge').waitFor({state:'hidden'});
  assert.deepEqual(await labels(), ['Langue','Mon compte','Notifications','Confidentialité','À propos']);
  assert.equal(await page.locator('#settings').getAttribute('data-accent'), 'violet');
  await page.locator('#settingsAccount > summary').click();
  await page.locator('#signOut').click();
  await login(page, bob);
  await page.locator('[data-tab=settings]').click();
  assert.deepEqual(await labels(), ['Langue','Mon compte','Notifications','Confidentialité','À propos']);
  await page.locator('#settingsAccount > summary').click();
  await page.locator('#signOut').click();
  await page.locator('#authGuest').click();
  await page.locator('#workApp').waitFor();
  await page.locator('[data-tab=settings]').click();
  assert.deepEqual(await labels(), ['Langue','Mon compte','Notifications','Confidentialité','À propos']);
  assert.equal(await page.locator('#settingsPremiumBadge').isVisible(), false);
});

test('changement d’adresse : même session, données synchronisées et données visiteur', { timeout: 60000 }, async t => {
  const { backend, device, url } = await start(t);
  const oldUrl = new URL('/heure-travaillee/', url).href;
  const member = await device('Pixel 7');
  backend.premium.set(alice.id, { premium_until: new Date(Date.now()+86400000).toISOString(), confirmed_videos: 0 });
  await member.goto(oldUrl);
  assert.equal(await member.locator('head link[rel="canonical"]').getAttribute('href'), 'https://myappstime.github.io/timepilot/');
  await login(member, alice);
  await member.locator('#day').fill('2026-12-10');
  await member.locator('#start').fill('08:00');
  await member.locator('#end').fill('17:00');
  await member.locator('#save').click();
  await settings(member);
  await synchronized(member);
  await member.locator('#newAddressLink').click();
  await member.waitForURL(url);
  assert.equal(await member.locator('head link[rel="canonical"]').getAttribute('href'), 'https://myappstime.github.io/timepilot/');
  await member.locator('#workApp').waitFor();
  await member.locator('#day').fill('2026-12-10');
  assert.equal(await member.locator('#end').inputValue(), '17:00');
  await member.locator('[data-tab=settings]').click();
  await member.locator('#settingsPremiumBadge').waitFor();
  assert.equal(await member.locator('#newAddressLink').isVisible(), false);
  assert.equal(backend.datasets.get(alice.id).payload.entries['2026-12-10'].end, '17:00');

  const guest = await device('iPhone 13');
  await guest.goto(oldUrl);
  await guest.locator('#authGuest').click();
  await guest.locator('#workApp').waitFor();
  await guest.locator('#day').fill('2026-12-09');
  await guest.locator('#start').fill('07:00');
  await guest.locator('#end').fill('18:00');
  await guest.locator('#save').click();
  await settings(guest);
  await guest.locator('#syncStatus').getByText(/Données enregistrées sur cet appareil/).waitFor();
  await guest.locator('#newAddressLink').click();
  await guest.waitForURL(url);
  await guest.locator('#workApp').waitFor();
  await guest.locator('#day').fill('2026-12-09');
  assert.equal(await guest.locator('#end').inputValue(), '18:00');
  assert.equal(backend.datasets.get(alice.id).payload.entries['2026-12-09'], undefined);
});

test('démarrage direct, compte et résumé mensuel calculé sur les heures saisies', { timeout: 60000 }, async t => {
  const { backend, device, url } = await start(t);
  const page = await device('iPhone 13', {homeStart:true});
  await page.clock.setFixedTime(new Date('2026-12-16T12:00:00'));
  await page.goto(url);
  await page.evaluate(()=>localStorage.setItem('ht-start-view','home'));
  await login(page, alice);
  await page.locator('#today').waitFor();
  assert.equal(await page.locator('#home').isVisible(), false);
  assert.equal(await page.locator('nav button[data-tab=home]').isVisible(), false);
  await settings(page);
  await page.locator('#contractDetails > summary').click();
  await page.locator('#fields').getByLabel('Taux horaire brut (€)',{exact:true}).fill('17');
  await page.locator('#fields').getByLabel('Retenues estimées (%)',{exact:true}).fill('17.5');
  await page.locator('#contractSave').click();
  await page.locator('#contractStatus').getByText('Contrat enregistré sur cet appareil.').waitFor();
  await page.locator('#contractDetails > summary').click();
  await page.locator('[data-tab=today]').click();
  await page.locator('#day').fill('2026-12-16');
  await page.locator('#start').fill('08:00');
  await page.locator('#end').fill('13:00');
  await page.locator('#save').click();
  await page.locator('[data-tab=pay]').click();
  assert.equal(await page.locator('#monthlyWorked').textContent(),'4 h 00');
  assert.match(await page.locator('#gross').textContent(),/68,00/);
  assert.match(await page.locator('#net').textContent(),/56,10/);
  await page.locator('[data-tab=today]').click();
  await page.locator('#end').fill('14:00');
  await page.locator('[data-tab=pay]').click();
  assert.equal(await page.locator('#monthlyWorked').textContent(),'5 h 00');
  await settings(page);
  assert.equal(await page.locator('#adminQuickActions').isVisible(),false);
  assert.equal(await page.locator('#contractDetails').evaluate(e=>e.open),false);
  await page.locator('#contractDetails > summary').click();
  assert.equal(await page.locator('#fields .contract-group').count(),3);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth), true);
  await page.locator('[data-tab=files]').click();
  await page.locator('#files').waitFor();
  await page.locator('#filesReport').click();
  await page.locator('#monthlyReport').waitFor();
  await page.locator('#closeMonthlyReport').click();
  await page.reload();
  await page.locator('#today').waitFor();
});

test('TimeCoins : espace volontaire, boutique et bascule Premium', {timeout:60000}, async t=>{
  const {device,url,backend}=await start(t);
  const page=await device('iPhone 13');
  await page.goto(url);
  await login(page,alice);
  await page.locator('#premiumShortcut').click();
  await page.locator('#timecoinShortcut').click();
  await page.waitForFunction(()=>document.getElementById('timecoinBalance').textContent.replace(/\s/g,'')==='5000');
  assert.equal(await page.locator('#timecoinSteps .coin-step').count(),8);
  assert.equal(await page.locator('#timecoinWatch').isDisabled(),true);
  await page.getByRole('button',{name:'Échanger 5000 TimeCoins contre 30 jours Premium'}).click();
  await page.locator('#timecoinStatus').getByText(/Échange confirmé/).waitFor();
  assert.ok(Date.parse(backend.premium.get(alice.id).premium_until)>Date.now());
  assert.equal(await page.locator('#accountRole').textContent(),'Premium');
  assert.equal(await page.locator('#timecoinBalance').textContent(),'0');
});


test('historique : cartes, légende, actions et thèmes sur téléphone', { timeout: 60000 }, async t => {
  const { backend, device, url } = await start(t);
  const page = await device('iPhone 13');
  const work = {k:'Travail',start:'07:00',end:'17:00',pause:true,w:540,d:60,t:480};
  const negative = {k:'Travail',start:'08:00',end:'14:00',pause:false,w:360,d:-120,t:480};
  backend.datasets.set(alice.id, {revision:1,payload:{settings:{},pause:true,entries:{
    '2027-01-01':{k:'Férié',start:'07:00',end:'15:00',pause:true,w:0,d:0,t:420},
    '2027-01-04':{...work,interventions:[{name:'Chantier fictif',address:'Place publique',note:'Note fictive',photos:[]}]},
    '2027-01-05':negative
  }}});
  await page.goto(url);
  await login(page,alice);
  await page.locator('[data-tab=history]').click();
  await page.locator('#month').fill('2027-01');
  await page.locator('#listView').click();
  const day = date => page.locator('#entries article').filter({has:page.locator('time[datetime="'+date+'"]')});
  const first = day('2027-01-01'), weekend = day('2027-01-02'), worked = day('2027-01-04'), deficit = day('2027-01-05');
  assert.deepEqual(await page.locator('.history-legend-chip > span:last-child').allTextContents(),['Excédent','Écart négatif','Équilibre','Absence ou congé','Non saisi','Week-end']);
  assert.match(await first.locator('.history-entry-date').textContent(),/vendredi 1 janvier/i);
  assert.equal(await first.locator('.history-kind').textContent(),'Férié');
  assert.match(await first.locator('.history-time-row').innerText(),/07:00 → 15:00/);
  assert.match(await first.locator('.history-time-row').innerText(),/Pause 1 h/);
  assert.deepEqual(await first.locator('.history-metrics strong').allTextContents(),['0 h 00','0 h 00']);
  assert.equal(await first.getByRole('button',{name:'Supprimer'}).count(),1);
  assert.equal(await weekend.locator('.history-automatic').textContent(),'Automatique');
  assert.equal(await weekend.getByRole('button',{name:'Supprimer'}).count(),0);
  assert.deepEqual(await worked.locator('.history-metrics strong').allTextContents(),['9 h 00','1 h 00']);
  assert.match(await worked.locator('.history-site').innerText(),/Chantier fictif[\s\S]*Note fictive/);
  assert.equal(await worked.locator('.history-site a').count(),1);
  assert.equal(await deficit.locator('.history-metrics strong.negative').textContent(),'−2 h 00');
  for(const mode of ['light','dark']){
    await page.locator('#theme').click();
    await page.locator('#themeMode').selectOption(mode);
    await page.locator('#appearanceDialog').getByRole('button',{name:'Fermer'}).click();
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    assert.equal(await page.locator('#entries').evaluate(el=>el.scrollWidth<=el.clientWidth),true);
  }
  await first.getByRole('button',{name:'Modifier'}).click();
  assert.equal(await page.locator('#day').inputValue(),'2027-01-01');
  assert.match(await page.locator('#save').textContent(),/modifications/i);
  await page.locator('[data-tab=history]').click();
  await page.locator('#listView').click();
  await worked.getByRole('button',{name:'Supprimer'}).click();
  await worked.waitFor({state:'detached'});
  assert.equal(await deficit.count(),1);
  await settings(page);await synchronized(page);
  assert.equal(backend.datasets.get(alice.id).payload.entries['2027-01-04'],undefined);
  assert.deepEqual(backend.datasets.get(alice.id).payload.entries['2027-01-05'],negative);
});

test('nouveau contrat à zéro, sauvegarde par membre et conservation des valeurs sur un autre appareil', {timeout:60000}, async t=>{
  const {backend,device,url}=await start(t);
  const phone=await device('iPhone 13'), second=await device('Pixel 7');
  await phone.goto(url);
  await login(phone,alice);
  await settings(phone);
  await phone.locator('#contractDetails > summary').click();
  assert.ok((await phone.locator('#fields input').evaluateAll(inputs=>inputs.map(input=>input.value))).every(value=>value==='0'));
  assert.ok(Object.values(await phone.evaluate(()=>window.htWork.empty().settings)).every(value=>value===0));
  await phone.locator('#fields').getByLabel('Taux horaire brut (€)',{exact:true}).fill('17.5');
  await phone.locator('#fields').getByLabel('Panier par jour (€)',{exact:true}).fill('10.4');
  await phone.locator('#fields').getByLabel('Lundi (h)',{exact:true}).fill('8');
  await phone.locator('#contractSave').click();
  await phone.locator('#contractStatus').getByText('Contrat enregistré sur cet appareil.').waitFor();
  await synchronized(phone);
  assert.equal(backend.datasets.get(alice.id).payload.settings.rate,17.5);
  assert.equal(backend.datasets.get(alice.id).payload.settings.panier,10.4);
  assert.equal(backend.datasets.get(alice.id).payload.settings.mon,8);
  await phone.locator('#signOut').click();
  await login(phone,bob);
  await settings(phone);
  if(!await phone.locator('#contractDetails').evaluate(node=>node.open))await phone.locator('#contractDetails > summary').click();
  assert.ok((await phone.locator('#fields input').evaluateAll(inputs=>inputs.map(input=>input.value))).every(value=>value==='0'));
  await phone.locator('#fields').getByLabel('Taux horaire brut (€)',{exact:true}).fill('22');
  await phone.locator('#contractSave').click();
  await synchronized(phone);
  assert.equal(backend.datasets.get(bob.id).payload.settings.rate,22);
  assert.equal(backend.datasets.get(alice.id).payload.settings.rate,17.5);
  await second.goto(url);
  await login(second,alice);
  await settings(second);
  await second.locator('#contractDetails > summary').click();
  assert.equal(await second.locator('#fields').getByLabel('Taux horaire brut (€)',{exact:true}).inputValue(),'17.5');
  assert.equal(await second.locator('#fields').getByLabel('Panier par jour (€)',{exact:true}).inputValue(),'10.4');
  assert.equal(await second.locator('#fields').getByLabel('Lundi (h)',{exact:true}).inputValue(),'8');
});
