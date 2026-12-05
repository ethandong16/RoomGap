import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {startServer} from '../scripts/serve-site.mjs';
test('standalone dist serves modules and data, never project or browser files',async t=>{
  const server=await startServer({port:0});t.after(()=>server.close());
  assert.equal(server.address().address,'0.0.0.0');
  const base=`http://127.0.0.1:${server.address().port}`;
  const page=await fetch(base);assert.equal(page.status,200);assert.match(await page.text(),/RoomGap/);
  assert.equal(page.headers.get('cache-control'),'no-cache');
  assert.equal(page.headers.get('x-content-type-options'),'nosniff');
  assert.equal(page.headers.get('referrer-policy'),'same-origin');
  const module=await fetch(`${base}/app.mjs`);assert.match(module.headers.get('content-type'),/javascript/);
  assert.equal(module.headers.get('cache-control'),'no-cache');
  const manifestRes=await fetch(`${base}/dataset.json`);
  assert.equal(manifestRes.headers.get('cache-control'),'no-cache');
  const {version}=await manifestRes.json();
  const rooms=await fetch(`${base}/data/${version}/rooms.json`);
  assert.match(rooms.headers.get('cache-control'),/immutable/);
  const coverage=await (await fetch(`${base}/data/${version}/coverage.json`)).json();
  assert.equal(coverage.complete,true);assert.ok(coverage.roomCount>0);
  assert.equal((await rooms.json()).length,coverage.roomCount);
  const [rootModel,distModel]=await Promise.all([
    readFile(new URL('../semester-model.mjs',import.meta.url)),
    readFile(new URL('../dist/semester-model.mjs',import.meta.url))
  ]);
  assert.equal(distModel.equals(rootModel),true);
  assert.equal((await fetch(`${base}/api/analytics/events`,{method:'POST',headers:{'content-type':'application/json'},body:'{}'})).status,405);
  assert.equal((await fetch(`${base}/api/analytics/summary`)).status,404);
  assert.equal((await fetch(`${base}/admin`)).status,404);
  assert.equal((await fetch(`${base}/admin.html`)).status,404);
  for(const resource of ['/package.json','/.roomgap-browser/Default/Cookies','/collect-api.mjs','/data/semester/manifest.json','/%2e%2e%5cpackage.json','/..%2fpackage.json'])assert.notEqual((await fetch(base+resource)).status,200);
  assert.equal((await fetch(base,{method:'POST'})).status,405);
});
