# Auth local dev — admin secret, separate sessions, `*.hospeda.local`

> HOS-2766 gave the admin panel its own Better Auth instance, separate from
> the web's. This guide covers what every developer needs locally (the admin
> secret), how to check that the two sessions stay apart, and the optional
> `*.hospeda.local` recipe (SPEC-182, decision D4). Architecture:
> [auth-architecture.md](./auth-architecture.md).

## 1. Required: the admin secret in the API env

The API runs two Better Auth instances, and each one signs its cookies with
its own secret:

| Instance | Base path | Secret |
|----------|-----------|--------|
| web | `/api/auth` | `HOSPEDA_BETTER_AUTH_SECRET` |
| admin | `/api/admin-auth` | `HOSPEDA_BETTER_AUTH_ADMIN_SECRET` |

`HOSPEDA_BETTER_AUTH_ADMIN_SECRET` is **required**. Without it the API does
not boot: `validateApiEnv()` fails with a message that names the variable.
It also fails when the value is shorter than 32 characters or equal to
`HOSPEDA_BETTER_AUTH_SECRET`. With a shared secret, the admin would accept a
web session token renamed to the admin cookie.

Add it to `apps/api/.env.local` once:

```bash
# Generate a value (44 base64 characters) and paste it in apps/api/.env.local
openssl rand -base64 32
```

```bash
HOSPEDA_BETTER_AUTH_ADMIN_SECRET=<the generated value, different from HOSPEDA_BETTER_AUTH_SECRET>
```

- **Worktrees**: `hops servers-up` (`scripts/worktree/wt-env-prepare.sh`)
  appends every required key that is missing from `.env.local`, taking the
  placeholder from `apps/api/.env.example`. A worktree gets the variable on
  its next `servers-up` without manual steps.
- **The main checkout**: nothing rewrites your `.env.local`. Add the line by
  hand or the API stops booting after you pull HOS-2766.
- **Rotating** the value signs every admin user out. Locally that only means
  signing in to the admin again.

## 2. Separate sessions on `localhost`

The two instances use different cookie prefixes, so the sessions stay apart
even though every app runs on `localhost` and cookies ignore the port:

| Deploy env | Web cookies | Admin cookies |
|------------|-------------|---------------|
| local, test, prod | `better-auth.*` | `hospeda-admin.*` |
| staging (`preview`) | `hospeda-staging.*` | `hospeda-staging-admin.*` |

Nothing needs configuring. The admin has its own login page at
`/auth/signin` (email and password only). "Forgot your password?" there opens
the web's reset flow with a `callbackUrl` back to the admin login.

### Verify it (AC-16)

1. Start the API, web, and admin (`hops servers-up` in a worktree, or
   `pnpm dev`).
2. On the web (`http://localhost:4321/es/auth/signin/`) sign in as account A.
3. On the admin (`http://localhost:3000/auth/signin`) sign in as a different
   staff account B.
4. In DevTools → Application → Cookies, `localhost` holds both
   `better-auth.session_token` and `hospeda-admin.session_token`.
5. Reload both apps: the web still shows A, the admin still shows B.
6. Sign out of the admin from its user menu: you land on `/auth/signin`, and
   the web still shows A.

The `x-hospeda-surface: admin` header decides which session the API reads on
routes outside `/api/v1/admin/*`. The admin sends it on every request through
`adminFetch` (`apps/admin/src/lib/api/admin-fetch.ts`). If a new admin call
shows the WEB account, it is a raw `fetch` that skipped `adminFetch`; the
guard `apps/admin/test/guards/admin-fetch-surface-header.guard.test.ts` fails
on most of them.

## 3. Optional: the `*.hospeda.local` recipe

In production the session cookies are scoped to the apex domain
(`crossSubDomainCookies.domain = 'hospeda.com.ar'`,
`apps/api/src/lib/auth-cookie-domain.ts`). This recipe reproduces that scope
locally. Since HOS-2766 it no longer carries a web login into the admin: the
prefixes differ, so the admin ignores the web cookie on any domain. Use it
when you need production-like hostnames, for example to exercise the admin's
forgot-password round trip (`callbackUrl` from the admin to the web and back)
across real subdomains.

### `/etc/hosts`

Add (requires sudo):

```text
127.0.0.1 web.hospeda.local
127.0.0.1 admin.hospeda.local
127.0.0.1 api.hospeda.local
```

> The API host is required too: the cookie is minted by the API and scoped to
> `.hospeda.local`. The browser only sends it to hosts under that domain, so
> the API must be reached as `api.hospeda.local`, not `localhost`.

### `apps/api/.env.local`

```bash
# Scope the Better Auth cookies to the shared dev apex
HOSPEDA_DEV_COOKIE_DOMAIN=.hospeda.local

# The API must trust the .local origins (CORS + Better Auth trustedOrigins)
HOSPEDA_EXTRA_TRUSTED_ORIGINS=http://web.hospeda.local:4321,http://admin.hospeda.local:3000

# Point the app URLs at the .local hosts
HOSPEDA_SITE_URL=http://web.hospeda.local:4321
HOSPEDA_ADMIN_URL=http://admin.hospeda.local:3000
HOSPEDA_BETTER_AUTH_URL=http://api.hospeda.local:3001/api/auth
```

Open the admin at exactly the `HOSPEDA_ADMIN_URL` origin. The API refuses the
admin session to any request whose `Origin` differs from it (HOS-2766), so
opening the admin at `http://localhost:3000` or `http://127.0.0.1:3000` while the
env says `http://admin.hospeda.local:3000` answers 401 on `/api/v1/admin/*` and
403 on `/api/admin-auth/*`.

### `apps/web/.env.local`

```bash
HOSPEDA_API_URL=http://api.hospeda.local:3001
PUBLIC_API_URL=http://api.hospeda.local:3001
HOSPEDA_SITE_URL=http://web.hospeda.local:4321
PUBLIC_SITE_URL=http://web.hospeda.local:4321
PUBLIC_ADMIN_URL=http://admin.hospeda.local:3000
```

### `apps/admin/.env.local`

```bash
VITE_API_URL=http://api.hospeda.local:3001
HOSPEDA_API_URL=http://api.hospeda.local:3001
VITE_SITE_URL=http://web.hospeda.local:4321
VITE_ADMIN_URL=http://admin.hospeda.local:3000
```

The admin's auth client derives its endpoint from `VITE_API_URL` plus
`/api/admin-auth`; it does not read `VITE_BETTER_AUTH_URL`.

> Adjust ports if your worktree uses non-default ones; only the hostnames
> change.

### Verification

1. Start the API, web, and admin dev servers.
2. Sign in on `http://web.hospeda.local:4321/es/auth/signin/`. The
   `better-auth.session_token` cookie has `Domain=.hospeda.local`.
3. Open `http://admin.hospeda.local:3000`: you land on the admin's own
   `/auth/signin`, because the web session does not open the admin.
4. Sign in there. `hospeda-admin.session_token` also has
   `Domain=.hospeda.local`, and both apps keep their own account.

## Safety notes

- `HOSPEDA_DEV_COOKIE_DOMAIN` is **ignored in production**: the cookie domain
  is pinned to `hospeda.com.ar` in `apps/api/src/lib/auth-cookie-domain.ts`,
  so a stray dev value can never break production sessions. Never set this
  variable in Coolify.
- The forgot-password round trip accepts a `callbackUrl` only when its origin
  is exactly the configured admin or site origin (web:
  `apps/web/src/lib/auth-reset-callback.ts`; API:
  `apps/api/src/lib/reset-password-callback.ts`). It works under this recipe
  because `PUBLIC_ADMIN_URL` / `HOSPEDA_ADMIN_URL` and `HOSPEDA_SITE_URL` point
  at the `*.hospeda.local` hosts above; a host or port that differs from them
  is dropped.
- Never reuse the web secret as the admin secret, locally or anywhere else.
