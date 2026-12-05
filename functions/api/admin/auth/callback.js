import {
  adminConfigError, adminOrigin, clearState, constantTimeEqual, createAdminSession,
  exchangeCode, oidcConfigured, oidcRedirectUri, readState, subjectAllowed, verifyIdToken
} from '../../../_admin.js';

function loginFailure(origin, code, stateCookie) {
  const headers = {'Location': `${origin}/admin?auth=${code}`, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff'};
  if (stateCookie) headers['Set-Cookie'] = stateCookie;
  return new Response(null, {status: 302, headers});
}

function transportFailure(error) {
  if (error instanceof TypeError) return true;
  if (error?.name === 'AbortError' || error?.name === 'TimeoutError') return true;
  return typeof error?.message === 'string' && error.message.startsWith('fetch ');
}

export async function onRequestGet({request, env}) {
  if (!oidcConfigured(env)) return adminConfigError();
  const origin = adminOrigin(request);
  const url = new URL(request.url);
  const code = url.searchParams.get('code');
  const stateParam = url.searchParams.get('state');
  const idpError = url.searchParams.get('error');
  const state = await readState(request, env);
  if (!state || typeof state.state !== 'string' || !constantTimeEqual(stateParam || '', state.state)) {
    return loginFailure(origin, 'state', clearState(request));
  }
  if (idpError) return loginFailure(origin, 'denied', clearState(request));
  if (!code) return loginFailure(origin, 'state', clearState(request));
  try {
    const tokens = await exchangeCode(code, oidcRedirectUri(request), state.verifier, env);
    if (!tokens?.id_token) throw new Error('token response has no id_token');
    const claims = await verifyIdToken(tokens.id_token, {
      issuer: env.OIDC_ISSUER,
      clientId: env.OIDC_CLIENT_ID,
      nonce: state.nonce
    });
    if (!subjectAllowed(claims.sub, env)) return loginFailure(origin, 'forbidden', clearState(request));
    const headers = new Headers({'Location': `${origin}/admin`, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff'});
    headers.append('Set-Cookie', await createAdminSession(claims.sub, request, env));
    headers.append('Set-Cookie', clearState(request));
    return new Response(null, {status: 302, headers});
  } catch (error) {
    return loginFailure(origin, transportFailure(error) ? 'unavailable' : 'verify', clearState(request));
  }
}
