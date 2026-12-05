import {adminConfigError, authenticateAdmin, sessionConfigured} from '../../_admin.js';
import {json} from '../../_analytics.js';

export async function onRequestGet({request, env}) {
  if (!sessionConfigured(env)) return adminConfigError();
  const session = await authenticateAdmin(request, env);
  return session.authenticated
    ? json({authenticated: true, method: session.method, expiresAt: session.expiresAt, subject: session.subject})
    : json({authenticated: false}, 401);
}
