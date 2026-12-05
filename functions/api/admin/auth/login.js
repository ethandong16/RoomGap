import {adminConfigError, adminOrigin, createState, discover, oidcConfigured, oidcRedirectUri} from '../../../_admin.js';

function redirect(location, setCookie) {
  const headers = {'Location': location, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff'};
  if (setCookie) headers['Set-Cookie'] = setCookie;
  return new Response(null, {status: 302, headers});
}

export async function onRequestGet({request, env}) {
  if (!oidcConfigured(env)) return adminConfigError();
  const origin = adminOrigin(request);
  const {state, challenge, setCookie} = await createState(request, env);
  let metadata;
  try {
    metadata = await discover(env.OIDC_ISSUER);
  } catch {
    return redirect(`${origin}/admin?auth=unavailable`);
  }
  const target = new URL(metadata.authorization_endpoint);
  target.searchParams.set('response_type', 'code');
  target.searchParams.set('client_id', env.OIDC_CLIENT_ID);
  target.searchParams.set('redirect_uri', oidcRedirectUri(request));
  target.searchParams.set('scope', 'openid profile email');
  target.searchParams.set('state', state.state);
  target.searchParams.set('nonce', state.nonce);
  target.searchParams.set('code_challenge', challenge);
  target.searchParams.set('code_challenge_method', 'S256');
  return redirect(target.href, setCookie);
}
