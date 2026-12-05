import {adminOrigin, clearAdminSession, discover} from '../../../_admin.js';

export async function onRequestPost({request, env}) {
  const origin = adminOrigin(request);
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Set-Cookie': clearAdminSession(request),
    'X-Content-Type-Options': 'nosniff'
  };
  let logoutUrl = `${origin}/admin`;
  try {
    const metadata = await discover(env.OIDC_ISSUER);
    if (metadata.end_session_endpoint) {
      const target = new URL(metadata.end_session_endpoint);
      target.searchParams.set('client_id', env.OIDC_CLIENT_ID);
      target.searchParams.set('post_logout_redirect_uri', `${origin}/admin`);
      logoutUrl = target.href;
    }
  } catch {}
  return new Response(JSON.stringify({logoutUrl}), {status: 200, headers});
}
