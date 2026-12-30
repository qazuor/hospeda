import { describe, expect, it } from 'vitest';
import type { EnvVarDefinition } from '../env-registry.js';
import { ENV_REGISTRY } from '../env-registry.js';

/**
 * Typed view of the registry using the widened `EnvVarDefinition` interface.
 * This gives us access to optional fields like `enumValues` without TypeScript
 * complaining that non-enum entries don't have that property.
 */
const REGISTRY: readonly EnvVarDefinition[] = ENV_REGISTRY;

/**
 * Total number of environment variable definitions across all categories.
 * Breakdown:
 *  - HOSPEDA_*    : 45 vars (server-side platform)
 *  - API_*        : 78 vars (Hono middleware configuration)
 *  - PUBLIC_*     :  6 vars (Astro web app, browser-exposed)
 *  - VITE_*       : 23 vars (TanStack admin, Vite-exposed)
 *  - Docker       :  5 vars (docker-compose services)
 *  - System       :  runtime/CI variables
 */
/**
 * Updated 2026-06-03 to 200: net +2 vs the recorded 198. SPEC-184 T-003 adds
 * `API_LOG_FORMAT` (api-config 77→78). The other +1 reconciles a drift inherited
 * at branch-off: the registry already had 199 entries on staging while this
 * constant still read 198 (a prior var bump that never updated it). Bumping to
 * 200 fixes both.
 *
 * Updated 2026-05-26 to 198: net +1 vs the previous 197. The new var is a
 * SPEC-143 billing kill-switch (`HOSPEDA_ADDON_LIFECYCLE_ENABLED` /
 * `HOSPEDA_BILLING_POLLING_ENABLED`), bumping the billing category from 8 to 9.
 * Previous 197 (2026-05-18) was net +2 vs 195 (SPEC-140 PostHog), from the
 * Sentry staging-vs-prod environment separation:
 *  - `PUBLIC_SENTRY_ENVIRONMENT` in CLIENT_WEB_ENV_VARS
 *  - `VITE_SENTRY_ENVIRONMENT` in CLIENT_ADMIN_ENV_VARS
 * Previous value 195 (2026-05-17) covered SPEC-140 (PostHog Cloud), which also
 * removed a pre-existing duplicate of PUBLIC_ENABLE_LOGGING. Previous 189
 * (2026-05-15) covered SPEC-109. When adding or removing variables, bump this
 * constant in the same commit and regenerate the snapshot below (`vitest -u`).
 *
 * 200 (2026-06-03, SPEC-182): added VITE_ADMIN_URL (admin's own origin, used to
 * build the absolute callbackUrl for the web-auth redirect). Bumped from 198 to
 * 200 (not 199) because the registry had already drifted to 199 — a prior change
 * added a variable without updating this constant; this corrects it to the real
 * count in the same pass.
 *
 * 201 (2026-06-03, SPEC-182 T-018): added HOSPEDA_DEV_COOKIE_DOMAIN (dev-only
 * session-cookie domain override for the *.hospeda.local recipe).
 *
 * 202 (2026-06-03, merge): staging's SPEC-184 (`API_LOG_FORMAT`, 200) and this
 * branch's SPEC-182 (+2, 201) were added independently off the same 199 base;
 * the merged registry holds both sets.
 *
 * 203 (2026-06-05, SPEC-159 T-005): added HOSPEDA_VIEWS_HASH_SECRET (server-side
 * HMAC secret for the cookieless visitor hash used by entity view tracking).
 *
 * 204 (2026-06-04, SPEC-173 T-003/T-021): added HOSPEDA_AI_VAULT_MASTER_KEY
 * (AES-256-GCM master key for the AI credential vault).
 *
 * 206 (2026-06-05, SPEC-173 T-035): added HOSPEDA_POSTHOG_KEY and
 * HOSPEDA_POSTHOG_HOST for server-side AI event analytics.
 *
 * 210 (2026-06-07, SPEC-195 PR1): added 4 moderation env vars
 * (HOSPEDA_MODERATION_PROVIDER, HOSPEDA_MODERATION_OPENAI_API_KEY,
 * HOSPEDA_MODERATION_CACHE_TTL_SECONDS, HOSPEDA_MODERATION_TIMEOUT_MS).
 *
 * 211 (2026-06-09, SPEC-147 T-003): added HOSPEDA_USER_CANCEL_ENABLED
 * (opt-in feature flag for user self-service subscription cancellation,
 * billing category), bumping billing from 9 to 10.
 *
 * 212 (2026-06-09, SPEC-198): added HOSPEDA_AI_MODERATION_REQUIRED
 * (fail-loud startup gate for the AI moderation credential, moderation
 * category), bumping moderation from 4 to 5.
 *
 * 221 (2026-06-16, SPEC-222): added 9 accommodation-import env vars
 * (HOSPEDA_APIFY_TOKEN, HOSPEDA_APIFY_AIRBNB_ACTOR, HOSPEDA_APIFY_BOOKING_ACTOR,
 * HOSPEDA_GOOGLE_PLACES_API_KEY, HOSPEDA_MERCADOLIBRE_TOKEN,
 * HOSPEDA_IMPORT_FETCH_TIMEOUT_MS, HOSPEDA_IMPORT_FETCH_MAX_BYTES,
 * HOSPEDA_IMPORT_RATE_LIMIT_RPH, HOSPEDA_IMPORT_AI_MAX_CHARS).
 *
 * 224 (2026-06-17, env-hardening): +2 new vars:
 * - EXPO_PUBLIC_API_URL and EXPO_PUBLIC_APP_ENV (new MOBILE_ENV_VARS section, apps/mobile)
 *
 * 227 (SPEC-237): +3 external reputation vars:
 * - HOSPEDA_EXTREP_GOOGLE_SNIPPET_TTL_DAYS (number, default 30)
 * - HOSPEDA_EXTREP_REFRESH_RATE_LIMIT (string, default '1/600')
 * - HOSPEDA_EXTREP_CRON_SCHEDULE (string, default '0 2 * * 1')
 * (HOSPEDA_GOOGLE_PLACES_API_KEY and HOSPEDA_APIFY_TOKEN were already
 * registered by SPEC-222 — not duplicated.)
 *
 * 229 (SPEC-250): +2 async external reputation refresh vars:
 * - HOSPEDA_EXTREP_POLL_SCHEDULE (string, default '*​/2 * * * *')
 * - HOSPEDA_EXTREP_APIFY_RUN_TIMEOUT_MS (number, default 600000)
 *
 * 233 (SPEC-254): +4 social automation vars (GPT ingestion + Make publishing).
 *
 * 234 (NOSPEC import-apify-timeout): +1 HOSPEDA_IMPORT_APIFY_TIMEOUT_MS
 * (separate Apify actor timeout from the short JSON-LD fetch timeout).
 *
 * 238 (staging merge: SPEC-274 included): +2 image provider API keys:
 * - HOSPEDA_UNSPLASH_ACCESS_KEY (Unsplash API for stock image search)
 * - HOSPEDA_PEXELS_API_KEY (Pexels API for stock image search)
 * (integrations category, both optional, secret=false)
 *
 * 240 (staging drift): +2 integrations vars that landed on staging without
 * updating this constant (discovered during SPEC-301 T-010 branch).
 *
 * 241 (SPEC-301 T-010): +1 admin Turnstile site key:
 * - VITE_TURNSTILE_SITE_KEY (Cloudflare Turnstile for admin feedback form)
 * (integrations category, optional, secret=false, apps: ['admin'])
 *
 * 246 (I4 build-vars): +5 build-stage variables newly registered so the
 * registry covers build-time inputs, enforced against the Dockerfiles:
 * - HOSPEDA_GIT_SHA, SOURCE_COMMIT (platform-injected), HOSPEDA_LANDING_SITE_URL,
 *   ALLOW_PLACEHOLDER_ENV_URLS, ANALYZE
 * (all `category: 'build'`, `stage: 'build'`, `apps: ['docker']`, optional, non-secret)
 *
 * 244 (NOSPEC:remove-landing): -2 vars now that apps/landing was removed
 * pre-launch: HOSPEDA_LANDING_SITE_URL (build category, only consumed by the
 * removed Dockerfile) and HOSPEDA_BREVO_PRELAUNCH_NEWSLETTER_LIST_ID (email
 * category, only consumed by the removed landing-only newsletter endpoint).
 *
 * 243 (2026-07-01, SPEC-287 T-009 merge): -1 vs the independently-derived 244
 * on staging (NOSPEC:remove-landing), removed HOSPEDA_MAX_COLLECTIONS_PER_USER
 * (features category). Favorites collections moved from an env-var cap to a
 * per-plan billing LimitKey (MAX_COLLECTIONS); the env var no longer exists.
 * Both removals landed independently off the same 246 base; merged total
 * reflects both (246 - 2 - 1 = 243).
 *
 * 244 (2026-07-01, SPEC-286 merge): +1 vs the independently-derived 243
 * above, adding HOSPEDA_ALERT_PRICE_DROP_THRESHOLD_PCT (features category,
 * SPEC-286 price-drop alerts). Landed on staging independently off the same
 * 244 (post-landing-removal) base as this branch's collections removal;
 * merged total reflects both (243 + 1 = 244).
 *
 * 247 (2026-07-02, HOS-45 T-015): corrects undocumented drift discovered
 * while removing HOSPEDA_MERCADOLIBRE_TOKEN. Earlier HOS-45 tasks (T-001
 * through T-014) registered 4 OAuth vars for the MercadoLibre refresh-token
 * flow without bumping this constant: HOSPEDA_MERCADOLIBRE_CLIENT_ID,
 * HOSPEDA_MERCADOLIBRE_CLIENT_SECRET, HOSPEDA_MERCADOLIBRE_REDIRECT_URI, and
 * HOSPEDA_OAUTH_VAULT_MASTER_KEY (all integrations category) — net +4 vs
 * the recorded 244 (244 + 4 = 248). T-015 then
 * hard-cut-removes the now-obsolete HOSPEDA_MERCADOLIBRE_TOKEN static
 * access-token credential (integrations category, -1), since the OAuth
 * flow fully replaces it with no deprecation period (248 - 1 = 247).
 *
 * 248 (2026-07-03, HOS-64 G-4): +1 HOSPEDA_SOCIAL_VAULT_MASTER_KEY
 * (social-automation category), registered off the same 247 base ahead of
 * the HOS-45 merge above, for the social credential vault's AES-256-GCM
 * master key. Surfaced as CI drift only when this long-lived branch merged
 * staging afterward (247 + 1 = 248).
 *
 * 244 (2026-07-03, HOS-64 T-042): -4 vs 248, hard-cut-removes the legacy
 * plaintext sources HOSPEDA_AI_SOCIAL_KEY, HOSPEDA_OPERATOR_PIN,
 * HOSPEDA_OPERATOR_PIN_HASH, and HOSPEDA_MAKE_API_KEY (all
 * social-automation category) now that every runtime read-site (T-021–T-024)
 * reads exclusively from the vault. Landed ahead of the staging/prod
 * migration-and-verify steps (T-033/T-034/T-038/T-039) by explicit decision
 * — see docs/guides/environment-variables.md (248 - 4 = 244).
 *
 * 247 (2026-07-04, HOS-79 T-002): +3 vars that shared packages read directly
 * via process.env and were never registered, so env:check:registry (schema-based)
 * could not catch them: HOSPEDA_TAG_USER_QUOTA_PER_USER (service-core, features),
 * HOSPEDA_DEPLOY_ENV (media, core), HOSPEDA_QZPAY_TEST_CONTROL_ENABLED (billing,
 * testing). All three are added to the API's KNOWN_GAPS_REGISTRY_NOT_IN_SCHEMA
 * (read by packages, not by ApiEnvBaseSchema); 244 + 3 = 247.
 *
 * 250 (2026-07-04, HOS-79 T-007): +3 more real gaps surfaced by the new
 * env:check:usage scanner (the very tool this spec builds), not previously
 * known: CLOUDFLARE_ZONE_ID and CLOUDFLARE_API_TOKEN (secret) read by the web
 * ISR revalidation endpoint (apps: ['web'], integrations), and
 * HOSPEDA_SEED_SUPER_ADMIN_EMAIL read by the seed super-admin loader (apps:
 * ['seed'], database — mirrors the already-registered _PASSWORD). The two
 * CLOUDFLARE_* vars are added to the WEB app's KNOWN_GAPS_REGISTRY_NOT_IN_SCHEMA
 * (read via process.env in the revalidate route, not the web Zod schema);
 * 247 + 3 = 250.
 *
 * 249 (2026-07-06, HOS-67 R-6): -1. HOSPEDA_MAKE_INBOUND_KEY (social-automation)
 * removed alongside the dead Make.com inbound callback routes it gated — those
 * routes were superseded by the synchronous "Webhook Response" model and only
 * that env var read them; 250 - 1 = 249.
 *
 * 250 (2026-07-06, env-registry-hygiene follow-up to HOS-79): +1
 * WEEKLY_RESTART_HEARTBEAT_URL (monitoring category, apps: ['api']) — a real,
 * legitimately-used var (scripts/server-tools/weekly-restart.sh), previously
 * missing from the registry entirely. Read directly by the crontab-run bash
 * script on the VPS host, NOT by the api Node process itself; registered
 * under 'api' as the closest fit since the registry has no host/ops app id.
 * `hops env-doctor` also reported several OTHER vars as "present on Coolify,
 * absent from registry" that turned out on investigation to be either (a)
 * already-obsolete vars hard-cut-removed by earlier specs (HOSPEDA_AI_SOCIAL_KEY,
 * HOSPEDA_MAKE_API_KEY, HOSPEDA_OPERATOR_PIN, HOSPEDA_BREVO_PRELAUNCH_NEWSLETTER_LIST_ID
 * — see the 244/HOS-64 T-042 and 244/NOSPEC:remove-landing entries above) that
 * must be deleted from Coolify rather than re-registered, or (b) naming
 * mismatches where the claimed app reads a different, already-registered
 * sibling var (HOSPEDA_SENTRY_ENVIRONMENT vs web's own PUBLIC_SENTRY_ENVIRONMENT;
 * HOSPEDA_POSTHOG_KEY vs admin's own VITE_POSTHOG_KEY; HOSPEDA_SITE_URL vs
 * admin's own VITE_SITE_URL; HOSPEDA_CLOUDINARY_ENV vs the already-registered
 * HOSPEDA_DEPLOY_ENV) — none of these needed a registry change, only a
 * Coolify-side cleanup/rename. 249 + 1 = 250.
 *
 * Sentry prod-hardening added PUBLIC_SENTRY_CSP_REPORT_URI (web) +
 * VITE_SENTRY_CSP_REPORT_URI (admin) — dedicated `hospeda-csp` Sentry project
 * for CSP violation reports, separate from each app's own error-tracking DSN.
 * 250 + 2 = 252.
 *
 * +1 = HOSPEDA_TRIAL_DAYS_OVERRIDE (testing-only trial-length override). 252 + 1 = 253.
 *
 * +1 = HOSPEDA_ALLOW_DESTRUCTIVE_MIGRATION (HOS-25 T-011: production gate for
 * destructive versioned seed data-migrations, mirroring
 * `HOSPEDA_ALLOW_PROD_CLEANUP`). 253 + 1 = 254.
 *
 * +1 = HOSPEDA_SHOW_TEST_BILLING_PLAN (testing-only flag that exposes and
 * enables subscribing to the hidden daily test billing plan,
 * `owner-test-daily`). 254 + 1 = 255.
 *
 * +2 = HOSPEDA_INTERNAL_API_URL + HOSPEDA_INTERNAL_REQUEST_SECRET (HOS-103:
 * internal server-to-server SSR URL + shared secret that exempts SSR traffic
 * from the public rate limit). 255 + 2 = 257.
 *
 * +3 = HOSPEDA_GOOGLE_CALENDAR_CLIENT_ID / _CLIENT_SECRET / _REDIRECT_URI
 * (HOS-157: Google Calendar occupancy sync OAuth client, integrations
 * category). 257 + 3 = 260.
 *
 * +4 = API_RATE_LIMIT_PROTECTED_ENABLED / _WINDOW_MS / _MAX_REQUESTS / _MESSAGE
 * (HOS-186: dedicated rate-limit tier for /api/v1/protected/*, which used to
 * fall through to the `general` catch-all). 260 + 4 = 264.
 *
 * +8 = API_RATE_LIMIT_BILLING_* and API_RATE_LIMIT_WEBHOOK_* (_ENABLED /
 * _WINDOW_MS / _MAX_REQUESTS / _MESSAGE each). HOS-186 drift fix: both tiers
 * were already read by env-config-helpers.ts but had never been registered,
 * so they were absent from .env.example and invisible to operators. The
 * registry↔schema cross-check could not catch it — it diffs the registry
 * against the Zod schema, and these were in neither. 264 + 8 = 272.
 *
 * +1 = VITE_FEEDBACK_ENABLED, the admin twin of PUBLIC_FEEDBACK_ENABLED. It was
 * read via import.meta.env in the admin app but never registered (so it was
 * missing from .env.example AND from the Dockerfile build ARGs — see the
 * dockerfile-build-args I4b reverse gate). 272 + 1 = 273.
 *
 * +1 = HOSPEDA_BILLING_PRICE_INCREASE_ENABLED (HOS-176, billing category, optional,
 * default false) — gates the plan price-INCREASE propagation flow. 273 + 1 = 274.
 *
 * +1 = HOSPEDA_AVATAR_MAX_FILE_SIZE_MB (HOS-322, integrations category, optional,
 * default 5) — gives avatars a cap of their own, replacing a hardcoded byte
 * literal in the upload route. Deliberately lower than the entity-photo cap
 * because avatars are cropped to a thumbnail. 274 + 1 = 275.
 *
 * +1 = ASTRO_KEY (HOS-401, system category, optional, build-stage, web only) —
 * stable encryption key for server-island props. Without it Astro derives a new
 * key per build, so edge-cached HTML can carry a payload the next build cannot
 * decrypt. Consumed by Astro itself at build time, never by our runtime, so it
 * is deliberately absent from serverEnvSchema. 275 + 1 = 276.
 *
 * +1 = HOSPEDA_INDEXNOW_KEY (HOS-585, features category, optional, secret, web
 * only) — the IndexNow key the web app serves as `/<key>.txt` and signs every
 * search-engine change notification with. Optional because an unset key IS the
 * feature's hard kill switch: with no key the emitter cannot run, whatever the
 * admin toggle says. 276 + 1 = 277.
 *
 * +1 = HOSPEDA_BILLING_OWN_PREAPPROVAL_ENABLED (HOS-937, billing category,
 * optional, api only) — feature flag for the own-preapproval accommodation-
 * monthly checkout, ships dark (default false). 277 + 1 = 278.
 *
 * +1 = HOSPEDA_BRAND_PHONE (HOS-364, core category, optional, web only) —
 * single source of truth for the Hospeda brand contact phone number, in
 * call/display form (no AR mobile 9); apps/web/src/lib/brand-phone.ts
 * derives the tel:/wa.me forms from it. Ships with a production-safe
 * default so it is not strictly required. 278 + 1 = 279.
 *
 * +1 = HOSPEDA_BILLING_RECURRING_ADDONS_ENABLED (HOS-847, billing category,
 * optional, api only) — feature flag for recurring add-on charging via a
 * dedicated MercadoPago preapproval per add-on, ships dark (default false)
 * until the full PR chain lands. 279 + 1 = 280.
 *
 * +1 = HOSPEDA_USE_LOCAL_MEDIA_PLACEHOLDERS (HOS-1144, testing category,
 * optional, web only) — resolves every remote media URL to a local
 * placeholder so CI never downloads an image from Cloudinary. Default off,
 * set only by the workflows that build or serve apps/web. Landed on staging
 * independently, off the same 279 base as HOSPEDA_BILLING_RECURRING_ADDONS_ENABLED
 * above — both merge in together, so the combined total is 279 + 2 = 281, not
 * 280 (the value each side would compute alone against the shared base).
 *
 * +4 = API_RATE_LIMIT_AUTH_SESSION_READ_ENABLED / _WINDOW_MS / _MAX_REQUESTS /
 * _MESSAGE (HOS-1153: session READS — `GET /api/auth/get-session`,
 * `GET /api/v1/public/auth/me`, `GET /api/v1/public/auth/status` — get their
 * own tier instead of spending the anti-brute-force `auth` budget, which one
 * admin operator exhausted in a handful of navigations). 281 + 4 = 285.
 *
 * NOT counted here: HOSPEDA_INTERNAL_REQUEST_SECRET gained 'admin' in its
 * `apps` list in the same change. That is an edit to an existing entry, not a
 * new var, so the total is unaffected.
 *
 * +1 = PUBLIC_DAILYMOTION_PLAYER_ID (HOS-1217, integrations category, optional,
 * web only) — Dailymotion's geo host 403s a third-party embed without a Player
 * ID in the URL. 285 + 1 = 286.
 *
 * -14 (HOS-1419 U1.4, retired old-billing vars): the nine old-system-only vars
 * (ADDON_LIFECYCLE_ENABLED, USER_CANCEL_ENABLED, BILLING_POLLING_ENABLED,
 * BILLING_PRICE_INCREASE_ENABLED, BILLING_OWN_PREAPPROVAL_ENABLED,
 * BILLING_RECURRING_ADDONS_ENABLED, TRIAL_DAYS_OVERRIDE, SHOW_TEST_BILLING_PLAN,
 * QZPAY_TEST_CONTROL_ENABLED), MERCADO_PAGO_STATEMENT_DESCRIPTOR and the four
 * API_RATE_LIMIT_BILLING_*. 285 - 14 = 271.
 *
 * +2 = HOSPEDA_HEALTHCHECKS_PING_KEY (secret) and
 * HOSPEDA_HEALTHCHECKS_SLUG_PREFIX (monitoring category, api only) — free
 * Healthchecks.io cron pings for the three cutover jobs (HOS-1742). Both are
 * optional; the ping is a no-op when either is absent. 274 + 2 = 276.
 *
 * +1 = HOSPEDA_MERCADO_PAGO_GOVERNOR_MODE (billing category, api only) — the
 * Mercado Pago traffic governor's kill switch and rollout mode (HOS-1999).
 * 276 + 1 = 277.
 *
 * +4 = HOSPEDA_MCP_ENABLED, HOSPEDA_MCP_RESOURCE_URL,
 * HOSPEDA_MCP_RATE_LIMIT_WINDOW_MS and HOSPEDA_MCP_RATE_LIMIT_MAX (features
 * category, api only) — the MCP server's switch, audience URL and rate limit
 * (HOS-2184). 277 + 4 = 281.
 *
 * +4 = HOSPEDA_UMAMI_URL, HOSPEDA_UMAMI_WEBSITE_ID_WEB,
 * HOSPEDA_UMAMI_WEBSITE_ID_ADMIN, HOSPEDA_UMAMI_API_KEY (monitoring category,
 * api only) — server-side Umami ingestion and stats reads (HOS-2119 T-011).
 * 277 + 4 = 281.
 *
 * +2 = PUBLIC_UMAMI_SCRIPT_URL, PUBLIC_UMAMI_WEBSITE_ID (client-web category,
 * web only) — build-time Umami tracker config (HOS-2119 T-012).
 * 281 + 2 = 283.
 *
 * +2 = VITE_UMAMI_SCRIPT_URL, VITE_UMAMI_WEBSITE_ID (client-admin category,
 * admin only) - build-time Umami tracker config (HOS-2119 T-013).
 * 283 + 2 = 285.
 *
 * -6 = HOSPEDA_POSTHOG_KEY/HOST (api-config), PUBLIC_POSTHOG_KEY/HOST
 * (client-web), VITE_POSTHOG_KEY/HOST (client-admin) - PostHog removed
 * (HOS-2119 T-060). 285 - 6 = 279.
 *
 * Merge of HOS-2184 (+4 MCP and the rest of staging, 287 with PostHog) and
 * HOS-2119 (+8 Umami, -6 PostHog): 287 - 6 + 8 = 289.
 *
 * +1 = HOSPEDA_UMAMI_DATABASE_URL (monitoring category, api only, secret) - the
 * restricted Umami DB role of the recording retention purge (HOS-2347).
 * 289 + 1 = 290.
 *
 * +1 = HOSPEDA_PROVIDER_WATCH_PAYER_EMAIL (billing category, api only) — the
 * payer email of the pending preapprovals the provider watch battery creates
 * and cancels (HOS-1512). 290 + 1 = 291.
 *
 * +1 = HOSPEDA_ACCOUNT_KIT_GALLERY (features category, web only) - the gate of
 * the Mi Cuenta kit gallery page (HOS-2413). 291 + 1 = 292.
 *
 * +1 = INIT_CWD (system category, platform-injected by pnpm) - read by the
 * @repo/help export CLI (HOS-2410). 292 + 1 = 293.
 *
 * HOS-2359 added HOSPEDA_UMAMI_PIXEL_API_KEY (293 + 1 = 294) and HOS-2583 removed
 * it with the campaign pixels (294 - 1 = 293).
 *
 * HOS-2685 added HOSPEDA_DIRECT_EMAIL_FROM_EMAIL (293 + 1 = 294).
 * HOS-2751 added HOSPEDA_EMAIL_RECIPIENT_ALLOWLIST (294 + 1 = 295).
 * HOS-2184 added HOSPEDA_OPENAI_APPS_CHALLENGE_TOKEN (295 + 1 = 296).
 * HOS-2185 added the six HOSPEDA_WHATSAPP_* vars (ASSISTANT_ENABLED,
 * ACCESS_TOKEN, PHONE_NUMBER_ID, APP_SECRET, VERIFY_TOKEN, GRAPH_API_VERSION;
 * features category, api only) (296 + 6 = 302).
 * HOS-2185 T-030 added HOSPEDA_WHATSAPP_DISPLAY_PHONE (302 + 1 = 303).
 * HOS-2185 T-046 added HOSPEDA_WHATSAPP_PILOT_USER_IDS (303 + 1 = 304).
 * HOS-2780 added HOSPEDA_INTEGRATION_VAULT_MASTER_KEY and HOSPEDA_INTEGRATIONS_RELAY_ENABLED (304 + 2 = 306).
 * HOS-2766 T-018 added HOSPEDA_BETTER_AUTH_ADMIN_SECRET (306 + 1 = 307).
 * HOS-2952 added HOSPEDA_CLOUDINARY_USAGE_ALERT_THRESHOLD_PCT (307 + 1 = 308).
 * HOS-3631 removed the social credentials vault key (308 - 1 = 307).
 * HOS-3796 added HOSPEDA_SENTRY_API_TOKEN, HOSPEDA_SENTRY_ORG_SLUG and
 * HOSPEDA_SENTRY_PROJECT_SLUGS (307 + 3 = 310).
 * HOS-3670 removed VITE_DEBUG_ACTOR_ID (310 - 1 = 309).
 * HOS-4504 added HOSPEDA_OPS_API_TOKEN (309 + 1 = 310).
 * HOS-3669 removed two admin locale settings (310 - 2 = 308).
 */
const EXPECTED_VAR_COUNT = 308;

/** Valid type values for an EnvVarDefinition. */
const VALID_TYPES = ['string', 'url', 'number', 'boolean', 'enum'] as const;

/** All expected category identifiers represented in the registry. */
const EXPECTED_CATEGORIES = [
    'core',
    'database',
    'auth',
    'cache',
    'billing',
    'email',
    'newsletter',
    'cron',
    'integrations',
    'monitoring',
    'moderation',
    'testing',
    'debugging',
    'build',
    'i18n',
    'api-config',
    'client-web',
    'client-admin',
    'docker',
    'system',
    'ai'
] as const;

describe('ENV_REGISTRY', () => {
    describe('count', () => {
        it(`should contain exactly ${EXPECTED_VAR_COUNT} variable definitions`, () => {
            // Arrange / Act
            const count = REGISTRY.length;

            // Assert
            expect(count).toBe(EXPECTED_VAR_COUNT);
        });
    });

    // HOS-79 T-002: three vars were read directly via process.env by shared
    // packages (service-core, media, billing) and never registered, so
    // env:check:registry (schema-based) could not catch them. Register them
    // with metadata matching their real usage sites.
    describe('HOS-79 previously-missing vars', () => {
        const byName = (name: string) => REGISTRY.find((entry) => entry.name === name);

        it('registers HOSPEDA_TAG_USER_QUOTA_PER_USER (service-core tag quota)', () => {
            const entry = byName('HOSPEDA_TAG_USER_QUOTA_PER_USER');
            expect(entry, 'HOSPEDA_TAG_USER_QUOTA_PER_USER missing from registry').toBeDefined();
            expect(entry?.type).toBe('number');
            expect(entry?.apps).toContain('api');
        });

        it('registers HOSPEDA_DEPLOY_ENV (media environment resolution)', () => {
            const entry = byName('HOSPEDA_DEPLOY_ENV');
            expect(entry, 'HOSPEDA_DEPLOY_ENV missing from registry').toBeDefined();
            expect(entry?.type).toBe('enum');
            expect(entry?.enumValues).toEqual(['dev', 'test', 'preview', 'prod']);
        });

        // HOS-79 T-007: three MORE gaps the new env:check:usage scanner found
        // (real process.env reads with no registry entry), registered per the
        // owner's decision to close them rather than defer.
        it('registers CLOUDFLARE_ZONE_ID (web ISR revalidation)', () => {
            const entry = byName('CLOUDFLARE_ZONE_ID');
            expect(entry, 'CLOUDFLARE_ZONE_ID missing from registry').toBeDefined();
            expect(entry?.apps).toContain('web');
            expect(entry?.requiredScope).toBe('production');
        });

        it('registers CLOUDFLARE_API_TOKEN (web ISR revalidation, secret)', () => {
            const entry = byName('CLOUDFLARE_API_TOKEN');
            expect(entry, 'CLOUDFLARE_API_TOKEN missing from registry').toBeDefined();
            expect(entry?.apps).toContain('web');
            expect(entry?.secret).toBe(true);
        });

        it('registers HOSPEDA_SEED_SUPER_ADMIN_EMAIL (seed super-admin loader)', () => {
            const entry = byName('HOSPEDA_SEED_SUPER_ADMIN_EMAIL');
            expect(entry, 'HOSPEDA_SEED_SUPER_ADMIN_EMAIL missing from registry').toBeDefined();
            expect(entry?.apps).toContain('seed');
        });
    });

    describe('uniqueness', () => {
        it('should not contain duplicate variable names', () => {
            // Arrange
            const names = REGISTRY.map((entry) => entry.name);

            // Act
            const uniqueNames = new Set(names);

            // Assert
            expect(uniqueNames.size).toBe(names.length);
        });
    });

    describe('descriptions', () => {
        it('should have a non-empty description for every entry', () => {
            for (const entry of REGISTRY) {
                expect(
                    entry.description.trim().length,
                    `${entry.name} has empty description`
                ).toBeGreaterThan(0);
            }
        });
    });

    describe('types', () => {
        it('should have a valid type for every entry', () => {
            for (const entry of REGISTRY) {
                expect(
                    VALID_TYPES.includes(entry.type as (typeof VALID_TYPES)[number]),
                    `${entry.name} has invalid type: ${entry.type}`
                ).toBe(true);
            }
        });

        it('should have non-empty enumValues for every entry with type "enum"', () => {
            const enumEntries = REGISTRY.filter((entry) => entry.type === 'enum');

            for (const entry of enumEntries) {
                expect(
                    entry.enumValues,
                    `${entry.name} has type "enum" but no enumValues`
                ).toBeDefined();

                expect(
                    (entry.enumValues as readonly string[]).length,
                    `${entry.name} has empty enumValues array`
                ).toBeGreaterThan(0);
            }
        });

        it('should not have enumValues on non-enum entries', () => {
            const nonEnumEntries = REGISTRY.filter((entry) => entry.type !== 'enum');

            for (const entry of nonEnumEntries) {
                expect(
                    entry.enumValues,
                    `${entry.name} has enumValues but type is not "enum"`
                ).toBeUndefined();
            }
        });
    });

    describe('apps', () => {
        it('should have at least one app listed for every entry', () => {
            for (const entry of REGISTRY) {
                expect(entry.apps.length, `${entry.name} has no apps listed`).toBeGreaterThan(0);
            }
        });

        it('should only reference valid app identifiers', () => {
            const validApps = new Set(['api', 'web', 'admin', 'mobile', 'docker', 'seed']);

            for (const entry of REGISTRY) {
                for (const app of entry.apps) {
                    expect(validApps.has(app), `${entry.name} references unknown app: ${app}`).toBe(
                        true
                    );
                }
            }
        });
    });

    describe('exampleValue', () => {
        it('should have a non-empty exampleValue for every entry', () => {
            for (const entry of REGISTRY) {
                expect(
                    entry.exampleValue.trim().length,
                    `${entry.name} has empty exampleValue`
                ).toBeGreaterThan(0);
            }
        });
    });

    describe('category', () => {
        it('should have a non-empty category for every entry', () => {
            for (const entry of REGISTRY) {
                expect(
                    entry.category.trim().length,
                    `${entry.name} has empty category`
                ).toBeGreaterThan(0);
            }
        });

        it('should represent all expected categories', () => {
            // Arrange
            const categoriesInRegistry = new Set(REGISTRY.map((entry) => entry.category));

            // Act / Assert
            for (const expected of EXPECTED_CATEGORIES) {
                expect(
                    categoriesInRegistry.has(expected),
                    `Category "${expected}" is not represented in the registry`
                ).toBe(true);
            }
        });
    });

    describe('secret flag', () => {
        it('should mark credential/token variables as secret', () => {
            // NOTE: Sentry DSNs (HOSPEDA_SENTRY_DSN / PUBLIC_SENTRY_DSN /
            // VITE_SENTRY_DSN) are intentionally NOT in this list. Sentry DSNs
            // are write-only ingestion keys, intentionally public per Sentry
            // design (https://docs.sentry.io/concepts/key-terms/dsn-explainer/)
            // and the client variants are bundled into browser JS by design.
            // See env-registry test below for explicit non-secret assertions.
            const expectedSecrets = [
                'HOSPEDA_DATABASE_URL',
                'HOSPEDA_BETTER_AUTH_SECRET',
                'HOSPEDA_BETTER_AUTH_ADMIN_SECRET',
                'HOSPEDA_REDIS_URL',
                'HOSPEDA_GOOGLE_CLIENT_ID',
                'HOSPEDA_GOOGLE_CLIENT_SECRET',
                'HOSPEDA_FACEBOOK_CLIENT_ID',
                'HOSPEDA_FACEBOOK_CLIENT_SECRET',
                'HOSPEDA_LINEAR_API_KEY',
                'HOSPEDA_HEALTHCHECKS_PING_KEY',
                'HOSPEDA_EXCHANGE_RATE_API_KEY',
                'HOSPEDA_MERCADO_PAGO_ACCESS_TOKEN',
                'HOSPEDA_MERCADO_PAGO_WEBHOOK_SECRET',
                'HOSPEDA_EMAIL_API_KEY',
                'HOSPEDA_SEED_SUPER_ADMIN_PASSWORD',
                'POSTGRES_PASSWORD',
                'HOSPEDA_AI_VAULT_MASTER_KEY'
            ];

            for (const name of expectedSecrets) {
                const entry = REGISTRY.find((e) => e.name === name);
                expect(entry, `${name} not found in registry`).toBeDefined();
                expect(entry?.secret, `${name} should be marked as secret`).toBe(true);
            }
        });

        it('should not mark non-sensitive variables as secret', () => {
            const expectedNonSecrets = [
                'HOSPEDA_API_URL',
                'HOSPEDA_SITE_URL',
                'HOSPEDA_BETTER_AUTH_URL',
                'HOSPEDA_CRON_ADAPTER',
                'HOSPEDA_DISABLE_AUTH',
                'HOSPEDA_EMAIL_FROM_EMAIL',
                'HOSPEDA_EMAIL_FROM_NAME',
                'HOSPEDA_COMMIT_SHA',
                'HOSPEDA_SENTRY_DSN',
                'HOSPEDA_SENTRY_ENVIRONMENT',
                'HOSPEDA_HEALTHCHECKS_SLUG_PREFIX',
                'API_PORT',
                'API_CORS_ORIGINS',
                'PUBLIC_API_URL',
                'PUBLIC_SITE_URL',
                'PUBLIC_SENTRY_DSN',
                'VITE_API_URL',
                'VITE_BETTER_AUTH_URL',
                'VITE_SENTRY_DSN',
                'POSTGRES_USER',
                'POSTGRES_DB',
                'NODE_ENV'
            ];

            for (const name of expectedNonSecrets) {
                const entry = REGISTRY.find((e) => e.name === name);
                expect(entry, `${name} not found in registry`).toBeDefined();
                expect(entry?.secret, `${name} should not be marked as secret`).toBe(false);
            }
        });
    });

    describe('required flag', () => {
        it('should mark core vars as required', () => {
            const expectedRequired = [
                'HOSPEDA_DATABASE_URL',
                'HOSPEDA_BETTER_AUTH_SECRET',
                'HOSPEDA_BETTER_AUTH_URL',
                'HOSPEDA_API_URL',
                'HOSPEDA_SITE_URL',
                'PUBLIC_API_URL',
                'PUBLIC_SITE_URL',
                'VITE_API_URL',
                'VITE_BETTER_AUTH_URL',
                'POSTGRES_USER',
                'POSTGRES_PASSWORD',
                'POSTGRES_DB'
            ];

            for (const name of expectedRequired) {
                const entry = REGISTRY.find((e) => e.name === name);
                expect(entry, `${name} not found in registry`).toBeDefined();
                expect(entry?.required, `${name} should be required`).toBe(true);
            }
        });
    });

    describe('HOSPEDA_CRON_ADAPTER enum', () => {
        it('should list only manual and node-cron as valid values', () => {
            const entry = REGISTRY.find((e) => e.name === 'HOSPEDA_CRON_ADAPTER');

            expect(entry).toBeDefined();
            expect(entry?.type).toBe('enum');
            expect(entry?.enumValues).toEqual(['manual', 'node-cron']);
        });
    });

    describe('NODE_ENV enum', () => {
        it('should list development, production, and test as valid values', () => {
            const entry = REGISTRY.find((e) => e.name === 'NODE_ENV');

            expect(entry).toBeDefined();
            expect(entry?.type).toBe('enum');
            expect(entry?.enumValues).toContain('development');
            expect(entry?.enumValues).toContain('production');
            expect(entry?.enumValues).toContain('test');
        });
    });

    describe('API_LOG_LEVEL enum', () => {
        it('should list debug, info, warn, and error as valid values', () => {
            const entry = REGISTRY.find((e) => e.name === 'API_LOG_LEVEL');

            expect(entry).toBeDefined();
            expect(entry?.type).toBe('enum');
            expect(entry?.enumValues).toContain('debug');
            expect(entry?.enumValues).toContain('info');
            expect(entry?.enumValues).toContain('warn');
            expect(entry?.enumValues).toContain('error');
        });
    });

    describe('API_LOG_FORMAT enum', () => {
        it('should list pretty and json as valid values with a pretty default', () => {
            const entry = REGISTRY.find((e) => e.name === 'API_LOG_FORMAT');

            expect(entry).toBeDefined();
            expect(entry?.type).toBe('enum');
            expect(entry?.enumValues).toContain('pretty');
            expect(entry?.enumValues).toContain('json');
            expect(entry?.defaultValue).toBe('pretty');
            expect(entry?.apps).toContain('api');
            expect(entry?.category).toBe('api-config');
        });
    });

    describe('PUBLIC_* variables (client-web category)', () => {
        it('should include PUBLIC_API_URL for the web app', () => {
            const entry = REGISTRY.find((e) => e.name === 'PUBLIC_API_URL');
            expect(entry).toBeDefined();
            expect(entry?.apps).toContain('web');
            expect(entry?.category).toBe('client-web');
        });

        it('should include PUBLIC_SITE_URL for the web app', () => {
            const entry = REGISTRY.find((e) => e.name === 'PUBLIC_SITE_URL');
            expect(entry).toBeDefined();
            expect(entry?.apps).toContain('web');
            expect(entry?.category).toBe('client-web');
        });

        it('should include PUBLIC_SENTRY_DSN NOT marked as secret', () => {
            // Sentry DSNs are intentionally public by design — they ship in
            // the browser bundle and are write-only ingestion keys. See
            // https://docs.sentry.io/concepts/key-terms/dsn-explainer/.
            const entry = REGISTRY.find((e) => e.name === 'PUBLIC_SENTRY_DSN');
            expect(entry).toBeDefined();
            expect(entry?.secret).toBe(false);
        });

        it('should include PUBLIC_SENTRY_RELEASE not marked as secret', () => {
            const entry = REGISTRY.find((e) => e.name === 'PUBLIC_SENTRY_RELEASE');
            expect(entry).toBeDefined();
            expect(entry?.secret).toBe(false);
        });
    });

    describe('VITE_* variables (client-admin category)', () => {
        it('should include VITE_API_URL for the admin app', () => {
            const entry = REGISTRY.find((e) => e.name === 'VITE_API_URL');
            expect(entry).toBeDefined();
            expect(entry?.apps).toContain('admin');
            expect(entry?.category).toBe('client-admin');
        });

        it('should include VITE_BETTER_AUTH_URL marked as required', () => {
            const entry = REGISTRY.find((e) => e.name === 'VITE_BETTER_AUTH_URL');
            expect(entry).toBeDefined();
            expect(entry?.required).toBe(true);
        });

        it('should include VITE_SENTRY_DSN NOT marked as secret', () => {
            // Sentry DSNs are intentionally public by design — they ship in
            // the admin browser bundle and are write-only ingestion keys.
            const entry = REGISTRY.find((e) => e.name === 'VITE_SENTRY_DSN');
            expect(entry).toBeDefined();
            expect(entry?.secret).toBe(false);
        });

        it('should contain all 27 VITE_* admin variables', () => {
            // Arrange
            // 28 original + VITE_SENTRY_CSP_REPORT_URI (Sentry prod-hardening,
            // dedicated hospeda-csp CSP-violation-report project).
            const viteVars = REGISTRY.filter((e) => e.name.startsWith('VITE_'));

            // Assert
            // 27 original VITE_* vars + VITE_TURNSTILE_SITE_KEY (SPEC-301 T-010)
            // + VITE_SENTRY_CSP_REPORT_URI (Sentry prod-hardening)
            // + VITE_FEEDBACK_ENABLED (admin twin of PUBLIC_FEEDBACK_ENABLED) = 30
            // + VITE_UMAMI_SCRIPT_URL + VITE_UMAMI_WEBSITE_ID (HOS-2119 T-013) = 32
            // - VITE_POSTHOG_KEY + VITE_POSTHOG_HOST (HOS-2119 T-060) = 30
            // - VITE_DEBUG_ACTOR_ID (HOS-3670) = 29; - two locale settings (HOS-3669) = 27.
            expect(viteVars.length).toBe(27);
        });
    });

    describe('Docker variables', () => {
        it('should include POSTGRES_USER, POSTGRES_PASSWORD, POSTGRES_DB as required', () => {
            const requiredDockerVars = ['POSTGRES_USER', 'POSTGRES_PASSWORD', 'POSTGRES_DB'];
            for (const name of requiredDockerVars) {
                const entry = REGISTRY.find((e) => e.name === name);
                expect(entry, `${name} not found in registry`).toBeDefined();
                expect(entry?.required, `${name} should be required`).toBe(true);
                expect(entry?.apps).toContain('docker');
                expect(entry?.category).toBe('docker');
            }
        });

        it('should include POSTGRES_PORT and REDIS_PORT as optional', () => {
            const optionalDockerVars = ['POSTGRES_PORT', 'REDIS_PORT'];
            for (const name of optionalDockerVars) {
                const entry = REGISTRY.find((e) => e.name === name);
                expect(entry, `${name} not found in registry`).toBeDefined();
                expect(entry?.required, `${name} should be optional`).toBe(false);
            }
        });

        it('should mark POSTGRES_PASSWORD as secret', () => {
            const entry = REGISTRY.find((e) => e.name === 'POSTGRES_PASSWORD');
            expect(entry?.secret).toBe(true);
        });
    });

    describe('System variables', () => {
        it('should include NODE_ENV available to api, web, and admin', () => {
            const entry = REGISTRY.find((e) => e.name === 'NODE_ENV');
            expect(entry).toBeDefined();
            expect(entry?.apps).toContain('api');
            expect(entry?.apps).toContain('web');
            expect(entry?.apps).toContain('admin');
            expect(entry?.category).toBe('system');
        });

        it('should include CI as a system var', () => {
            const entry = REGISTRY.find((e) => e.name === 'CI');
            expect(entry, 'CI not found in registry').toBeDefined();
            expect(entry?.category).toBe('system');
            expect(entry?.secret).toBe(false);
        });
    });

    describe('var count per category', () => {
        it('should match expected distribution across categories', () => {
            // Arrange
            const countByCategory: Record<string, number> = {};
            for (const entry of REGISTRY) {
                countByCategory[entry.category] = (countByCategory[entry.category] ?? 0) + 1;
            }

            // Assert - snapshot of var counts per category
            expect(countByCategory).toMatchSnapshot();
        });
    });

    describe('HOSPEDA_UMAMI_PIXEL_API_KEY (removed by HOS-2583)', () => {
        it('is no longer registered', () => {
            expect(REGISTRY.find((e) => e.name === 'HOSPEDA_UMAMI_PIXEL_API_KEY')).toBeUndefined();
        });

        it('the Umami database URL entry no longer mentions it', () => {
            const entry = REGISTRY.find((e) => e.name === 'HOSPEDA_UMAMI_DATABASE_URL');

            expect(entry?.howToObtain).not.toContain('HOSPEDA_UMAMI_PIXEL_API_KEY');
        });
    });

    describe('HOSPEDA_AI_VAULT_MASTER_KEY (SPEC-173 T-003)', () => {
        it('should be registered, secret, optional, category ai, apps includes api', () => {
            const entry = REGISTRY.find((e) => e.name === 'HOSPEDA_AI_VAULT_MASTER_KEY');

            expect(entry, 'HOSPEDA_AI_VAULT_MASTER_KEY not found in registry').toBeDefined();
            expect(entry?.secret, 'should be marked as secret').toBe(true);
            expect(entry?.required, 'should be optional (not required)').toBe(false);
            expect(entry?.category, 'should belong to the ai category').toBe('ai');
            expect(entry?.apps, 'should list api as a consumer').toContain('api');
        });
    });

    describe('HOSPEDA_BETTER_AUTH_ADMIN_SECRET (HOS-2766 T-018)', () => {
        const entry = REGISTRY.find((e) => e.name === 'HOSPEDA_BETTER_AUTH_ADMIN_SECRET');
        const webEntry = REGISTRY.find((e) => e.name === 'HOSPEDA_BETTER_AUTH_SECRET');

        it('is registered as a required api-only auth secret', () => {
            expect(entry, 'HOSPEDA_BETTER_AUTH_ADMIN_SECRET not found in registry').toBeDefined();
            expect(entry?.type).toBe('string');
            expect(entry?.required).toBe(true);
            expect(entry?.secret).toBe(true);
            expect(entry?.category).toBe('auth');
            expect(entry?.apps).toEqual(['api']);
        });

        it('documents that it must differ from the web secret, in both languages', () => {
            expect(entry?.description).toContain('HOSPEDA_BETTER_AUTH_SECRET');
            expect(entry?.descriptionEs).toContain('HOSPEDA_BETTER_AUTH_SECRET');
            expect(entry?.howToObtain).toContain('openssl rand -base64 32');
            expect(entry?.howToObtainEs).toContain('openssl rand -base64 32');
        });

        it('has a 44-char base64 example value distinct from the web one', () => {
            expect(entry?.exampleValue).toMatch(/^[A-Za-z0-9+/]{43}=$/);
            expect(entry?.exampleValue).not.toBe(webEntry?.exampleValue);
        });
    });

    describe('prefix coverage', () => {
        it('should contain HOSPEDA_*, API_*, PUBLIC_*, VITE_* prefixes and unprefixed vars', () => {
            // Arrange
            const names = REGISTRY.map((e) => e.name);

            // Act / Assert — at least one entry per expected prefix group
            expect(names.some((n) => n.startsWith('HOSPEDA_'))).toBe(true);
            expect(names.some((n) => n.startsWith('API_'))).toBe(true);
            expect(names.some((n) => n.startsWith('PUBLIC_'))).toBe(true);
            expect(names.some((n) => n.startsWith('VITE_'))).toBe(true);
            // Unprefixed (Docker/System vars like NODE_ENV, POSTGRES_USER, etc.)
            expect(
                names.some(
                    (n) =>
                        !n.startsWith('HOSPEDA_') &&
                        !n.startsWith('API_') &&
                        !n.startsWith('PUBLIC_') &&
                        !n.startsWith('VITE_')
                )
            ).toBe(true);
        });
    });
});
