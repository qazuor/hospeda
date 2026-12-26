# Environment Variables

This guide covers every environment variable used across the Hospeda monorepo:
their purpose, which apps consume them, and how to manage them across environments.

## Overview

Environment variables in this monorepo follow three naming conventions based on
where the variable is consumed:

| Prefix | Scope | Consumer |
|--------|-------|----------|
| `HOSPEDA_` | Server-side only | `apps/api`, `packages/seed` |
| `API_` | Server-side only | `apps/api` middleware config |
| `PUBLIC_` | Browser-exposed | `apps/web` (Astro) |
| `VITE_` | Browser-exposed | `apps/admin` (TanStack/Vite) |
| `POSTGRES_` / `REDIS_` | Docker Compose only | Local database services |

The **env registry** at `packages/config/src/env-registry.ts` is the single
source of truth. It documents every variable with its type, required status,
secret flag, apps that consume it, and an example value. Tooling scripts
(`env:pull`, `env:push`, `env:check`) read from this registry.

Variables marked `secret: true` must never appear in logs or be committed to
version control. Use `.env.local` (gitignored) to store secrets locally.

## Quick Start

```bash
# 1. Copy the example file for each app you want to run
cp apps/api/.env.example    apps/api/.env.local
cp apps/web/.env.example    apps/web/.env.local
cp apps/admin/.env.example  apps/admin/.env.local
cp docker/.env.example      docker/.env

# 2. Start the database services
pnpm db:start

# 3. Fill in required values in each .env.local
#    At minimum: HOSPEDA_DATABASE_URL, HOSPEDA_BETTER_AUTH_SECRET,
#    HOSPEDA_API_URL, HOSPEDA_SITE_URL, HOSPEDA_BETTER_AUTH_URL

# 4. Validate (if apps are linked to Vercel)
pnpm env:check
```

## Variable Reference

### Core (HOSPEDA_)

| Variable | Type | Required | Secret | Default | Description |
|----------|------|----------|--------|---------|-------------|
| `HOSPEDA_API_URL` | url | yes | no | - | API base URL. Used by api, web, admin |
| `HOSPEDA_SITE_URL` | url | yes | no | - | Web app base URL. Used by api, web |
| `HOSPEDA_MERCADO_PAGO_API_BASE_URL` | url | no | no | `https://api.mercadopago.com` | Mercado Pago API base URL; do not set in Coolify |
| `HOSPEDA_E2E_CLOCK_FILE` | string | no | no | - | Local E2E clock file; prohibited unless site URL is localhost or 127.0.0.1; do not set in Coolify |
| `HOSPEDA_E2E_MAIL_CAPTURE_URL` | url | no | no | - | Local E2E mail capture server base URL; prohibited unless site and capture URLs use localhost or 127.0.0.1; do not set in Coolify |
| `HOSPEDA_ADMIN_URL` | url | no | no | - | Admin app URL for CORS config |

### Database (HOSPEDA_)

| Variable | Type | Required | Secret | Default | Description |
|----------|------|----------|--------|---------|-------------|
| `HOSPEDA_DATABASE_URL` | url | yes | yes | - | PostgreSQL connection string |
| `HOSPEDA_DB_POOL_MAX_CONNECTIONS` | number | no | no | - | DB pool max connections |
| `HOSPEDA_DB_POOL_IDLE_TIMEOUT_MS` | number | no | no | - | DB pool idle timeout ms |
| `HOSPEDA_DB_POOL_CONNECTION_TIMEOUT_MS` | number | no | no | - | DB pool connection timeout ms |
| `HOSPEDA_SEED_SUPER_ADMIN_PASSWORD` | string | no | yes | - | Super admin password for seeding |

### Auth (HOSPEDA_)

| Variable | Type | Required | Secret | Default | Description |
|----------|------|----------|--------|---------|-------------|
| `HOSPEDA_BETTER_AUTH_SECRET` | string | yes | yes | - | Session signing secret (min 32 chars) |
| `HOSPEDA_BETTER_AUTH_URL` | url | yes | no | - | Better Auth endpoint URL |
| `HOSPEDA_LOCATION_SALT` | string | yes | yes | - | Salt for accommodation location obfuscation (min 32 chars). Generate with `openssl rand -base64 48`. Rotating changes all approximate-location offsets shown to public visitors. |
| `HOSPEDA_GEOCODING_USER_AGENT` | string | no | no | `Hospeda/1.0 (https://hospeda.com.ar)` | Identifiable User-Agent header sent to Photon (Komoot) and Nominatim (OSM) when the admin location picker queries them. Required by Nominatim usage policy; missing or generic values may cause throttling. |
| `HOSPEDA_GOOGLE_CLIENT_ID` | string | no | yes | - | Google OAuth client ID |
| `HOSPEDA_GOOGLE_CLIENT_SECRET` | string | no | yes | - | Google OAuth secret |
| `HOSPEDA_FACEBOOK_CLIENT_ID` | string | no | yes | - | Facebook OAuth client ID |
| `HOSPEDA_FACEBOOK_CLIENT_SECRET` | string | no | yes | - | Facebook OAuth secret |

### Cache, Billing, Email (HOSPEDA_)

| Variable | Type | Required | Secret | Default | Description |
|----------|------|----------|--------|---------|-------------|
| `HOSPEDA_REDIS_URL` | url | no | yes | - | Redis URL for rate limiting |
| `HOSPEDA_MERCADO_PAGO_ACCESS_TOKEN` | string | no | yes | - | MercadoPago API token |
| `HOSPEDA_RESEND_API_KEY` | string | no | yes | - | Resend email API key |
| `HOSPEDA_RESEND_FROM_EMAIL` | string | no | no | - | Sender email address |
| `HOSPEDA_RESEND_FROM_NAME` | string | no | no | - | Sender display name |
| `HOSPEDA_ADMIN_NOTIFICATION_EMAILS` | string | no | no | - | Comma-separated admin emails |

### Features / User limits (HOSPEDA_)

| Variable | Type | Required | Secret | Default | Description |
|----------|------|----------|--------|---------|-------------|
| `HOSPEDA_MAX_COLLECTIONS_PER_USER` | number | no | no | `10` | Maximum active collections per user. Soft-deleted excluded. Range 1–10000. |
| `HOSPEDA_WHATSAPP_ASSISTANT_ENABLED` | boolean | no | no | `false` | Master switch for the WhatsApp assistant (HOS-2185). When false the webhook still answers Meta (handshake, 200 to POSTs) but nothing is processed or sent |
| `HOSPEDA_WHATSAPP_ACCESS_TOKEN` | string | no | yes | - | Permanent Meta System User token for the WhatsApp Cloud API (never the 24h temporary token) |
| `HOSPEDA_WHATSAPP_PHONE_NUMBER_ID` | string | no | no | - | Phone number id (not the number) of the WhatsApp Business number |
| `HOSPEDA_WHATSAPP_APP_SECRET` | string | no | yes | - | Meta app secret; verifies `X-Hub-Signature-256`. The webhook answers 500 while it is unset |
| `HOSPEDA_WHATSAPP_VERIFY_TOKEN` | string | no | yes | - | Token Meta echoes in the webhook verification GET (`hub.verify_token`) |
| `HOSPEDA_WHATSAPP_GRAPH_API_VERSION` | string | no | no | `v27.0` | Pinned Graph API version (`vNN.N`); bumping it is a deliberate change |
| `HOSPEDA_WHATSAPP_DISPLAY_PHONE` | string | no | no | - | Public number of the assistant in E.164 (`+5493442000000`). Builds the `wa.me` link with the link code prefilled; when unset the link endpoint answers the code without the link. Not the phone number id |
| `HOSPEDA_WHATSAPP_PILOT_USER_IDS` | string | no | no | - | Pilot allowlist of the WhatsApp assistant: comma-separated user UUIDs, validated at boot. Set and non-empty = only the listed users are answered (others get silence); unset or empty = every user whose plan includes `whatsapp_assistant_access`. It only narrows: a listed user without the entitlement still gets the not-in-plan reply |
| `HOSPEDA_MCP_ENABLED` | boolean | no | no | `false` | Master switch for the MCP server and its OAuth surface (HOS-2184). Endpoints are not mounted when false |
| `HOSPEDA_MCP_RESOURCE_URL` | url | no | no | - | Canonical public MCP URL (OAuth token audience). Optional while the server is disabled; **required** when `HOSPEDA_MCP_ENABLED=true` |
| `HOSPEDA_OPENAI_APPS_CHALLENGE_TOKEN` | string | no | no | - | OpenAI apps domain-verification token (ChatGPT directory). Served as plain text at `/.well-known/openai-apps-challenge`; 404 while unset or empty |
| `HOSPEDA_MCP_RATE_LIMIT_WINDOW_MS` | number | no | no | `60000` | MCP rate-limit window in milliseconds |
| `HOSPEDA_MCP_RATE_LIMIT_MAX` | number | no | no | `60` | Maximum MCP requests per rate-limit window |
| `HOSPEDA_MCP_IP_RATE_LIMIT_WINDOW_MS` | number | no | no | `900000` | Per-IP safety-ceiling window for `/mcp` and `/.well-known/*` (HOS-2184) |
| `HOSPEDA_MCP_IP_RATE_LIMIT_MAX` | number | no | no | `10000` | Per-IP safety ceiling for `/mcp` and `/.well-known/*` per window. The governor is the per-(client, user) limiter above |
| `HOSPEDA_MCP_OAUTH_RATE_LIMIT_WINDOW_MS` | number | no | no | `300000` | Per-IP window of the OAuth `token`, `revoke` and `introspect` tier |
| `HOSPEDA_MCP_OAUTH_RATE_LIMIT_MAX` | number | no | no | `1000` | Per-IP ceiling of the OAuth `token`, `revoke` and `introspect` tier per window (login keeps 50 per 5 min) |
| `HOSPEDA_MCP_OAUTH_REGISTER_RATE_LIMIT_WINDOW_MS` | number | no | no | `3600000` | Per-IP window of the OAuth dynamic client registration tier |
| `HOSPEDA_MCP_OAUTH_REGISTER_RATE_LIMIT_MAX` | number | no | no | `100` | Per-IP ceiling of dynamic client registration per window (open endpoint, one row per call) |

### Cron, Integrations, Monitoring (HOSPEDA_)

| Variable | Type | Required | Secret | Default | Description |
|----------|------|----------|--------|---------|-------------|
| `HOSPEDA_CRON_SECRET` | string | no | yes | - | Cron endpoint auth secret (manual triggers, dev) |
| `HOSPEDA_CRON_ADAPTER` | enum | no | no | `manual` | Scheduler type: `manual`, `vercel`, `qstash`, `node-cron` |
| `QSTASH_TOKEN` | string | no | yes | - | Upstash QStash bearer token (provisioning script only, not consumed at runtime) |
| `QSTASH_CURRENT_SIGNING_KEY` | string | no | yes | - | Verifies incoming QStash cron signatures. Required when `HOSPEDA_CRON_ADAPTER=qstash` |
| `QSTASH_NEXT_SIGNING_KEY` | string | no | yes | - | Accepted during QStash signing-key rotation. Required when `HOSPEDA_CRON_ADAPTER=qstash` |
| `HOSPEDA_LINEAR_API_KEY` | string | no | yes | - | Linear bug report API key |
| `HOSPEDA_EXCHANGE_RATE_API_KEY` | string | no | yes | - | ExchangeRate-API key |
| `HOSPEDA_DOLAR_API_BASE_URL` | url | no | no | - | DolarAPI base URL |
| `HOSPEDA_EXCHANGE_RATE_API_BASE_URL` | url | no | no | - | ExchangeRate-API base URL |
| `HOSPEDA_SENTRY_DSN` | url | no | yes | - | Sentry DSN for API error tracking |
| `HOSPEDA_SENTRY_RELEASE` | string | no | no | - | Sentry release identifier |
| `HOSPEDA_SENTRY_PROJECT` | string | no | no | - | Sentry project name |
| `HOSPEDA_SENTRY_API_TOKEN` | string | no | yes | - | Sentry API token (only `event:read`) the API uses to read errors for the admin panel. Never `SENTRY_AUTH_TOKEN` (HOS-3796) |
| `HOSPEDA_SENTRY_ORG_SLUG` | string | no | no | - | Sentry organization slug the admin panel reads (HOS-3796) |
| `HOSPEDA_SENTRY_PROJECT_SLUGS` | string | no | no | - | Comma-separated Sentry project slugs the admin panel reads (HOS-3796) |
| `HOSPEDA_UMAMI_URL` | url | no | no | - | Base URL of the self-hosted Umami instance (server events via `POST /api/batch`, read API). Unset or empty disables server-side Umami (HOS-2119) |
| `HOSPEDA_UMAMI_WEBSITE_ID_WEB` | string | no | no | - | Umami website id (UUID) of `hospeda-web`; server events describing the web surface go here (HOS-2119) |
| `HOSPEDA_UMAMI_WEBSITE_ID_ADMIN` | string | no | no | - | Umami website id (UUID) of `hospeda-admin`; server events describing the admin surface go here (HOS-2119) |
| `HOSPEDA_UMAMI_API_KEY` | string | no | yes | - | API key (`umami_...`) of a view-only Umami user, sent as `Authorization: Bearer`; only used to read stats (HOS-2119) |
| `HOSPEDA_UMAMI_DATABASE_URL` | string | no | yes | - | Postgres URL of the Umami database for the restricted retention role (SELECT and DELETE on `session_replay`, `heatmap_event` and `session_replay_saved` only). Used by the recording retention purge; unset: the manual purge answers 503 and the cron skips (a failed run in production) (HOS-2347). It is the api's only Umami database write path; the api holds no Umami API write credential (HOS-2583) |
| `HOSPEDA_HEALTHCHECKS_PING_KEY` | string | no | yes | - | Healthchecks.io project ping key for the free cron monitors (HOS-1742) |
| `HOSPEDA_HEALTHCHECKS_SLUG_PREFIX` | enum | no | no | - | `staging` or `prod`; prefixes each check slug (HOS-1742) |
| `HOSPEDA_PROVIDER_WATCH_PAYER_EMAIL` | email | no | no | - | Payer email of the pending preapprovals the provider watch battery creates and cancels in the same run; sandbox test buyer on staging (HOS-1512) |
| `HOSPEDA_MERCADOLIBRE_CLIENT_ID` | string | no | no | - | MercadoLibre OAuth app client ID (HOS-45) |
| `HOSPEDA_MERCADOLIBRE_CLIENT_SECRET` | string | no | yes | - | MercadoLibre OAuth app client secret (HOS-45) |
| `HOSPEDA_MERCADOLIBRE_REDIRECT_URI` | url | no | no | - | MercadoLibre OAuth callback URL, e.g. `https://api.hospeda.com.ar/api/v1/admin/mercadolibre-oauth/callback` (HOS-45) |
| `HOSPEDA_OAUTH_VAULT_MASTER_KEY` | string | no | yes | - | AES-256-GCM master key encrypting `external_oauth_credentials` rows (provider-agnostic, first consumer is MercadoLibre — HOS-45). Generate with `openssl rand -base64 32` |
| `HOSPEDA_INTEGRATION_VAULT_MASTER_KEY` | string | no | yes | - | Master key (min 32 chars) of the outbound integrations vault (HOS-2780): encrypts each `integration_client` signing secret (AES-256-GCM via `secret-vault-crypto.ts`) and derives the pepper of the client API key hashes (`HMAC-SHA256(pepper, key)`). Separate blast radius from the AI and social vault keys. Optional at boot, but needed in staging and production as soon as any integration client exists. Rotating it invalidates every client key and secret. Set it in Coolify for `hospeda-api-staging` and `hospeda-api-prod` (`hops env-set <kind> HOSPEDA_INTEGRATION_VAULT_MASTER_KEY <value> --secret`) |
| `HOSPEDA_INTEGRATIONS_RELAY_ENABLED` | boolean | no | no | `true` | Kill switch of outbound integration push (HOS-2780). `false` stops the `integration-relay` cron's fan-out and delivery steps; translation and the `/api/v1/integrations/events` feed keep working, and push resumes from each client's fan-out cursor once it is back on |

> **Removed (HOS-45)**: `HOSPEDA_MERCADOLIBRE_TOKEN` (a static, non-refreshing Bearer token) was removed in favor of the OAuth flow above. The ML import tier now authenticates via `getValidMercadoLibreToken()` (`apps/api/src/services/mercadolibre-oauth/ml-token.service.ts`), which transparently refreshes the access token from the encrypted, rotating refresh token stored in `external_oauth_credentials`. Run the one-time authorization flow at `GET /api/v1/admin/mercadolibre-oauth/authorize` (admin-only) to provision the initial credential.

### Social Automation (HOSPEDA_)

| Variable | Type | Required | Secret | Default | Description |
|----------|------|----------|--------|---------|-------------|
| `HOSPEDA_MAKE_INBOUND_KEY` | string | no | yes | - | Inbound key Make.com sends in `x-hospeda-make-key` on callbacks (SPEC-254) |
| `HOSPEDA_SOCIAL_VAULT_MASTER_KEY` | string | no | yes | - | AES-256-GCM master key (min 32 chars) for the Social Credentials Vault (`social_credentials`/`social_credential_audit` tables, HOS-64 G-4). Encrypts/decrypts the 4 social automation secrets: `make_webhook_url`, `make_api_key`, `ai_social_key`, `operator_pin`. Separate blast radius from `HOSPEDA_AI_VAULT_MASTER_KEY` (SPEC-173) — never reuse one for the other. Must be set in Coolify for `hospeda-api-staging` and `hospeda-api-prod` (`hops env-set <kind> HOSPEDA_SOCIAL_VAULT_MASTER_KEY <value> --secret`) |

> **Removed (HOS-64 G-4, T-042)**: `HOSPEDA_AI_SOCIAL_KEY`, `HOSPEDA_OPERATOR_PIN`, `HOSPEDA_OPERATOR_PIN_HASH`, and `HOSPEDA_MAKE_API_KEY` (plaintext sources for the GPT inbound key, operator PIN, and Make.com outbound key) were removed from the schema/registry once all runtime read-sites (T-021–T-024) were migrated to the Social Credentials Vault, confirmed by grepping for zero remaining `env.HOSPEDA_*` reads. Note this landed ahead of the staging/prod vault-migration and end-to-end verification steps (T-033/T-034/T-038/T-039) by explicit decision — the actual VPS env vars are unset separately in T-043, only after that verification passes. The vault is now the sole source of truth for these 4 secrets — see `apps/api/src/services/social-credential-vault.service.ts` (`getDecryptedSocialCredential`).

### Testing / Debugging (HOSPEDA_)

| Variable | Type | Required | Secret | Default | Description |
|----------|------|----------|--------|---------|-------------|
| `HOSPEDA_DISABLE_AUTH` | boolean | no | no | `false` | Bypass auth in tests |
| `HOSPEDA_ALLOW_MOCK_ACTOR` | boolean | no | no | `false` | Allow mock actors in tests |
| `HOSPEDA_TESTING_RATE_LIMIT` | boolean | no | no | `false` | Enable rate limit in tests |
| `HOSPEDA_TESTING_ORIGIN_VERIFICATION` | boolean | no | no | `false` | Enable origin check in tests |
| `HOSPEDA_DEBUG_TESTS` | boolean | no | no | `false` | Verbose test logging |
| `HOSPEDA_API_DEBUG_ERRORS` | boolean | no | no | `false` | Show error details in responses |
| `HOSPEDA_COMMIT_SHA` | string | no | no | - | Build commit SHA |
| `HOSPEDA_ACCOUNT_KIT_GALLERY` | boolean | no | no | `false` | Web only. Gates the Mi Cuenta kit gallery page `/mi-cuenta/kit/` (HOS-2413): `false` answers 404. Off everywhere except local development and the E2E environment; nothing to set in Coolify |

### API Server Config (API_)

All `API_*` variables are optional with safe defaults. The full list is in
`packages/config/src/env-registry.api-config.ts`. Key variables:

| Variable | Default | Description |
|----------|---------|-------------|
| `API_PORT` | `3001` | API server port |
| `API_HOST` | `localhost` | API server bind address |
| `API_LOG_LEVEL` | `info` | Log level: `debug`, `info`, `warn`, `error` |
| `API_CORS_ORIGINS` | `http://localhost:3000,http://localhost:4321` | Allowed CORS origins |
| `API_RATE_LIMIT_ENABLED` | `true` | Enable global rate limiting |
| `API_RATE_LIMIT_MAX_REQUESTS` | `100` | Max requests per 15-minute window |
| `API_SECURITY_ENABLED` | `true` | Enable security headers middleware |
| `API_SECURITY_CSRF_ENABLED` | `true` | Enable CSRF origin verification |
| `API_COMPRESSION_ENABLED` | `true` | Enable response compression |
| `API_CACHE_ENABLED` | `true` | Enable cache-control headers |
| `API_METRICS_ENABLED` | `true` | Enable metrics collection |

Rate limiter sub-groups: global, auth (`API_RATE_LIMIT_AUTH_*`), public
(`API_RATE_LIMIT_PUBLIC_*`), admin (`API_RATE_LIMIT_ADMIN_*`).

### Web App Client (PUBLIC_)

| Variable | Type | Required | Secret | Default | Description |
|----------|------|----------|--------|---------|-------------|
| `PUBLIC_API_URL` | url | yes | no | - | API base URL for browser requests |
| `PUBLIC_SITE_URL` | url | yes | no | - | Web app base URL for browser |
| `PUBLIC_SENTRY_DSN` | url | no | yes | - | Sentry DSN for client-side tracking |
| `PUBLIC_SENTRY_RELEASE` | string | no | no | - | Sentry release for web app |
| `PUBLIC_VERSION` | string | no | no | - | App version for feedback collection |

### Admin App Client (VITE_)

| Variable | Type | Required | Secret | Default | Description |
|----------|------|----------|--------|---------|-------------|
| `VITE_API_URL` | url | yes | no | - | API endpoint for admin dashboard |
| `VITE_BETTER_AUTH_URL` | url | yes | no | - | Better Auth URL for admin |
| `VITE_APP_NAME` | string | no | no | `Hospeda Admin` | Admin app display name |
| `VITE_APP_VERSION` | string | no | no | - | Version shown in admin UI |
| `VITE_DEFAULT_PAGE_SIZE` | number | no | no | `10` | Default rows per page in tables |
| `VITE_MAX_PAGE_SIZE` | number | no | no | `100` | Maximum rows per page |
| `VITE_ENABLE_DEVTOOLS` | boolean | no | no | `false` | Enable React DevTools |
| `VITE_ENABLE_QUERY_DEVTOOLS` | boolean | no | no | `false` | Enable TanStack Query DevTools |
| `VITE_ENABLE_ROUTER_DEVTOOLS` | boolean | no | no | `false` | Enable TanStack Router DevTools |
| `VITE_SENTRY_DSN` | url | no | yes | - | Sentry DSN for admin tracking |
| `VITE_SUPPORTED_LOCALES` | string | no | no | `es,en,pt` | Comma-separated locale codes |
| `VITE_DEFAULT_LOCALE` | string | no | no | `es` | Default locale code |

### System Variables

Set automatically by Node.js, CI, or Vercel. Do not set these manually.

| Variable | Description |
|----------|-------------|
| `NODE_ENV` | Execution environment: `development`, `production`, `test` |
| `CI` | Set to `true` by most CI systems |
| `VERCEL` | Set to `1` on Vercel serverless infrastructure |
| `VERCEL_GIT_COMMIT_SHA` | Full Git commit SHA injected at Vercel build time |

### Platform Naming Exceptions

The variables `VERCEL_GIT_COMMIT_SHA`, `VERCEL`, and `CI` do not follow the
`HOSPEDA_*` naming convention. This is intentional: these variables are injected
by the deployment platform (Vercel) or CI system (GitHub Actions) and their names
are fixed by the platform. The project has no control over them.

> **Note**: `SENTRY_ENVIRONMENT` is not used. Sentry environment is derived from `NODE_ENV` at runtime.

These are accepted exceptions to the naming policy. Code that reads them (e.g.
`apps/api/src/utils/env.ts` reading `VERCEL_GIT_COMMIT_SHA` to populate
`HOSPEDA_SENTRY_RELEASE`) should document the reason at the call site. Do not
attempt to rename or alias them with `HOSPEDA_` prefixes in deployment config,
as that would add a redundant mapping with no benefit.

### Test Database (System)

| Variable | Default | Description |
|----------|---------|-------------|
| `TEST_DB_URL` | - | PostgreSQL connection string for E2E test setup |
| `TEST_DB_NAME` | `hospeda_test` | Database name for E2E test setup scripts |

## Per-App Env File Strategy

Each app owns its env files. There is **no root-level `.env.local`**. The layout is:

```
apps/api/.env.example    # committed template
apps/api/.env.local      # gitignored, real dev values
apps/api/.env.test       # committed, safe test overrides

apps/web/.env.example
apps/web/.env.local
apps/web/.env.test

apps/admin/.env.example
apps/admin/.env.local
apps/admin/.env.test
```

Packages that need database access (`packages/db`, `packages/seed`) have no env
files of their own. They read `apps/api/.env.local` explicitly via a `dotenv`
call at the top of their entry points. This is documented with a comment at each
call site:

```ts
// Per-app env strategy (SPEC-035): packages/db has no env of its own.
// Database connection string lives in the API app's env file.
envConfig({ path: path.resolve(__dirname, '../../apps/api/.env.local') });
```

Files that load `apps/api/.env.local` explicitly:

| File | Purpose |
|------|---------|
| `packages/db/drizzle.config.ts` | Drizzle-kit for migrations and studio |
| `packages/db/test/enum-consistency.test.ts` | DB enum sync test |
| `packages/seed/src/index.ts` | Seed runner |
| `packages/seed/src/cli.ts` | Seed CLI entry point |
| `apps/api/src/utils/logger.ts` | Logger pre-init (before `env.ts` runs) |

## Per-App Configuration

Each app has its own `.env.example` with only the variables it needs.

### apps/api

The API is the most variable-heavy app. It reads all `HOSPEDA_*` server-side
variables plus every `API_*` middleware config variable. Minimum required set:

```
HOSPEDA_DATABASE_URL
HOSPEDA_BETTER_AUTH_SECRET
HOSPEDA_BETTER_AUTH_URL
HOSPEDA_API_URL
HOSPEDA_SITE_URL
```

The API also has `.env.test` with safe test values: `HOSPEDA_DISABLE_AUTH=true`,
`HOSPEDA_ALLOW_MOCK_ACTOR=true`, `HOSPEDA_TESTING_RATE_LIMIT=false`, and a local
`TEST_DB_URL` pointing at `hospeda_test`.

### apps/web

Reads only `PUBLIC_*` and `HOSPEDA_BETTER_AUTH_URL` (server-side SSR). Minimum:

```
PUBLIC_API_URL
PUBLIC_SITE_URL
HOSPEDA_BETTER_AUTH_URL
```

### apps/admin

Reads only `VITE_*` variables. All values are baked into the Vite build bundle.
Do not put secrets here. Minimum:

```
VITE_API_URL
VITE_BETTER_AUTH_URL
```

## Docker Configuration

The file `docker/.env.example` configures the Docker Compose services (PostgreSQL
and Redis). Copy it to `docker/.env` before running `pnpm db:start`.

| Variable | Required | Secret | Default | Description |
|----------|----------|--------|---------|-------------|
| `POSTGRES_USER` | yes | no | - | PostgreSQL superuser name |
| `POSTGRES_PASSWORD` | yes | yes | - | PostgreSQL superuser password |
| `POSTGRES_DB` | yes | no | - | Database name created on first boot |
| `POSTGRES_PORT` | no | no | `5432` | Host port mapped to Postgres container |
| `REDIS_PORT` | no | no | `6379` | Host port mapped to Redis container |

The `HOSPEDA_DATABASE_URL` in `apps/api/.env.local` must match the values set
here. Example:

```
postgresql://hospeda:hospeda@localhost:5432/hospeda
```

## Test Environment

Each app has a `.env.test` file that is committed to the repository. It contains
non-secret, test-specific overrides that are automatically loaded when
`NODE_ENV=test`.

Key patterns in `.env.test` files:

- `HOSPEDA_DATABASE_URL` points at `hospeda_test` instead of `hospeda`
- `HOSPEDA_DISABLE_AUTH=true` bypasses authentication middleware
- `HOSPEDA_ALLOW_MOCK_ACTOR=true` allows injecting a test actor via headers
- `HOSPEDA_TESTING_RATE_LIMIT=false` disables rate limiting during tests
- `HOSPEDA_TESTING_ORIGIN_VERIFICATION=false` disables CSRF origin checks
- `API_LOG_LEVEL=error` suppresses noise in test output

Never put real credentials in `.env.test`. The test database is set up separately
via `TEST_DB_URL` and `TEST_DB_NAME` before the test suite runs.

## Environment Differences

| Variable | Development | Staging | Production |
|----------|-------------|---------|------------|
| `NODE_ENV` | `development` | `production` | `production` |
| `HOSPEDA_API_URL` | `http://localhost:3001` | `https://staging-api.hospeda.com.ar` | `https://api.hospeda.com.ar` |
| `HOSPEDA_SITE_URL` | `http://localhost:4321` | `https://staging.hospeda.com.ar` | `https://hospeda.com.ar` |
| `HOSPEDA_DATABASE_URL` | local Docker Postgres | staging Postgres | production Postgres |
| `HOSPEDA_MERCADO_PAGO_ACCESS_TOKEN` | `TEST-xxxx` token | `TEST-xxxx` token | live token |
| `HOSPEDA_CRON_ADAPTER` | `manual` | `qstash` | `qstash` |
| `API_LOG_LEVEL` | `debug` | `info` | `warn` |
| `API_LOG_USE_COLORS` | `true` | `false` | `false` |
| `API_SECURITY_CSRF_ENABLED` | `false` | `true` | `true` |
| `HOSPEDA_SENTRY_DSN` | unset | set | set |
| `HOSPEDA_REDIS_URL` | unset or local | set | set |

## Vercel Sync Tools

Three scripts manage synchronisation between local `.env.local` files and Vercel
project settings. All require a valid Vercel token (set `VERCEL_TOKEN` or run
`vercel login`). Each app must be linked via `vercel link` which creates
`apps/{app}/.vercel/project.json`.

### env:pull

```bash
pnpm env:pull
```

Fetches variables from a Vercel project and writes them to the local `.env.local`
file for the selected app. For each variable that differs from the local value,
the script shows the new value and asks for confirmation before writing.

> **Gotcha — pull overwrites; it does not merge.** The underlying `vercel env
> pull` replaces `.env.local` with the contents of the chosen Vercel
> environment. Any variable that exists locally but not in Vercel is silently
> dropped on the next pull. If a variable is required by the app's Zod schema
> (`apps/{app}/src/utils/env.ts`) and missing from Vercel, the next `pnpm dev`
> after the pull will fail at startup with a Zod validation error. Treat
> Vercel as the source of truth and keep `.env.example` aligned with the
> Vercel project — the CD `pnpm env:check --ci` gate enforces this for staging
> and production but cannot help a local pull.

Source: `scripts/env/pull.ts`

### env:push

```bash
pnpm env:push
```

Reads the local `.env.local` file and pushes new or changed variables to the
Vercel project. For each variable, the script shows the diff between local and
remote and asks for confirmation before calling the Vercel API.

Source: `scripts/env/push.ts`

### env:check

```bash
pnpm env:check            # Interactive
pnpm env:check --ci       # Non-interactive, exits 1 on missing vars
pnpm env:check --verbose  # Show all variables including ok ones
```

Audits all three apps against Vercel for every environment target
(`development`, `preview`, `production`). Reports:

- Variables in `.env.example` but missing from Vercel (gaps)
- Variables in Vercel but not in `.env.example` (undocumented)

Exit code `0` means all required variables are present. Exit code `1` means at
least one required variable is missing. Use `--ci` in GitHub Actions.

#### Running it locally

The script needs `VERCEL_TOKEN` in the environment. Generate one at
[vercel.com/account/tokens](https://vercel.com/account/tokens), then export it.
On fish, the recommended pattern is a universal variable so it survives across
sessions without ending up in `~/.config/fish/config.fish` (which is committed):

```fish
set -Ux VERCEL_TOKEN <your-token>
```

On bash/zsh, prefer a per-shell export from a non-tracked file:

```bash
export VERCEL_TOKEN=<your-token>
```

Without it the script aborts before contacting the Vercel API with the message
`VERCEL_TOKEN env var is required`.

#### CI gate behavior

Both `cd-staging.yml` and `cd-production.yml` run `pnpm env:check --ci` before
their respective deploy steps. **Both treat the result as a hard failure** —
production is no longer behind a `|| true` fallback. If the GitHub Actions
runner is missing the `VERCEL_TOKEN` secret, the workflow stops with a clear
error so the secret can be repaired before any deploy.

Source: `scripts/env/check.ts`

## Adding a New Environment Variable

Follow this checklist when introducing a new env var:

1. **Add to env-registry** - Open the appropriate category file in
   `packages/config/src/`:
   - Server-side platform var. `env-registry.hospeda.ts`
   - API middleware config. `env-registry.api-config.ts`
   - Web browser var. `env-registry.client.ts` (`CLIENT_WEB_ENV_VARS`)
   - Admin browser var. `env-registry.client.ts` (`CLIENT_ADMIN_ENV_VARS`)
   - Docker var. `env-registry.docker-system.ts`

   Fill in all fields: `name`, `description`, `type`, `required`, `secret`,
   `exampleValue`, `apps`, `category`. Add `defaultValue` only if there is a
   meaningful production-safe default.

2. **Add to the app's Zod schema** - If the app validates env at startup (most
   do via `apps/{app}/src/utils/env.ts`), add the field to the Zod schema there.
   Use the type from `EnvVarType` as a guide (`z.string()`, `z.coerce.number()`,
   `z.enum([...])`, `z.coerce.boolean()`).

3. **Add to `.env.example`** - Add the variable to `apps/{app}/.env.example`
   with the `exampleValue` from the registry and a comment describing what it
   controls.

4. **Add to `.env.test`** - Add a safe test value to `apps/{app}/.env.test`.
   For secrets, use a clearly fake test token (e.g. `test-secret-key`). For
   URLs, use localhost equivalents.

5. **Add to `turbo.json` globalEnv** - If the variable affects build outputs or
   must invalidate the Turbo cache when it changes, add it to the `globalEnv`
   array in `turbo.json` at the repo root.

6. **Update Vercel project settings** - Log into Vercel and add the variable to
   each environment target (`development`, `preview`, `production`) for all
   affected projects. Alternatively run `pnpm env:push` after setting the value
   in `.env.local`.

7. **Run env:check** - Verify that Vercel is in sync:

   ```bash
   pnpm env:check
   ```

## Security

Rules for handling environment variables safely:

- **Never commit secrets to git.** Files that may contain real credentials
  (`.env`, `.env.local`, `.env.*.local`) are listed in `.gitignore`. Only
  `.env.example` and `.env.test` are committed.
- **Never log secret variables.** The `secret: true` flag in the registry marks
  variables that must be excluded from logs, error messages, and debug output.
- **Secrets in Vercel only.** Production credentials live exclusively in Vercel
  project settings. They are never stored in the repository.
- **`PUBLIC_` and `VITE_` vars are public.** Anything with these prefixes is
  bundled into the client-side JavaScript and visible to every browser. Never
  put secrets under these prefixes.
- **Rotate secrets immediately** if they are accidentally committed. Change the
  credential at the source (Google, MercadoPago, Resend, etc.), update Vercel,
  run `pnpm env:pull`, and purge the commit from git history.

Gitignored patterns (from `.gitignore`):

```
.env
.env.local
.env.*.local
```

## Troubleshooting

### App fails to start with validation error

The Zod schema in `apps/{app}/src/utils/env.ts` rejects missing or malformed
variables at startup. Read the error message - it lists the exact variable name
and why it failed. Check that the variable is set in `.env.local` and matches
the expected type.

### Variable is set but app still cannot read it

- For `PUBLIC_*` or `VITE_*` variables: the value is baked in at build time.
  Restart the dev server after changing these variables.
- For `HOSPEDA_*` or `API_*`: restart the API server after changing `.env.local`.
- Ensure the file is named `.env.local` not `.env.local.txt` or `.env`.

### Turbo cache is not invalidating when env vars change

Check that the variable is in `turbo.json` `globalEnv`. Variables not listed
there are invisible to Turbo's cache key. Add the variable name and run
`pnpm build` again.

### env:check reports variables as missing from Vercel

Run `pnpm env:push` to push the local `.env.local` values to Vercel, or add the
variables manually in the Vercel dashboard under Project Settings > Environment
Variables.

### env:pull or env:push fails with "project not linked"

Run `vercel link` inside the app directory (`apps/api`, `apps/web`, or
`apps/admin`). This creates `.vercel/project.json` with the project ID that the
scripts need.

### Legacy variable names

Some variables were renamed during the SPEC-035 cleanup. If you encounter a
variable name not in the registry, it is likely a legacy name. Consult the
SPEC-035 spec at `.qtm/specs/SPEC-035-env-vars-cleanup/spec.md` for the
mapping of old names to new ones.
