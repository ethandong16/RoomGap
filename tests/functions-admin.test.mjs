import test from 'node:test';
import assert from 'node:assert/strict';
import {createAdminSession} from '../functions/_admin.js';
import {onRequestGet as readSession} from '../functions/api/admin/session.js';
import {onRequestPost as triggerCollection} from '../functions/api/admin/collection/trigger.js';
import {onRequestGet as readCollectionStatus} from '../functions/api/admin/collection/status.js';

const userAgent = 'RoomGap test browser';
const env = {ADMIN_SESSION_SECRET: 'session-secret-for-admin-tests'};

function request(path, {method = 'GET', cookie = '', agent = userAgent} = {}) {
  const headers = {'user-agent': agent};
  if (cookie) headers.cookie = cookie;
  return new Request(`https://roomgap.example${path}`, {method, headers});
}

async function sessionCookie(agent = userAgent) {
  const value = await createAdminSession('user-1', request('/admin', {agent}), env);
  return value.split(';', 1)[0];
}

test('session reports 401 without a passkey cookie and 200 with one', async () => {
  const anonymous = await readSession({request: request('/api/admin/session'), env});
  assert.equal(anonymous.status, 401);
  assert.deepEqual(await anonymous.json(), {authenticated: false});

  const signedIn = await readSession({request: request('/api/admin/session', {cookie: await sessionCookie()}), env});
  assert.equal(signedIn.status, 200);
  const payload = await signedIn.json();
  assert.equal(payload.authenticated, true);
  assert.equal(payload.method, 'passkey');
  assert.equal(payload.subject, 'user-1');
  assert.ok(Date.parse(payload.expiresAt) > Date.now());
});

test('session rejects a cookie replayed from another browser', async () => {
  const response = await readSession({request: request('/api/admin/session', {cookie: await sessionCookie(), agent: 'Different browser'}), env});
  assert.equal(response.status, 401);
});

test('session rejects a malformed cookie as unauthorized', async () => {
  const cookie = ['roomgap_admin_session', 'abc.@@@'].join('=');
  const response = await readSession({request: request('/api/admin/session', {cookie}), env});
  assert.equal(response.status, 401);
  assert.deepEqual(await response.json(), {authenticated: false});
});

test('session reports 503 when the session secret is missing', async () => {
  const response = await readSession({request: request('/api/admin/session'), env: {}});
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), {error: '管理认证尚未配置'});
});

test('collection routes reject requests without a passkey session before proxying', async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => { calls += 1; return new Response('{}'); };
  const collectionEnv = {...env, ROOMGAP_AUTH_URL: 'https://collector.example/', ROOMGAP_AUTH_TOKEN: 'collector-secret'};
  try {
    const trigger = await triggerCollection({request: request('/api/admin/collection/trigger', {method: 'POST'}), env: collectionEnv});
    assert.equal(trigger.status, 401);
    const status = await readCollectionStatus({request: request('/api/admin/collection/status'), env: collectionEnv});
    assert.equal(status.status, 401);
    assert.equal(calls, 0);
  } finally { globalThis.fetch = originalFetch; }
});

test('collection trigger forwards only the configured bearer token', async () => {
  const originalFetch = globalThis.fetch;
  let forwarded;
  globalThis.fetch = async (url, options) => {
    forwarded = {url, options};
    return new Response(JSON.stringify({accepted: true, status: 'started'}), {status: 202, headers: {'content-type': 'application/json'}});
  };
  try {
    const response = await triggerCollection({
      request: request('/api/admin/collection/trigger', {method: 'POST', cookie: await sessionCookie()}),
      env: {...env, ROOMGAP_AUTH_URL: 'https://collector.example/', ROOMGAP_AUTH_TOKEN: 'collector-secret'}
    });
    assert.equal(response.status, 202);
    assert.equal(forwarded.url, 'https://collector.example/trigger');
    assert.equal(forwarded.options.headers.Authorization, 'Bearer collector-secret');
    assert.deepEqual(await response.json(), {accepted: true, status: 'started'});
  } finally { globalThis.fetch = originalFetch; }
});

test('collection status forwards the collector payload with a passkey session', async () => {
  const originalFetch = globalThis.fetch;
  let forwarded;
  globalThis.fetch = async (url, options) => {
    forwarded = {url, options};
    return new Response(JSON.stringify({active: false, status: 'idle'}), {status: 200, headers: {'content-type': 'application/json'}});
  };
  try {
    const response = await readCollectionStatus({
      request: request('/api/admin/collection/status', {cookie: await sessionCookie()}),
      env: {...env, ROOMGAP_AUTH_URL: 'https://collector.example/', ROOMGAP_AUTH_TOKEN: 'collector-secret'}
    });
    assert.equal(response.status, 200);
    assert.equal(forwarded.url, 'https://collector.example/status');
    assert.equal(forwarded.options.headers.Authorization, 'Bearer collector-secret');
    assert.deepEqual(await response.json(), {active: false, status: 'idle'});
  } finally { globalThis.fetch = originalFetch; }
});
