const sessionCookie = 'roomgap_admin_session';
const stateCookie = 'roomgap_admin_oidc';
const sessionDays = 15;
const sessionSeconds = sessionDays * 24 * 60 * 60;
const stateSeconds = 600;
const cacheTtlMs = 10 * 60 * 1000;
const jwksRefetchMs = 60 * 1000;

const encoder = new TextEncoder();
const metadataCache = new Map();
const jwksCache = new Map();
const jwksRefetchedAt = new Map();

function base64url(value) {
  const bytes = typeof value === 'string' ? encoder.encode(value) : new Uint8Array(value);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

function fromBase64url(value) {
  const padded = String(value).replaceAll('-', '+').replaceAll('_', '/');
  return atob(padded + '='.repeat((4 - padded.length % 4) % 4));
}

function hex(buffer) {
  return [...new Uint8Array(buffer)].map(value => value.toString(16).padStart(2, '0')).join('');
}

async function digest(value) {
  return hex(await crypto.subtle.digest('SHA-256', encoder.encode(value)));
}

export function constantTimeEqual(left, right) {
  if (typeof left !== 'string' || typeof right !== 'string' || left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) difference |= left.charCodeAt(index) ^ right.charCodeAt(index);
  return difference === 0;
}

function randomToken(bytes = 32) {
  const value = new Uint8Array(bytes);
  crypto.getRandomValues(value);
  return base64url(value);
}

function cookies(request) {
  return Object.fromEntries((request.headers.get('cookie') || '').split(';').map(value => value.trim()).filter(Boolean).map(value => {
    const separator = value.indexOf('=');
    return separator < 1 ? ['', ''] : [value.slice(0, separator), value.slice(separator + 1)];
  }).filter(([name]) => name));
}

function cookieFlags(request) {
  return new URL(request.url).protocol === 'https:' ? '; Secure' : '';
}

async function hmacKey(secret) {
  return crypto.subtle.importKey('raw', encoder.encode(secret), {name: 'HMAC', hash: 'SHA-256'}, false, ['sign', 'verify']);
}

async function signValue(payload, secret) {
  const body = base64url(JSON.stringify(payload));
  const signature = await crypto.subtle.sign('HMAC', await hmacKey(secret), encoder.encode(body));
  return `${body}.${base64url(signature)}`;
}

async function verifyValue(value, secret) {
  if (typeof value !== 'string') return null;
  const [body, signature] = value.split('.');
  if (!body || !signature) return null;
  let signatureBytes;
  try { signatureBytes = Uint8Array.from(fromBase64url(signature), character => character.charCodeAt(0)); } catch { return null; }
  const valid = await crypto.subtle.verify('HMAC', await hmacKey(secret), signatureBytes, encoder.encode(body));
  if (!valid) return null;
  try { return JSON.parse(fromBase64url(body)); } catch { return null; }
}

export function sessionConfigured(env) {
  return Boolean(env?.ADMIN_SESSION_SECRET);
}

export function oidcConfigured(env) {
  return Boolean(env?.OIDC_ISSUER && env?.OIDC_CLIENT_ID && env?.OIDC_CLIENT_SECRET && env?.ADMIN_SESSION_SECRET && env?.ADMIN_OIDC_SUBJECTS);
}

export function adminConfigError() {
  return new Response(JSON.stringify({error: '管理认证尚未配置'}), {status: 503, headers: {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  }});
}

export function oidcRedirectUri(request) {
  return new URL('/api/admin/auth/callback', request.url).href;
}

export function adminOrigin(request) {
  return new URL('/', request.url).href.replace(/\/$/, '');
}

export async function createAdminSession(subject, request, env, now = Date.now()) {
  const payload = {
    sub: subject,
    ua: await digest(request.headers.get('user-agent') || 'unknown'),
    iat: now,
    exp: now + sessionSeconds * 1000
  };
  const value = await signValue(payload, env.ADMIN_SESSION_SECRET);
  return `${sessionCookie}=${value}; Path=/; Max-Age=${sessionSeconds}; HttpOnly; SameSite=Strict${cookieFlags(request)}`;
}

export function clearAdminSession(request) {
  return `${sessionCookie}=; Path=/; Max-Age=0; HttpOnly; SameSite=Strict${cookieFlags(request)}`;
}

export async function authenticateAdmin(request, env, {now = Date.now()} = {}) {
  if (!env?.ADMIN_SESSION_SECRET) return {authenticated: false};
  const value = cookies(request)[sessionCookie];
  if (!value) return {authenticated: false};
  const payload = await verifyValue(value, env.ADMIN_SESSION_SECRET);
  if (!payload || typeof payload.sub !== 'string' || !payload.sub) return {authenticated: false};
  if (!Number.isFinite(payload.exp) || payload.exp <= now) return {authenticated: false};
  const userAgentHash = await digest(request.headers.get('user-agent') || 'unknown');
  if (!constantTimeEqual(userAgentHash, payload.ua || '')) return {authenticated: false};
  return {authenticated: true, method: 'passkey', subject: payload.sub, expiresAt: new Date(payload.exp).toISOString()};
}

export async function requireAdmin(request, env) {
  const session = await authenticateAdmin(request, env);
  return session.authenticated ? {session} : {error: new Response(JSON.stringify({error: '需要有效的管理授权'}), {status: 401, headers: {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  }})};
}

function adminSubjects(env) {
  return String(env?.ADMIN_OIDC_SUBJECTS || '').split(',').map(value => value.trim()).filter(Boolean);
}

export function subjectAllowed(subject, env) {
  return adminSubjects(env).some(candidate => constantTimeEqual(candidate, subject));
}

async function fetchJson(url, options = {}) {
  const response = await fetch(url, {...options, signal: AbortSignal.timeout(10000), headers: {accept: 'application/json', ...(options.headers || {})}});
  if (!response.ok) throw new Error(`fetch ${url} failed with ${response.status}`);
  return response.json();
}

export async function discover(issuer, now = Date.now()) {
  const cached = metadataCache.get(issuer);
  if (cached && cached.expires > now) return cached.value;
  const value = await fetchJson(`${String(issuer).replace(/\/+$/, '')}/.well-known/openid-configuration`);
  if (!value?.authorization_endpoint || !value?.token_endpoint || !value?.jwks_uri) throw new Error('invalid discovery document');
  metadataCache.set(issuer, {value, expires: now + cacheTtlMs});
  return value;
}

async function loadJwks(issuer, jwksUri, {force = false, now = Date.now()} = {}) {
  const cached = jwksCache.get(issuer);
  if (!force && cached && cached.expires > now) return cached.value;
  const value = await fetchJson(jwksUri);
  jwksCache.set(issuer, {value, expires: now + cacheTtlMs});
  jwksRefetchedAt.set(issuer, now);
  return value;
}

export async function verifyIdToken(idToken, {issuer, clientId, nonce, now = Date.now()} = {}) {
  const parts = typeof idToken === 'string' ? idToken.split('.') : [];
  if (parts.length !== 3) throw new Error('malformed id token');
  let header;
  let claims;
  try {
    header = JSON.parse(fromBase64url(parts[0]));
    claims = JSON.parse(fromBase64url(parts[1]));
  } catch { throw new Error('malformed id token'); }
  if (header.alg !== 'RS256') throw new Error('unsupported algorithm');
  const metadata = await discover(issuer, now);
  const usableKey = key => key?.kid === header.kid && key?.kty === 'RSA' && (!key.use || key.use === 'sig');
  let jwks = await loadJwks(issuer, metadata.jwks_uri, {now});
  let jwk = (jwks.keys || []).find(usableKey);
  if (!jwk) {
    const last = jwksRefetchedAt.get(issuer) || 0;
    if (now - last >= jwksRefetchMs) {
      jwks = await loadJwks(issuer, metadata.jwks_uri, {force: true, now});
      jwk = (jwks.keys || []).find(usableKey);
    }
  }
  if (!jwk) throw new Error('unknown signing key');
  const key = await crypto.subtle.importKey('jwk', jwk, {name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256'}, false, ['verify']);
  const signature = Uint8Array.from(fromBase64url(parts[2]), character => character.charCodeAt(0));
  const valid = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, signature, encoder.encode(`${parts[0]}.${parts[1]}`));
  if (!valid) throw new Error('bad signature');
  if (claims.iss !== String(issuer).replace(/\/+$/, '')) throw new Error('issuer mismatch');
  const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!audiences.includes(clientId)) throw new Error('audience mismatch');
  if (audiences.length > 1 && claims.azp !== clientId) throw new Error('authorized party mismatch');
  if (!Number.isFinite(claims.exp) || claims.exp * 1000 <= now - 60000) throw new Error('expired id token');
  if (Number.isFinite(claims.iat) && claims.iat * 1000 > now + 60000) throw new Error('id token issued in the future');
  if (nonce && !constantTimeEqual(claims.nonce || '', nonce)) throw new Error('nonce mismatch');
  if (typeof claims.sub !== 'string' || !claims.sub) throw new Error('missing subject');
  return claims;
}

export async function createState(request, env, now = Date.now()) {
  const state = {
    state: randomToken(),
    nonce: randomToken(),
    verifier: randomToken(48),
    exp: now + stateSeconds * 1000
  };
  const value = await signValue({...state, state: state.state}, env.ADMIN_SESSION_SECRET);
  const challenge = base64url(await crypto.subtle.digest('SHA-256', encoder.encode(state.verifier)));
  const setCookie = `${stateCookie}=${value}; Path=/api/admin/auth; Max-Age=${stateSeconds}; HttpOnly; SameSite=Lax${cookieFlags(request)}`;
  return {state, challenge, setCookie};
}

export async function readState(request, env, now = Date.now()) {
  const value = cookies(request)[stateCookie];
  if (!value) return null;
  const parsed = await verifyValue(value, env.ADMIN_SESSION_SECRET);
  if (!parsed || !Number.isFinite(parsed.exp) || parsed.exp <= now) return null;
  return parsed;
}

export function clearState(request) {
  return `${stateCookie}=; Path=/api/admin/auth; Max-Age=0; HttpOnly; SameSite=Lax${cookieFlags(request)}`;
}

export async function exchangeCode(code, redirectUri, verifier, env) {
  const metadata = await discover(env.OIDC_ISSUER);
  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    code,
    redirect_uri: redirectUri,
    client_id: env.OIDC_CLIENT_ID,
    client_secret: env.OIDC_CLIENT_SECRET,
    code_verifier: verifier
  });
  return fetchJson(metadata.token_endpoint, {method: 'POST', headers: {'content-type': 'application/x-www-form-urlencoded'}, body: body.toString()});
}
