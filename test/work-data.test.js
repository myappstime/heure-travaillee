import assert from 'node:assert/strict';
import { test } from 'node:test';
import { equal, mergeData, validData } from '../work-data.js';

const photo = 'data:image/jpeg;base64,ZW50cmVlLWFuY2llbm5l';
const first = '2026-12-09';
const second = '2026-12-10';
const base = { settings: { rate: 17, mon: 8 }, entries: {}, driving: {}, preferences: {} };

test('l’import conserve les photos, le pointage et les jours déjà synchronisés', () => {
  const photoEntry = { interventions: [{ name: 'SAV', photos: [photo] }], pause: false };
  const legacy = { ...base, entries: { [first]: photoEntry }, running: { day: first, start: '08:00' } };
  const cloud = { ...base, entries: { [second]: { w: 480 } }, settings: { rate: 19, mon: 8 } };
  const result = mergeData(base, legacy, cloud);
  assert.deepEqual(result.conflicts, []);
  assert.deepEqual(result.data.entries, { [first]: photoEntry, [second]: { w: 480 } });
  assert.equal(result.data.settings.rate, 19);
  assert.deepEqual(result.data.running, legacy.running);
  assert.deepEqual(mergeData(base, legacy, result.data).data, result.data);
});

test('la fusion suit les suppressions et demande un choix pour une journée concurrente', () => {
  const saved = { ...base, entries: { [first]: { w: 60 }, [second]: { w: 120 } } };
  const here = { ...base, entries: { [first]: { w: 180 } } };
  const there = { ...saved, settings: { rate: 20, mon: 8 }, entries: { ...saved.entries, [first]: { w: 240 } } };
  const { conflicts } = mergeData(saved, here, there);
  assert.deepEqual(conflicts.map(c => c.path), [['entries', first]]);
  const resolved = mergeData(saved, here, there, { [conflicts[0].key]: 'remote' });
  assert.deepEqual(resolved.data.entries, { [first]: { w: 240 } });
  assert.deepEqual(resolved.data.settings, there.settings);
  assert.deepEqual(resolved.conflicts, []);
});

test('la comparaison ignore l’ordre des clés JSON et conserve les champs historiques', () => {
  assert.ok(equal({ a: [1, { z: 2, b: null }], q: 4 }, { q: 4, a: [1, { b: null, z: 2 }] }));
  assert.ok(validData({ settings: {}, entries: { [first]: { oldField: 0 } } }));
  assert.equal(validData({ settings: {}, entries: { [first]: null } }), false);
});
