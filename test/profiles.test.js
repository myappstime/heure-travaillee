import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
test('Aucun accès aux profils',async()=>{
 for(const file of ['index.html','support.js','account.js','sw.js'])
 assert.doesNotMatch(await readFile(new URL('../'+file,import.meta.url),'utf8'),/profileHeader|profileAccount|profiles\.js|ht_member_profiles|memberProfileDialog/);
});