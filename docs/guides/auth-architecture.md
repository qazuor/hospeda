# Auth architecture — two Better Auth instances, one API

> Canonical reference for authentication across the web and the admin panel.
> HOS-2766 replaced the SPEC-182 shared session with **one Better Auth
> instance per app**. Covers the two instances, how the API picks one, the
> cookies and secrets, the admin login, the ban path, host provisioning, and
> the HOS-2766 cutover. Related: [auth-local-dev.md](./auth-local-dev.md)
> (local setup), ADR-028 / `docs/security/permission-model.md` (SPEC-169
> owner-scoping), `apps/api/docs/route-architecture.md` (API tiers and the
> surface rule), `.specs/HOS-2766-sesiones-separadas-web-admin/spec.md`.

## 1. The model in one paragraph

**The web and the admin keep separate sessions over the same tables.** The
API (`apps/api`) runs two Better Auth instances: `web` at `/api/auth` and
`admin` at `/api/admin-auth`. Both read and write the same `users`,
`account` and `session` tables, but each signs its cookies with its own
secret, uses its own cookie prefix, and stamps the `session` rows it creates
with its own `surface` (`web` | `admin`). One browser can therefore be signed
in as account A on the web and as staff account B on the admin, and signing
out of one never touches the other. Before HOS-2766 the apps shared one
session, so a login on one switched the account on the other.

| | `web` instance | `admin` instance |
|---|---|---|
| Base path | `/api/auth` (`WEB_AUTH_BASE_PATH`) | `/api/admin-auth` (`ADMIN_AUTH_BASE_PATH`) |
| Cookie prefix | `better-auth` (prod, local) / `hospeda-staging` (staging) | `hospeda-admin` / `hospeda-staging-admin` |
| Secret | `HOSPEDA_BETTER_AUTH_SECRET` | `HOSPEDA_BETTER_AUTH_ADMIN_SECRET` (must differ) |
| Plugins | `admin()`, `expo()`, sandbox guard, MCP (`jwt`, `oauthProvider`) | `admin()`, sandbox guard, session surface guard |
| Sign-in | email + password, Google, Facebook, sign-up | email + password only, no sign-up |
| `session.surface` | `web` | `admin` |
| Builder | `apps/api/src/lib/auth.ts` + `auth-base-options.ts` | `apps/api/src/lib/auth-admin.ts` |

The vocabulary (`AUTH_SURFACES`, `AUTH_SURFACE_HEADER`, both base paths and
the cookie prefixes) lives in `@repo/config` (`auth-surface.ts`,
`auth-session-cookie.ts`), shared by the API, the admin, the web and the e2e
suite.

## 2. How the API picks an instance

Better Auth's own endpoints are routed by mount: `/api/auth/*` goes to the
web instance and `/api/admin-auth/*` to the admin one
(`createBetterAuthRouter({ surface })`, mounted in
`apps/api/src/routes/index.ts`).

Every other route resolves the surface with the pure function
`resolveAuthSurface({ path, surfaceHeader })`
(`apps/api/src/lib/auth-surface.ts`), called by `authMiddleware`:

| # | Rule | Surface |
|---|------|---------|
| 1 | Path starts with `/api/v1/admin/` | `admin` (the header is ignored, even `web`) |
| 2 | `x-hospeda-surface` header, trimmed and lowercased, is exactly `admin` | `admin` |
| 3 | Anything else (no header, unknown value) | `web` |

`authMiddleware` reads the session with
`getAuthForSurface({ surface }).api.getSession(...)` and stores
`c.get('authSurface')`. Consequences:

- A web session on `/api/v1/admin/*` resolves as a guest, so the route
  answers 401 (AC-3).
- The admin sends `x-hospeda-surface: admin` on every request through
  `adminFetch` (`apps/admin/src/lib/api/admin-fetch.ts`), so routes shared by
  both apps (`/api/v1/public/auth/me`, `/api/v1/protected/*`) read the admin
  session. A guard (`apps/admin/test/guards/admin-fetch-surface-header.guard.test.ts`)
  fails on a raw `fetch(` elsewhere in `apps/admin/src`. The admin's Better
  Auth client needs no header: its base path already selects the instance.
- Forging the header only chooses which of the browser's OWN cookies is
  read. It is NOT a cross-site boundary: the admin cookie is scoped to the
  apex domain and the global CORS policy trusts the web origin with
  credentials, so a page on the web origin passes the preflight and the
  browser attaches the admin cookie.
- **Origin rule (HOS-2766 I-2).** When the resolved surface is `admin` and the
  request carries an `Origin` header, it must be the origin of
  `HOSPEDA_ADMIN_URL` (`lib/admin-origin-guard.ts`). Otherwise (web origin,
  `null`, a deep link, a look-alike host) `authMiddleware` does not resolve
  the admin session: the request is a guest and the route answers 401.
  `/api/admin-auth/*` answers 403 `FORBIDDEN` to a foreign `Origin`
  (`middlewares/admin-auth-origin-guard.ts`; `OPTIONS` passes), and the admin
  instance's `trustedOrigins` is the admin origin alone (no web origin, no
  `hospeda://`). A request with no `Origin` (admin SSR, server to server, e2e
  request contexts) keeps working.
  Limit: it relies on browsers sending `Origin` on cross-origin requests
  (every `fetch`/XHR with credentials does). A non-browser client can forge
  it, but then it holds its own cookies, not a victim's. Aliases in
  `HOSPEDA_EXTRA_TRUSTED_ORIGINS` are not admin origins, so an admin served
  from an alias host needs `HOSPEDA_ADMIN_URL` pointing at it.

### Defence in depth: the surface guard

Distinct secrets already stop a web token from validating on the admin. Two
more checks keep a misconfiguration (the same secret in both variables) from
reopening the hole:

1. `createSessionSurfaceGuard({ surface: 'admin' })`
   (`apps/api/src/lib/auth-session-surface-guard.ts`), a Better Auth plugin on
   the admin instance only. On every admin endpoint, including `get-session`
   and `sign-out`, a session whose `surface` is not `admin` answers 401
   `SESSION_SURFACE_MISMATCH`.
2. `authMiddleware` treats a session whose `surface` differs from the
   resolved one as a guest, on both surfaces.

`validateApiEnv()` also refuses to boot when the two secrets are equal or the
admin secret is shorter than 32 characters (AC-8).

## 3. Cookies, sessions and limits

- **Prefixes** come from `resolveAuthCookiePrefix({ deployEnv, surface })`.
  Staging and prod share the apex domain, so the admin prefix also differs per
  environment. Locally the prefixes differ too, so the sessions stay apart on
  `localhost` with no setup.
- **Cookie domain**: `crossSubDomainCookies.domain` is pinned to
  `hospeda.com.ar` in production (`apps/api/src/lib/auth-cookie-domain.ts`).
  Both instances' cookies are sent to every subdomain; each instance only
  reads its own prefix. No env var can rewrite the prod cookie domain.
- **Session cap per app (D-4)**: 10 sessions per user and surface. Opening an
  11th web session evicts the oldest web session and never an admin one, and
  the other way round. The `surface` column (migration
  `0290_hos2766_session_surface_and_user_block_privileged.sql`, `NOT NULL DEFAULT 'web'`) is written by
  `session.create.before` and cannot be set by a client.
- **Session lifetime** (`apps/api/src/lib/auth-session-policy.ts`, HOS-4417):
  a web session lasts 7 days and renews with use; an admin session lasts 12
  hours from sign-in and never renews. The web keeps a 5-minute signed cookie
  cache; the admin has none, so a closed session stops working at once.
- **Sign-in lockout** (`apps/api/src/middlewares/auth-lockout.ts`, HOS-4424):
  counted per app. One counter is per email and connection
  (`HOSPEDA_AUTH_LOCKOUT_MAX_ATTEMPTS`), the other per email from anywhere, ten
  times higher. A stranger failing with somebody's email locks only their own
  connection.
- **Rate limit**: the admin instance keeps its Better Auth rate-limit buckets
  in its own storage (`apps/api/src/lib/auth-rate-limit-storage.ts`), so
  exhausting web sign-ins does not lock the admin sign-in, and vice versa.
- **Disabled endpoints**: the admin instance exposes only `/sign-in/email`,
  `/sign-out`, `/get-session`, `/ok` and `/error` (plus the `admin()` plugin
  routes, which answer 403). Everything else answers 404, including the
  per-user `/list-sessions` and `/revoke-*-sessions`, which would delete web
  sessions from the admin (`ADMIN_AUTH_DISABLED_PATHS` in `auth-admin.ts`).
- **MCP** and **mobile** stay on the web instance; the MCP issuer is still
  `/api/auth`.

## 4. The admin login and access decisions

The admin has its own login page again: `apps/admin/src/routes/auth/signin.tsx`
(D-1). It renders `SignInForm` from `@repo/auth-ui` against the admin auth
client, with email and password only (D-2). Errors are mapped to translated
messages by `apps/admin/src/lib/auth-signin-errors.ts`. `?redirect=` is
honoured only for a relative admin path; anything else lands on `/pendientes`.

"Forgot your password?" reuses the web flow (D-3): the link opens
`{SITE_URL}/{locale}/auth/forgot-password/?callbackUrl={ADMIN_URL}/auth/signin`.
The web keeps `callbackUrl` only when its origin is exactly the site or admin
origin (`apps/web/src/lib/auth-reset-callback.ts`; not the broader
`validateCallbackUrl`, which trusts every `*.hospeda.com.ar` subdomain), the
API applies the same rule before putting it in the reset email
(`apps/api/src/lib/reset-password-callback.ts`), and after the reset the user
lands on the admin login.

The `/_authed` guard (`decideAuthedGuard`, `apps/admin/src/lib/authed-guard.ts`,
covered by `apps/admin/test/lib/authed-guard.test.ts`) only ever redirects
inside the admin:

| User state (ADMIN session) | Decision | Destination |
|-----------|----------|-------------|
| No admin session (a web session does not count) | `redirect-signin` | `/auth/signin?redirect={pathname}` |
| Authenticated, no `ACCESS_PANEL_ADMIN`, any roles (HOS-609) | `redirect-forbidden` | `/auth/forbidden` of the admin (D-8) |
| Any role with `passwordChangeRequired` | `redirect-change-password` | `/auth/change-password` |
| `ACCESS_PANEL_ADMIN` granted (staff, or HOST with SPEC-169 owner scoping) | `allow` | Admin panel |

The admin `/auth/forbidden` page shows the ADMIN session's email and its
"switch account" button signs out of the admin only, then opens
`/auth/signin`. The menu's sign-out also lands on `/auth/signin` and leaves
the web session intact (AC-15). The web keeps its own
`/{lang}/acceso-denegado/` page for web routes.

Admin auth pages: `signin.tsx`, `forbidden.tsx`, `change-password.tsx`,
`callback.tsx`, and `index.tsx` (redirects to `/auth/signin`). There is still
no admin sign-up: staff accounts are created from the back office.

## 5. How someone becomes a HOST

Two paths, both deliberate:

1. **Host-onboarding (self-serve).** A tourist (role=USER) starts the web
   funnel at `/{locale}/publicar/`; creating or resuming the onboarding draft
   promotes them to HOST so they can access host surfaces immediately, and the
   first successful publish starts the owner trial subscription
   (`apps/api/src/services/accommodation-publish-deps.ts`). Host status is
   earned by action — there is no public "sign up as host" form.
2. **Staff provisioning (back office).** Staff with `USER_CREATE` use the
   "Crear host" modal on the admin users list
   (`apps/admin/src/features/users/components/CreateHostAccountAction.tsx`),
   which POSTs to `POST /api/v1/admin/auth/signup-as-host`
   (`apps/api/src/routes/auth/signup-as-host.ts`). The endpoint is
   admin-tier, gated by `PermissionEnum.USER_CREATE` (401 without session,
   403 without the permission — see
   `apps/api/test/integration/auth/signup-as-host.test.ts`), creates the
   user via Better Auth with a temporary password, sets `role=HOST` **and
   `emailVerified=true`** (staff vouches for the email; without this the
   `requireEmailVerification` gate would block the host's first sign-in in
   production, where a real email key disables the non-prod auto-verify
   branch), and audit-logs the mutation. The old public, Origin-checked
   endpoint is gone.

UI surfaces adapt to host state (`role=HOST` means the user is in the hosting
flow, even if they still only have a DRAFT and no published accommodation yet):

- **UserMenu dropdown** (`UserMenu.client.tsx`): permission-driven —
  `access.panelAdmin` shows the panel item; `access.apiAdmin` discriminates
  "Panel de administración" (staff) vs "Modo anfitrión" (host).
- **/publicar landing CTA** (`HostLandingCta.client.tsx`): HOST → admin
  panel; others → wizard/signin.
- **Mobile menu CTA** (`MobileMenuIsland.astro`): Server Island, resolves the
  role server-side even on cached pages — HOST → admin URL.

## 6. Banning an account (D-5)

Banning is the only write path of `users.banned`, and it closes the account's
sessions in BOTH apps:

- Routes: `POST /api/v1/admin/users/{id}/ban` and `POST /api/v1/admin/users/{id}/unban`
  (`apps/api/src/routes/user/admin/ban.ts`), gated by `USER_BLOCK`. Since D-7
  `USER_BLOCK` belongs to SUPER_ADMIN and ADMIN only (data-migration `0215`
  removed it from `CLIENT_MANAGER`). Banning an account that can itself ban
  (holds `USER_BLOCK` or `USER_BLOCK_PRIVILEGED`) also needs
  `USER_BLOCK_PRIVILEGED`, held by SUPER_ADMIN only (D-10, migration `0290`
  plus data-migration `0216`). It is in `SUPER_ADMIN_EXCLUSIVE_PERMISSIONS`
  (`SUPER_ADMIN_NON_ACTION_EXCLUSIVE_PERMISSIONS`), so assigning it to any
  role or user is refused and a stray `role_permission` / `user_permission`
  row never makes it effective for a non-SUPER_ADMIN actor.
  The same rule covers editing, deleting and restoring the account of somebody
  else, and it also refuses (403 `SUBJECT_OUTRANKS_ACTOR`) a target holding a
  permission of `SUPER_ADMIN_ONLY_PERMISSIONS` the actor lacks, for instance a
  CLIENT_MANAGER granted `ACCOUNT_ACT_AS` by hand (HOS-4498).
- Service: `UserService.banUser` / `unbanUser`
  (`packages/service-core/src/services/user/user.ban.ts`). The ban and the
  deletion of every `session` row of the user run in ONE transaction: if the
  revocation fails, the ban is rolled back and the route answers 500. Unban
  clears the ban and never creates sessions. An actor cannot ban itself (422
  `CANNOT_BAN_SELF`).
- Cookie cache: `authMiddleware` checks `isUserAccessRefused`
  (`apps/api/src/lib/auth-deleted-user-guard.ts`: deleted, missing or actively
  banned) on every request, so a banned user's still-cached cookie resolves as
  a guest on every `/api/v1/*` route at once. `GET /api/auth/get-session` (web)
  may keep returning the cached session for up to 5 minutes; that residue is
  accepted. The admin has no cookie cache (HOS-4417): a deleted session row
  stops working on the next request.
- A new sign-in on either instance answers 403 `BANNED_USER`.
- The admin screen for banning is a follow-up (HOS-2954).

## 7. Cutover (deploying HOS-2766)

The change ships as one unit (PR 2 to `staging`, promoted to `main` together).
Order on each environment:

1. **Before the deploy**, set `HOSPEDA_BETTER_AUTH_ADMIN_SECRET` on the API
   (`hospeda-api-staging`, `hospeda-api-prod`): `openssl rand -base64 32`,
   different per environment and different from the web secret. The variable
   is required, so an API without it does not boot.
2. Run the schema carril: `hops db-migrate --target=<env>` applies
   `0290_hos2766_session_surface_and_user_block_privileged.sql` (the
   `session.surface` column and the `user.block.privileged` permission enum
   value). It must be applied before the data carril runs.
3. Run the extras carril (`db:apply-extras`) as usual, then the data carril
   (`db:seed:migrate`), which applies:
   - `0215-hos-2766-client-manager-no-user-block` — **destructive** (it
     deletes the `(CLIENT_MANAGER, user.block)` row), so it runs only with
     `--allow-destructive` (`HOSPEDA_ALLOW_DESTRUCTIVE_MIGRATION`);
   - `0216-hos-2766-super-admin-user-block-privileged` — grants
     `user.block.privileged` to SUPER_ADMIN; it needs the enum value from
     `0290`.

   **Run `db:seed:migrate --allow-destructive` in the same deploy window as
   the API deploy, on every environment.** A plain `db:seed:migrate` skips
   `0215`, and until `0215` runs `CLIENT_MANAGER` still holds `user.block`
   and CAN call the new ban and unban routes (they gate on `USER_BLOCK`).
   The baseline seed already omits it, so only live databases are exposed.
4. Deploy the API, admin and web.
5. Smoke, per environment, after steps 3 and 4:
   - signed in to the admin as a `CLIENT_MANAGER`, `POST
     /api/v1/admin/users/{id}/ban` (and `/unban`) answers **403** and the
     target stays unbanned. A 200 means `0215` did not run: rerun step 3
     with `--allow-destructive`;
   - `role_permission` holds no `(CLIENT_MANAGER, user.block)` row and does
     hold `(SUPER_ADMIN, user.block.privileged)`;
   - an ADMIN banning another ADMIN answers 403
     `TARGET_REQUIRES_USER_BLOCK_PRIVILEGED`; a SUPER_ADMIN can.

What users notice:

- **Every staff member is signed out of the admin once.** Their old shared
  cookie is a web cookie, which the admin no longer reads, so the admin asks
  them to sign in on its new `/auth/signin` page. There is no window without
  a login page: the login, the client and the header ship in the same deploy.
- Web sessions, mobile sessions and MCP tokens keep working with no re-login
  (AC-12). Existing `session` rows become `surface = 'web'`, which is what
  they are.

## 8. Environment variables involved

| Var | App | Purpose |
|-----|-----|---------|
| `HOSPEDA_BETTER_AUTH_SECRET` | api | Web instance signing secret |
| `HOSPEDA_BETTER_AUTH_ADMIN_SECRET` | api | Admin instance signing secret (HOS-2766; ≥ 32 chars, must differ from the web secret) |
| `HOSPEDA_DEPLOY_ENV` | api | Picks the cookie prefixes (`preview` → `hospeda-staging*`) |
| `VITE_API_URL` | admin | API origin; the admin auth client appends `/api/admin-auth` |
| `VITE_SITE_URL` | admin | Web origin for the forgot-password link and the "go to site" button |
| `VITE_ADMIN_URL` | admin | Admin's own origin, the forgot-password `callbackUrl` |
| `PUBLIC_ADMIN_URL` / `HOSPEDA_ADMIN_URL` | web / api | Admin origin for web CTAs, the callback allowlist and API CORS/trusted origins |
| `HOSPEDA_DEV_COOKIE_DOMAIN` | api | Dev-only cookie domain override (never set in Coolify) |
| `HOSPEDA_EXTRA_TRUSTED_ORIGINS` | api | Extra CORS + Better Auth trusted origins (staging aliases, dev `.local` hosts) |

All registered in `packages/config` (`pnpm env:check:registry` is the CI
gate).

## 9. Spec lineage

- **HOS-2766** — this model: separate web and admin sessions, the admin
  login, per-app session cap, the ban path (D-1 to D-10).
- **SPEC-182** — the previous unified model (one shared session, no admin
  login). Its web→admin `callbackUrl` hand-off for sign-in is gone. The
  forgot-password flow does not reuse its `validateCallbackUrl`: it accepts
  only the exact admin or site origin.
- **SPEC-169** — HOST owner-scoping inside the admin
  (`ACCOMMODATION_VIEW_OWN`, forced server-side). Unchanged.
- **SPEC-113** — profile-completion guard on the web (orthogonal).
