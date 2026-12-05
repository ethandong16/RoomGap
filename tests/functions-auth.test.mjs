import test from 'node:test';
import assert from 'node:assert/strict';
import {createAdminSession, createState, verifyIdToken} from '../functions/_admin.js';
import {onRequestGet as login} from '../functions/api/admin/auth/login.js';
import {onRequestGet as callback} from '../functions/api/admin/auth/callback.js';
import {onRequestPost as logout} from '../functions/api/admin/auth/logout.js';
import {onRequestGet as sessionRoute} from '../functions/api/admin/session.js';
import {onRequestGet as summaryRoute} from '../functions/api/analytics/summary.js';

const userAgent = 'RoomGap auth test browser';
const encoder = new TextEncoder();

async function generateKeyPair() {
  return crypto.subtle.generateKey({
    name: 'RSASSA-PKCS1-v1_5',
    modulusLength: 2048,
    publicExponent: new Uint8Array([1, 0, 1]),
    hash: 'SHA-256'
  }, true, ['sign', 'verify']);
}

const keyPair = await generateKeyPair();
const otherKeyPair = await generateKeyPair();
const publicJwk = {...await crypto.subtle.exportKey('jwk', keyPair.publicKey), kid: 'test-key', use: 'sig', alg: 'RS256'};

const base64url = value => Buffer.from(value).toString('base64url');
const encoded = value => base64url(JSON.stringify(value));

async function signIdToken(claims, {header = {alg: 'RS256', kid: 'test-key'}, key = keyPair.privateKey} = {}) {
  const body = `${encoded(header)}.${encoded(claims)}`;
  const signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, encoder.encode(body));
  return `${body}.${base64url(signature)}`;
}

function unsignedToken(header, claims, signature = '') {
  return `${encoded(header)}.${encoded(claims)}.${signature}`;
}

function claimsFor(issuer, overrides = {}) {
  const now = Math.floor(Date.now() / 1000);
  return {iss: issuer, aud: 'roomgap-client', sub: 'user-1', nonce: 'test-nonce', exp: now + 300, iat: now, ...overrides};
}

class FakeStatement {
  constructor(sql) { this.sql = sql; this.values = []; }
  bind(...values) { this.values = values; return this; }
}

class FakeDB {
  constructor(results = []) { this.results = results; this.batches = []; }
  prepare(sql) { return new FakeStatement(sql); }
  async batch(statements) { this.batches.push(statements); return this.results; }
}

const baseEnv = (overrides = {}) => ({
  DB: new FakeDB(),
  OIDC_ISSUER: 'https://id-roomgap.test',
  OIDC_CLIENT_ID: 'roomgap-client',
  OIDC_CLIENT_SECRET: 'client-secret',
  ADMIN_SESSION_SECRET: 'session-secret-for-tests',
  ADMIN_OIDC_SUBJECTS: 'user-1',
  ...overrides
});

const jsonResponse = (status, body) => new Response(JSON.stringify(body), {status, headers: {'content-type': 'application/json'}});

function installIdp({issuer, jwks = [publicJwk], discoveryStatus = 200, tokenStatus = 200} = {}) {
  const calls = {discovery: 0, jwks: 0, token: 0, forms: []};
  let tokenHandler = () => ({});
  const metadata = {
    issuer,
    authorization_endpoint: `${issuer}/api/oidc/authorize`,
    token_endpoint: `${issuer}/api/oidc/token`,
    jwks_uri: `${issuer}/.well-known/jwks.json`,
    end_session_endpoint: `${issuer}/api/oidc/end-session`
  };
  const previous = globalThis.fetch;
  globalThis.fetch = async (input, options = {}) => {
    const url = String(input);
    if (url === `${issuer}/.well-known/openid-configuration`) {
      calls.discovery += 1;
      return jsonResponse(discoveryStatus, metadata);
    }
    if (url === metadata.jwks_uri) {
      calls.jwks += 1;
      return jsonResponse(200, {keys: jwks});
    }
    if (url === metadata.token_endpoint) {
      calls.token += 1;
      const form = new URLSearchParams(String(options.body || ''));
      calls.forms.push(form);
      return jsonResponse(tokenStatus, await tokenHandler(form));
    }
    throw new TypeError(`unexpected fetch ${url}`);
  };
  return {calls, metadata, setToken: handler => { tokenHandler = handler; }, restore: () => { globalThis.fetch = previous; }};
}

const loginRequest = () => new Request('https://roomgap.test/api/admin/auth/login', {headers: {'user-agent': userAgent}});

async function startLogin(env) {
  const response = await login({request: loginRequest(), env});
  assert.equal(response.status, 302);
  const location = new URL(response.headers.get('location'));
  const setCookie = response.headers.get('set-cookie') || '';
  return {
    response,
    location,
    setCookie,
    cookie: setCookie.split(';', 1)[0],
    state: location.searchParams.get('state'),
    nonce: location.searchParams.get('nonce'),
    redirectUri: location.searchParams.get('redirect_uri')
  };
}

function callbackRequest(flow, {query = {}, cookie = flow.cookie} = {}) {
  const url = new URL(flow.redirectUri);
  url.searchParams.set('code', 'test-code');
  url.searchParams.set('state', flow.state);
  for (const [key, value] of Object.entries(query)) {
    if (value === null) url.searchParams.delete(key);
    else url.searchParams.set(key, value);
  }
  const headers = {'user-agent': userAgent};
  if (cookie) headers.cookie = cookie;
  return new Request(url, {headers});
}

function assertAuthFailure(response, code) {
  assert.equal(response.status, 302);
  const location = new URL(response.headers.get('location'));
  assert.equal(`${location.origin}${location.pathname}`, 'https://roomgap.test/admin');
  assert.equal(location.searchParams.get('auth'), code);
  assert.equal(location.search, `?auth=${code}`);
}

async function rejectedCallback(issuer, makeToken, idpOptions = {}) {
  const idp = installIdp({issuer, ...idpOptions});
  try {
    const env = baseEnv({OIDC_ISSUER: issuer});
    const flow = await startLogin(env);
    idp.setToken(async () => ({id_token: await makeToken(flow, env)}));
    const response = await callback({request: callbackRequest(flow), env});
    return {response, calls: idp.calls};
  } finally {
    idp.restore();
  }
}

test('login redirects to Pocket ID with PKCE and sets the state cookie', async () => {
  const issuer = 'https://id-login.test';
  const idp = installIdp({issuer});
  try {
    const flow = await startLogin(baseEnv({OIDC_ISSUER: issuer}));
    assert.equal(flow.location.origin, issuer);
    assert.equal(flow.location.pathname, '/api/oidc/authorize');
    const params = flow.location.searchParams;
    assert.equal(params.get('response_type'), 'code');
    assert.equal(params.get('client_id'), 'roomgap-client');
    assert.equal(params.get('redirect_uri'), 'https://roomgap.test/api/admin/auth/callback');
    assert.equal(params.get('scope'), 'openid profile email');
    assert.equal(params.get('code_challenge_method'), 'S256');
    assert.ok(params.get('code_challenge'));
    assert.ok(params.get('state'));
    assert.ok(params.get('nonce'));
    assert.match(flow.setCookie, /^roomgap_admin_oidc=/);
    assert.match(flow.setCookie, /Path=\/api\/admin\/auth/);
    assert.match(flow.setCookie, /Max-Age=600/);
    assert.match(flow.setCookie, /HttpOnly/);
    assert.match(flow.setCookie, /Secure/);
    assert.match(flow.setCookie, /SameSite=Lax/);
    assert.equal(idp.calls.token, 0);
  } finally {
    idp.restore();
  }
});

test('login falls back to the admin page when discovery fails', async () => {
  const issuer = 'https://id-login-down.test';
  const idp = installIdp({issuer, discoveryStatus: 500});
  try {
    const response = await login({request: loginRequest(), env: baseEnv({OIDC_ISSUER: issuer})});
    assert.equal(response.status, 302);
    assert.equal(response.headers.get('location'), 'https://roomgap.test/admin?auth=unavailable');
    assert.equal(response.headers.get('set-cookie'), null);
  } finally {
    idp.restore();
  }
});

test('auth routes report missing configuration with 503', async () => {
  const loginResponse = await login({request: loginRequest(), env: {}});
  assert.equal(loginResponse.status, 503);
  assert.deepEqual(await loginResponse.json(), {error: '管理认证尚未配置'});
  const callbackResponse = await callback({
    request: new Request('https://roomgap.test/api/admin/auth/callback?code=test&state=test', {headers: {'user-agent': userAgent}}),
    env: {}
  });
  assert.equal(callbackResponse.status, 503);
  const sessionResponse = await sessionRoute({
    request: new Request('https://roomgap.test/api/admin/session', {headers: {'user-agent': userAgent}}),
    env: {DB: new FakeDB()}
  });
  assert.equal(sessionResponse.status, 503);
});

test('callback exchanges the code, verifies the id_token, and issues the passkey session', async () => {
  const issuer = 'https://id-happy.test';
  const idp = installIdp({issuer});
  try {
    const env = baseEnv({OIDC_ISSUER: issuer});
    const flow = await startLogin(env);
    idp.setToken(async () => ({id_token: await signIdToken(claimsFor(issuer, {nonce: flow.nonce}))}));
    const response = await callback({request: callbackRequest(flow), env});
    assert.equal(response.status, 302);
    assert.equal(response.headers.get('location'), 'https://roomgap.test/admin');
    const setCookies = response.headers.getSetCookie();
    assert.equal(setCookies.length, 2);
    const sessionCookie = setCookies.find(value => value.startsWith('roomgap_admin_session='));
    const clearedState = setCookies.find(value => value.startsWith('roomgap_admin_oidc='));
    assert.ok(sessionCookie);
    assert.ok(clearedState);
    assert.match(sessionCookie, /Path=\//);
    assert.match(sessionCookie, /Max-Age=1296000/);
    assert.match(sessionCookie, /HttpOnly/);
    assert.match(sessionCookie, /Secure/);
    assert.match(sessionCookie, /SameSite=Strict/);
    assert.match(clearedState, /Max-Age=0/);
    assert.equal(idp.calls.token, 1);
    const form = idp.calls.forms[0];
    assert.equal(form.get('grant_type'), 'authorization_code');
    assert.equal(form.get('code'), 'test-code');
    assert.equal(form.get('client_id'), 'roomgap-client');
    assert.equal(form.get('client_secret'), 'client-secret');
    assert.ok(form.get('code_verifier'));

    const cookie = sessionCookie.split(';', 1)[0];
    const sessionResponse = await sessionRoute({
      request: new Request('https://roomgap.test/api/admin/session', {headers: {cookie, 'user-agent': userAgent}}),
      env
    });
    assert.equal(sessionResponse.status, 200);
    const session = await sessionResponse.json();
    assert.equal(session.authenticated, true);
    assert.equal(session.method, 'passkey');
    assert.equal(session.subject, 'user-1');
    assert.ok(Date.parse(session.expiresAt) > Date.now() + 14 * 86400000);

    const summaryResponse = await summaryRoute({
      request: new Request('https://roomgap.test/api/analytics/summary?days=2', {headers: {cookie, 'user-agent': userAgent}}),
      env
    });
    assert.equal(summaryResponse.status, 200);
    assert.equal((await summaryResponse.json()).daily.length, 2);
  } finally {
    idp.restore();
  }
});

test('callback rejects a missing state cookie without calling the token endpoint', async () => {
  const issuer = 'https://id-state-missing.test';
  const idp = installIdp({issuer});
  try {
    const env = baseEnv({OIDC_ISSUER: issuer});
    const flow = await startLogin(env);
    const response = await callback({request: callbackRequest(flow, {cookie: null}), env});
    assertAuthFailure(response, 'state');
    assert.equal(idp.calls.token, 0);
    const cleared = response.headers.getSetCookie();
    assert.equal(cleared.length, 1);
    assert.match(cleared[0], /^roomgap_admin_oidc=;/);
    assert.match(cleared[0], /Max-Age=0/);
  } finally {
    idp.restore();
  }
});

test('callback rejects a mismatched state without calling the token endpoint', async () => {
  const issuer = 'https://id-state-mismatch.test';
  const idp = installIdp({issuer});
  try {
    const env = baseEnv({OIDC_ISSUER: issuer});
    const flow = await startLogin(env);
    const response = await callback({request: callbackRequest(flow, {query: {state: 'tampered-state'}}), env});
    assertAuthFailure(response, 'state');
    assert.equal(idp.calls.token, 0);
    assert.match(response.headers.getSetCookie()[0], /^roomgap_admin_oidc=;/);
  } finally {
    idp.restore();
  }
});

test('callback reports a cancelled Pocket ID login as denied', async () => {
  const issuer = 'https://id-denied.test';
  const idp = installIdp({issuer});
  try {
    const env = baseEnv({OIDC_ISSUER: issuer});
    const flow = await startLogin(env);
    const response = await callback({request: callbackRequest(flow, {query: {error: 'access_denied', code: null}}), env});
    assertAuthFailure(response, 'denied');
    assert.equal(idp.calls.token, 0);
  } finally {
    idp.restore();
  }
});

test('callback rejects a nonce mismatch', async () => {
  const issuer = 'https://id-nonce.test';
  const {response} = await rejectedCallback(issuer, flow => signIdToken(claimsFor(issuer, {nonce: `${flow.nonce}-wrong`})));
  assertAuthFailure(response, 'verify');
});

test('callback rejects a wrong issuer', async () => {
  const issuer = 'https://id-issuer.test';
  const {response} = await rejectedCallback(issuer, () => signIdToken(claimsFor('https://evil.example')));
  assertAuthFailure(response, 'verify');
});

test('callback rejects a wrong audience', async () => {
  const issuer = 'https://id-audience.test';
  const {response} = await rejectedCallback(issuer, () => signIdToken(claimsFor(issuer, {aud: 'other-client'})));
  assertAuthFailure(response, 'verify');
});

test('callback rejects a token signed with a second key', async () => {
  const issuer = 'https://id-bad-signature.test';
  const {response} = await rejectedCallback(issuer, () => signIdToken(claimsFor(issuer), {key: otherKeyPair.privateKey}));
  assertAuthFailure(response, 'verify');
});

test('callback rejects alg:none', async () => {
  const issuer = 'https://id-alg-none.test';
  const {response} = await rejectedCallback(issuer, () => unsignedToken({alg: 'none', kid: 'test-key'}, claimsFor(issuer)));
  assertAuthFailure(response, 'verify');
});

test('callback rejects alg:HS256', async () => {
  const issuer = 'https://id-alg-hs256.test';
  const {response} = await rejectedCallback(issuer, () => unsignedToken({alg: 'HS256', kid: 'test-key'}, claimsFor(issuer), 'not-a-real-signature'));
  assertAuthFailure(response, 'verify');
});

test('callback rejects an expired id_token', async () => {
  const issuer = 'https://id-expired.test';
  const {response} = await rejectedCallback(issuer, () => signIdToken(claimsFor(issuer, {exp: Math.floor(Date.now() / 1000) - 120})));
  assertAuthFailure(response, 'verify');
});

test('callback rejects a token response without an id_token', async () => {
  const issuer = 'https://id-no-token.test';
  const idp = installIdp({issuer});
  try {
    const env = baseEnv({OIDC_ISSUER: issuer});
    const flow = await startLogin(env);
    idp.setToken(() => ({}));
    const response = await callback({request: callbackRequest(flow), env});
    assertAuthFailure(response, 'verify');
  } finally {
    idp.restore();
  }
});

test('an unknown kid refetches JWKS once and is rate limited for 60 seconds', async () => {
  const issuer = 'https://id-unknown-kid.test';
  const idp = installIdp({issuer});
  try {
    const base = Date.now();
    const verify = token => verifyIdToken(token, {issuer, clientId: 'roomgap-client', nonce: 'test-nonce', now: base});
    await verify(await signIdToken(claimsFor(issuer)));
    assert.equal(idp.calls.jwks, 1);
    await assert.rejects(
      verifyIdToken(await signIdToken(claimsFor(issuer), {header: {alg: 'RS256', kid: 'unknown-key'}}), {issuer, clientId: 'roomgap-client', nonce: 'test-nonce', now: base + 61000}),
      /unknown signing key/
    );
    assert.equal(idp.calls.jwks, 2);
    await assert.rejects(
      verifyIdToken(await signIdToken(claimsFor(issuer), {header: {alg: 'RS256', kid: 'another-unknown-key'}}), {issuer, clientId: 'roomgap-client', nonce: 'test-nonce', now: base + 91000}),
      /unknown signing key/
    );
    assert.equal(idp.calls.jwks, 2);
  } finally {
    idp.restore();
  }
});

test('a JWKS key marked for encryption is not used to verify id_tokens', async () => {
  const issuer = 'https://id-encryption-key.test';
  const idp = installIdp({issuer, jwks: [{...publicJwk, use: 'enc'}]});
  try {
    await assert.rejects(
      verifyIdToken(await signIdToken(claimsFor(issuer)), {issuer, clientId: 'roomgap-client', nonce: 'test-nonce'}),
      /unknown signing key/
    );
  } finally {
    idp.restore();
  }
});

test('callback rejects a subject outside ADMIN_OIDC_SUBJECTS as forbidden', async () => {
  const issuer = 'https://id-forbidden.test';
  const {response} = await rejectedCallback(issuer, flow => signIdToken(claimsFor(issuer, {nonce: flow.nonce, sub: 'somebody-else'})));
  assertAuthFailure(response, 'forbidden');
});

test('callback reports a token endpoint failure as unavailable', async () => {
  const issuer = 'https://id-token-down.test';
  const {response} = await rejectedCallback(issuer, () => signIdToken(claimsFor(issuer)), {tokenStatus: 500});
  assertAuthFailure(response, 'unavailable');
});

test('callback reports a discovery failure as unavailable', async () => {
  const issuer = 'https://id-discovery-down.test';
  const idp = installIdp({issuer, discoveryStatus: 500});
  try {
    const env = baseEnv({OIDC_ISSUER: issuer});
    const stateRequest = loginRequest();
    const {state, setCookie} = await createState(stateRequest, env);
    const url = new URL('https://roomgap.test/api/admin/auth/callback');
    url.searchParams.set('code', 'test-code');
    url.searchParams.set('state', state.state);
    const response = await callback({
      request: new Request(url, {headers: {cookie: setCookie.split(';', 1)[0], 'user-agent': userAgent}}),
      env
    });
    assertAuthFailure(response, 'unavailable');
  } finally {
    idp.restore();
  }
});

test('session cookies that are expired, tampered with, or from another User-Agent are rejected', async () => {
  const env = baseEnv();
  const request = new Request('https://roomgap.test/api/admin/session', {headers: {'user-agent': userAgent}});
  const sessionRequest = cookie => new Request('https://roomgap.test/api/admin/session', {headers: {cookie, 'user-agent': userAgent}});
  const valid = (await createAdminSession('user-1', request, env)).split(';', 1)[0];
  assert.equal((await sessionRoute({request: sessionRequest(valid), env})).status, 200);
  const expired = (await createAdminSession('user-1', request, env, Date.now() - 16 * 86400000)).split(';', 1)[0];
  assert.equal((await sessionRoute({request: sessionRequest(expired), env})).status, 401);
  const [name, value] = valid.split('=', 2);
  const [body, signature] = value.split('.');
  const tampered = `${name}=${body.slice(0, -1)}${body.at(-1) === 'A' ? 'B' : 'A'}.${signature}`;
  assert.equal((await sessionRoute({request: sessionRequest(tampered), env})).status, 401);
  const otherBrowser = (await createAdminSession('user-1', new Request('https://roomgap.test/api/admin/session', {headers: {'user-agent': 'Another browser'}}), env)).split(';', 1)[0];
  assert.equal((await sessionRoute({request: sessionRequest(otherBrowser), env})).status, 401);
  assert.equal((await sessionRoute({request: new Request('https://roomgap.test/api/admin/session', {headers: {'user-agent': userAgent}}), env})).status, 401);
});

test('logout clears the session cookie and returns the Pocket ID end-session URL', async () => {
  const issuer = 'https://id-logout.test';
  const idp = installIdp({issuer});
  try {
    const response = await logout({request: new Request('https://roomgap.test/api/admin/auth/logout', {method: 'POST'}), env: baseEnv({OIDC_ISSUER: issuer})});
    assert.equal(response.status, 200);
    assert.match(response.headers.get('set-cookie'), /^roomgap_admin_session=;/);
    assert.match(response.headers.get('set-cookie'), /Max-Age=0/);
    const {logoutUrl} = await response.json();
    const url = new URL(logoutUrl);
    assert.equal(`${url.origin}${url.pathname}`, `${issuer}/api/oidc/end-session`);
    assert.equal(url.searchParams.get('client_id'), 'roomgap-client');
    assert.equal(url.searchParams.get('post_logout_redirect_uri'), 'https://roomgap.test/admin');
  } finally {
    idp.restore();
  }
});

test('logout falls back to the admin page when discovery fails', async () => {
  const issuer = 'https://id-logout-down.test';
  const idp = installIdp({issuer, discoveryStatus: 500});
  try {
    const response = await logout({request: new Request('https://roomgap.test/api/admin/auth/logout', {method: 'POST'}), env: baseEnv({OIDC_ISSUER: issuer})});
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {logoutUrl: 'https://roomgap.test/admin'});
    assert.match(response.headers.get('set-cookie'), /Max-Age=0/);
  } finally {
    idp.restore();
  }
});
