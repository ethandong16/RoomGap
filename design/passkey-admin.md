# Design — Pocket ID passkey admin (RoomGap)

Branch `feat/passkey-admin`, baseline 86/86 tests green.
Goal: `/admin` is reachable only through a Pocket ID passkey at `https://id.ymdong.eu.org`; no token or password path remains in the UI or API. Production origin is `https://roomgap.pages.dev`. `ANALYTICS_ADMIN_TOKEN` is removed.

## 1. Session model — signed stateless cookie

Cookie `roomgap_admin_session = <base64url(payload)>.<base64url(HMAC-SHA256)>`, payload `{sub, ua, iat, exp}`.
Flags: `HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=1296000` (15 days, same as the old trusted-device UX).
`ua` = first 16 hex of SHA-256(User-Agent), keeping device binding.
Verify: format, constant-time signature compare under `ADMIN_SESSION_SECRET` (`crypto.subtle` HMAC), `exp > now`, UA match. No D1 read, no per-request schema.

Rejected: a D1 trusted-device row keyed to `sub` — a migration, a write per login, and a D1 round-trip per request for no assurance gain. Kill switch is rotating `ADMIN_SESSION_SECRET` (logs out everyone).

## 2. Token verification — local RS256 via WebCrypto

Order: discovery (cached 10 min per isolate, in-flight promise coalesced) → JWKS (cached 10 min; unknown `kid` triggers one refetch, rate-limited to one per 60 s) → `header.alg === 'RS256'` → JWK `kty:'RSA'`, `kid` match, `use` absent or `'sig'` → `crypto.subtle.verify('RSASSA-PKCS1-v1_5', ...)` → `iss === OIDC_ISSUER` → `aud` contains `OIDC_CLIENT_ID` (if `aud` is an array, `azp` must equal it) → `exp > now - 60s` → `iat <= now + 60s` → `nonce` constant-time equals the state-cookie nonce → `sub` non-empty and in `ADMIN_OIDC_SUBJECTS`.

Verification runs once per login, never per dashboard request. Cold isolate pays one discovery + one JWKS fetch. Unknown-`kid` rate limit prevents attacker-driven JWKS storms. Clock skew allowed 60 s.

Rejected: the userinfo endpoint with the access token — an extra network dependency at login that validates neither signature, nonce, `aud`, nor `iss`.

## 3. Pure passkey — remove the header-token path entirely

Delete `adminTokenAuthorized` (`_admin.js`) and `authorized` (`_analytics.js`; zero importers). No `Authorization` or `x-roomgap-admin-token` handling remains. There is no in-repo CLI using the token; the only callers are tests.

## 4. Callback and flow routes

New files under `functions/api/admin/auth/`:

- `login.js` — GET. Generate state/nonce/verifier (32 random bytes each, base64url). Set `roomgap_admin_oidc` = HMAC-signed `{state, nonce, verifier}` with `Path=/api/admin/auth; Max-Age=600; HttpOnly; Secure; SameSite=Lax`. 302 to `${authorization_endpoint}?response_type=code&client_id=…&redirect_uri=${origin}/api/admin/auth/callback&scope=openid%20profile%20email&state=…&nonce=…&code_challenge=…&code_challenge_method=S256`.
  `redirect_uri` derives from `request.url` origin (covers pages.dev, previews, localhost:8788).
- `callback.js` — GET. Require `code` and state; constant-time compare against the state cookie. Missing/mismatch → 302 `/admin?auth=state`, no session, token endpoint not called. Exchange the code at `token_endpoint` via form POST (`client_secret_post`, 10 s timeout). Verify per §2. Check `sub` allowlist. Append two `Set-Cookie`s (session; clear state) and 302 `/admin`. IdP error → `?auth=denied`; verify failure → `?auth=verify`; allowlist → `?auth=forbidden`; transport → `?auth=unavailable`. Never render raw errors.
- `logout.js` — POST, idempotent. Clears the session cookie; 200 `{logoutUrl}` = `end_session_endpoint?client_id=…&post_logout_redirect_uri=${origin}/admin` (falls back to `${origin}/admin`).

State lives in a 10-minute cookie, not D1. `SameSite=Lax` is required on the state cookie because the callback is a cross-site top-level navigation; the session cookie stays `Strict`.
Rejected: GET logout — any third-party page could log the admin out; POST matches the existing fetch-based button.

## 5. What to delete

| Where | Delete |
| --- | --- |
| `functions/_admin.js` | device credential, token check, `ensureAdminSchema`, `createTrustedDevice`, `revokeTrustedDevice`, all `admin_trusted_devices` SQL, token header branch |
| `functions/_analytics.js` | `authorized()` |
| `functions/api/admin/session.js` | `onRequestPost`, `onRequestDelete` |
| `site/admin.html` | `#auth-form`, `#admin-token`, `.token-row` markup |
| `site/admin.mjs` | submit listener, `admin-token` references |
| `site/admin.css` | `#auth-form`, `.token-row`, `input` rules; prune those selectors from the 900 px media query, coarse-pointer rule and `@supports` list (keep `.auth-panel`, `.auth-icon`) |
| `docs/deployment.md` | `ANALYTICS_ADMIN_TOKEN` row, token step, `0002` migration command, trusted-device paragraph |
| `README.md:33` | token wording |
| `tests/functions-admin.test.mjs` | fake D1 `AdminStatement`/`AdminDB`, token tests (rewrite file around passkey sessions) |

Keep `migrations/0002_admin_trusted_devices.sql` as history; do not add a drop migration.

## 6. Frontend

Replace the `#auth-form` block with:

```html
<div class="auth-actions">
  <a class="passkey-button" href="/api/admin/auth/login">使用 Passkey 登录</a>
  <p id="auth-error" class="form-error" role="alert"></p>
</div>
```

Heading `验证管理员身份`; copy `通过 Pocket ID 通行密钥登录；一次验证后这台浏览器将在 15 天内保持登录。`
Use a link, not a fetch: login is a top-level navigation to the IdP and works without JS.
`checkSession()`: 200 → dashboard; 401 → `showLogin()`; 503 → `showLogin('管理认证尚未配置')`; network → `showLogin('无法连接管理认证服务')`. Map `?auth=` values to Chinese messages, then `history.replaceState` strips it. Logout: `POST /api/admin/auth/logout`, then `location.href = logoutUrl`; on fetch failure still `showLogin()`. No `localStorage`/`sessionStorage`.

## 7. Env vars

| Name | Type | Value |
| --- | --- | --- |
| `DB` | D1 binding | `roomgap-analytics` (unchanged) |
| `OIDC_ISSUER` | plain | `https://id.ymdong.eu.org` |
| `OIDC_CLIENT_ID` | plain | `roomgap` |
| `OIDC_CLIENT_SECRET` | Secret | Pocket ID client secret (rotated, pasted only into Pages) |
| `ADMIN_SESSION_SECRET` | Secret | `openssl rand -base64 48` |
| `ADMIN_OIDC_SUBJECTS` | plain | comma-separated Pocket ID user UUIDs (`7107d7a4-921e-4efc-bab3-ce3c2c56e993`) |
| `ROOMGAP_AUTH_URL`, `ROOMGAP_AUTH_TOKEN` | unchanged | as today |

## 8. Test plan (no live IdP)

Generate one RSA keypair per test file, export the public JWK with `kid:'test-key'`, fake `globalThis.fetch` for discovery/JWKS/token, sign id_tokens with `crypto.subtle.sign`. Export `createAdminSession`/`verifyValue` and accept `now`.

New `tests/functions-auth.test.mjs`: login redirect + state cookie flags; happy callback (session cookie, 302 /admin, GET session 200 `method:'passkey'`, summary 200); state missing/mismatch (no token call); nonce/iss/aud mismatch; bad signature, `alg:none`, `alg:HS256`; expired token; unknown-kid refetch rate limit; `sub` not allowlisted; token/discovery failure → `auth=unavailable`; missing config → 503; expired/tampered/UA-changed session → 401; logout clears cookie and returns end-session URL.

Rewrite `tests/functions-admin.test.mjs` around session cookies. Update `tests/functions-analytics.test.mjs` auth fixture. Update `tests/admin-browser.mjs` mock. Add the new test file to `package.json` `test`.

## 9. Rollout

1. Add the six Pages env vars (Production) while the old code still runs.
2. Push to `main`; wait for the Pages deploy.
3. Verify `/admin` end to end, including one real login.
4. Delete `ANALYTICS_ADMIN_TOKEN`.
5. Pull on the collector checkout (`/root/RoomGap`) so its data pushes stay fast-forward.

## 10. Rejected alternatives

| Option | Why rejected | Chosen |
| --- | --- | --- |
| D1 session row keyed to `sub` | schema + write per login + read per request, no extra assurance | signed HMAC cookie |
| Userinfo instead of id_token verification | extra dependency, no signature/nonce/aud/iss checks | local RS256 |
| Keep `Authorization: Bearer` for automation | second credential type, no in-repo caller | remove |
| State/nonce/verifier in D1 | schema, cleanup, DB dependency in login | 10-min signed cookie |
| `SameSite=Strict` on the state cookie | not sent on the cross-site callback navigation | Lax for state |
| Keep cookie name `roomgap_admin_device` | old cookies would read as sessions | `roomgap_admin_session` |
| Store id_token for `id_token_hint` | large cookie, leakage surface | `client_id` + `post_logout_redirect_uri` |
