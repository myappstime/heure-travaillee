import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8');

test('HeureUp: marque publique, identité PWA et URL canonique conservées', () => {
  const manifest = JSON.parse(read('manifest.json'));
  assert.equal(manifest.name, 'HeureUp');
  assert.equal(manifest.short_name, 'HeureUp');
  assert.equal(manifest.id, './');
  assert.equal(manifest.scope, './');
  assert.equal(manifest.start_url, './index.html');
  const html = read('index.html');
  assert.match(html, /<title>HeureUp – Calculateur d’heures de travail<\/title>/);
  assert.match(html, /<link rel="canonical" href="https:\/\/myappstime\.github\.io\/timepilot\/">/);
  assert.doesNotMatch(html, />Chronova</);
});

test('HeureUp: clés de langue, parrainage et mise à jour compatibles', () => {
  const account = read('account.js');
  const i18n = read('i18n.js');
  const work = read('work.js');
  const sw = read('sw.js');
  const version = JSON.parse(read('version.json'));
  assert.match(account, /chronova_referral:referral/);
  assert.match(i18n, /localStorage\.getItem\('chronova-language'\)/);
  assert.match(i18n, /chronova-language-change/);
  assert.match(work, /chronova-language-change/);
  assert.match(sw, /const PREFIX='timepilot-'\+self.registration.scope\+'-'/);
  assert.equal(version.version, '1');
  assert.ok(work.includes("BUILD='"+version.build+"'"));
  assert.ok(sw.includes("PREFIX+'"+version.build+"'"));
});
