/**
 * @file rules-wiring.ts
 * @description api static guards over startup and auth wiring (HOS-2808 T-7.2). Each rule
 * keeps the header of the vitest file it replaces.
 */

import { API_SRC, type ApiStaticRule, checkFile, checkText, stripAllComments } from './core.js';

/**
 * auth.ts Partner verification hook: registers `beforeEmailVerification` and forwards the
 * Better Auth user identity.
 */
const authPartnerClaimHook: ApiStaticRule = {
    id: 'auth-partner-claim-hook',
    origin: 'apps/api/test/lib/auth-partner-claim-hook.test.ts',
    check: ({ tree }) =>
        checkFile({
            tree,
            file: `${API_SRC}/lib/auth.ts`,
            present: [
                /beforeEmailVerification:\s*async\s*\(user\)\s*=>\s*\{\s*await claimPartnerOnEmailVerification\(\{\s*userId:\s*user\.id,\s*email:\s*user\.email\s*\}\);/
            ]
        })
};

/** Slices the `advanced: { ... }` block of the Better Auth config, up to `databaseHooks:`. */
export function sliceAdvancedBlock(source: string): string {
    const start = source.indexOf('\n        advanced: {');
    const end = source.indexOf('\n        databaseHooks: {', start);
    if (start === -1 || end === -1) return '';
    return source.slice(start, end);
}

/** Slices the `buildBaseAuthOptions({ ... })` call in `auth.ts`, up to its closing `}),`. */
export function sliceBuildBaseCall(source: string): string {
    const start = source.indexOf('buildBaseAuthOptions({');
    const end = source.indexOf('\n        }),', start);
    if (start === -1 || end === -1) return '';
    return source.slice(start, end);
}

/**
 * CI guard: Better Auth must name its session cookie per deployment (HOS-955).
 *
 * Staging and production scope the session cookie to the same apex domain
 * (`hospeda.com.ar`). The cookie NAME is the only thing that keeps the two
 * environments from overwriting each other's session in the browser, and it
 * comes from one line in the `betterAuth({ advanced })` config. Instantiating
 * Better Auth under test needs a live DB, so the wiring is asserted over the
 * source: the shared `advanced` block (`auth-base-options.ts`, HOS-2766) must
 * set `cookiePrefix` from its input, and `auth.ts` must feed that input from
 * the shared `@repo/config` resolver, keyed on `HOSPEDA_DEPLOY_ENV`, the same
 * input the web app uses to recognize the cookie.
 */
const authCookiePrefixWiring: ApiStaticRule = {
    id: 'auth-cookie-prefix-wiring',
    origin: 'apps/api/test/lib/auth-cookie-prefix-wiring.guard.test.ts',
    check: ({ tree }) => {
        const authFile = `${API_SRC}/lib/auth.ts`;
        const baseFile = `${API_SRC}/lib/auth-base-options.ts`;
        const auth = tree.read(authFile);
        return [
            ...checkText({
                label: `${baseFile} (advanced block)`,
                text: sliceAdvancedBlock(tree.read(baseFile)),
                present: ['crossSubDomainCookies', /^\s*cookiePrefix: input\.cookiePrefix,$/m],
                absent: ['databaseHooks']
            }),
            ...checkText({
                label: `${authFile} (buildBaseAuthOptions call)`,
                text: sliceBuildBaseCall(auth),
                present: [
                    "surface: 'web'",
                    /cookiePrefix: resolveAuthCookiePrefix\(\{\s*deployEnv: env\.HOSPEDA_DEPLOY_ENV,\s*surface: 'web'\s*\}\),/
                ]
            }),
            ...checkText({
                label: authFile,
                text: auth,
                present: [
                    /^import \{[^}]*\bresolveAuthCookiePrefix\b[^}]*\} from '@repo\/config';$/m
                ]
            })
        ];
    }
};

const AUTH_SOURCE_FILE = /\.(?:ts|tsx|astro)$/;
const AUTH_TEST_OR_TYPES =
    /(?:\.(?:test|spec)\.[cm]?[jt]sx?$)|\.d\.ts$|(?:^|\/)(?:test|tests|__tests__|e2e)\//;
const AUTH_SKIPPED_DIRS = new Set(['node_modules', 'dist', '.astro', '.turbo', '.output']);
const COMMENT_LINE = /^\s*(?:\*|\/\/|\/\*)/;
/** A property read of `role` on the receivers a Better Auth user can arrive as. */
export const USER_ROLE_READ =
    /\b(?:session\??\.user|sessionUser|authUser|currentUser|user)\??\.role\b/;

/**
 * CI guard: Better Auth's runtime schema validation stays ON, and the
 * `users.role` placeholder it requires is never read (HOS-1932).
 *
 * Better Auth 1.7 compares the Drizzle schema with the fields its plugins
 * declare and fails every auth request when they differ. The admin plugin
 * declares `user.role`; HOS-296 had dropped `users.role` (roles live in
 * `user_role`), so sign-up answered 500 `Drizzle schema mismatch: Missing
 * columns user.role`. PR #3938 silenced that with
 * `advanced.database.validateSchema: false`; HOS-1932 instead restored the
 * column as a nullable, always-NULL placeholder and turned validation back on,
 * so a future schema drift is reported instead of hidden.
 *
 * The wiring is asserted over source because instantiating Better Auth needs a
 * live DB; the E2E P0 sign-up flow in CI is the behavioural gate.
 *
 * The second half pins the other side of the deal: the column is NOT a role
 * store. Authorization is `PermissionEnum` resolved from `user_role`, so no
 * production code may read `user.role` / `session.user.role`. This scan only
 * sees those literal receivers; the broader "role never decides" guard is
 * `scripts/check-role-never-decides.ts`.
 */
const authSchemaValidation: ApiStaticRule = {
    id: 'auth-schema-validation',
    origin: 'apps/api/test/lib/auth-schema-validation.guard.test.ts',
    check: ({ tree }) => {
        const authFile = `${API_SRC}/lib/auth.ts`;
        const schemaFile = 'packages/db/src/schemas/user/user.dbschema.ts';
        const violations = checkText({
            label: `${authFile} (comment lines dropped)`,
            text: tree
                .read(authFile)
                .split('\n')
                .filter((line) => !COMMENT_LINE.test(line))
                .join('\n'),
            absent: [/validateSchema\s*:/]
        });
        const declaration = tree.read(schemaFile).match(/^\s*role:\s*(.+),\s*$/m)?.[1];
        if (declaration !== "text('role')") {
            violations.push(
                `${schemaFile}: users.role must be declared as text('role') (nullable, no default), found ${String(declaration)}`
            );
        }
        const files = ['apps', 'packages']
            .flatMap((group) =>
                tree.subdirs(group).flatMap((pkg) =>
                    tree.walk({
                        dir: `${group}/${pkg}/src`,
                        optional: true,
                        skipDir: (name) => AUTH_SKIPPED_DIRS.has(name)
                    })
                )
            )
            .filter((file) => AUTH_SOURCE_FILE.test(file))
            .filter((file) => !AUTH_TEST_OR_TYPES.test(file) && !file.startsWith('packages/seed/'));
        if (files.length <= 1000) {
            violations.push(`only ${files.length} production sources scanned, expected > 1000`);
        }
        for (const file of files) {
            tree.read(file)
                .split('\n')
                .forEach((text, index) => {
                    if (!COMMENT_LINE.test(text) && USER_ROLE_READ.test(text)) {
                        violations.push(
                            `${file}:${index + 1}: reads user.role (a placeholder, never a role)`
                        );
                    }
                });
        }
        return violations;
    }
};

/** Counts non-overlapping matches of a global pattern. */
const countMatches = (source: string, pattern: RegExp): number =>
    source.match(pattern)?.length ?? 0;

/**
 * Static guard for H-56: every lockout-recording site in `handler.ts` must be
 * gated by `shouldCountAuthAttempt`.
 *
 * Why a guard and not four more unit tests: the bug was never that the rule was
 * wrong, it was that four independent call sites each re-implemented the
 * exclusion by hand and only one status made it in. Sign-in wrote
 * `response.status === 200`; the other three wrote `response.status !== 429`.
 * Testing today's four sites would not stop a fifth endpoint from being added
 * next month with the same hand-rolled condition. This asserts the property that
 * actually matters (no recording site escapes the gate) and fails on the
 * addition, not on the incident.
 *
 * The check reads the real source file, and it counts CALLS (an opening paren)
 * rather than bare identifiers, so the import statement at the top of the file
 * is not mistaken for a call site.
 */
const authHandlerLockoutGate: ApiStaticRule = {
    id: 'auth-handler-lockout-gate',
    origin: 'apps/api/test/routes/auth/handler.lockout-gate.guard.test.ts',
    check: ({ tree }) => {
        const file = `${API_SRC}/routes/auth/handler.ts`;
        const source = tree.read(file);
        const violations = checkText({
            label: file,
            text: source,
            present: [
                'shouldCountAuthAttempt',
                "app.post('/sign-in/email'",
                /^export const shouldCountAuthAttempt/m
            ],
            absent: [/response\.status\s*!==\s*429/]
        });
        if (source.length <= 1000) violations.push(`${file}: too short to be the handler`);
        const recording = countMatches(source, /\brecordFailedAttempt(?:ByKey)?\(/g);
        const gated = countMatches(
            source,
            /\bshouldCountAuthAttempt\(\{\s*status:\s*response\.status\s*\}\)/g
        );
        if (recording === 0) violations.push(`${file}: no lockout-recording call site found`);
        if (gated !== recording) {
            violations.push(
                `${file}: ${recording} lockout-recording call(s) but ${gated} shouldCountAuthAttempt gate(s)`
            );
        }
        return violations;
    }
};

/**
 * HOS-2540 static guard: the API points the email logo at its own origin.
 *
 * `@repo/email` defaults the logo to production. If the call that configures it
 * disappears from `apps/api/src/index.ts`, every unit test stays green and
 * staging emails quietly go back to a broken logo. `index.ts` boots the server
 * on import, so this reads the source and anchors on symbols, not on formatting.
 * The call must also sit before the first place an email can be rendered.
 */
const emailAssetsRegistration: ApiStaticRule = {
    id: 'email-assets-registration',
    origin: 'apps/api/test/services/email-preview/email-assets-registration.guard.test.ts',
    check: ({ tree }) => {
        const file = `${API_SRC}/index.ts`;
        const source = tree.read(file);
        const violations = checkText({
            label: file,
            text: source,
            present: [
                /import\s*\{[^}]*\bconfigureEmailAssets\b[^}]*\}\s*from\s*'@repo\/email'/s,
                /configureEmailAssets\(\s*\{\s*siteUrl:\s*env\.HOSPEDA_SITE_URL\s*[,}]/
            ],
            absent: [/pixelBaseUrl|checkEmailPixelBaseUrl/]
        });
        const validated = source.indexOf('validateApiEnv();');
        const configured = source.search(/configureEmailAssets\(\s*\{/);
        const cron = source.indexOf('startCronScheduler()');
        if (!(validated > -1 && configured > validated && cron > configured)) {
            violations.push(
                `${file}: configureEmailAssets must run after validateApiEnv() and before startCronScheduler()`
            );
        }
        return violations;
    }
};

const SETTER = 'setCalendarConnectionRevocationPort';
const ADAPTER = 'calendarConnectionRevocationAdapter';

/**
 * HOS-663: static guard, the revocation adapter is actually registered.
 *
 * The port/adapter split has three pieces and only two of them were tested.
 * `service-core` declares the port and falls back to
 * `{ revoked: false, reason: 'no revocation adapter registered' }` when nothing
 * is registered; `apps/api` implements the adapter. The wire between them is a
 * single call in `apps/api/src/index.ts`, and if it goes missing NOTHING fails:
 * the cascade keeps working, the delete succeeds, every unit test stays green,
 * and every single grant is quietly left open with a stamped row nobody is
 * watching. A missing registration degrades exactly like a provider with no
 * revocation endpoint, which is the one failure mode designed to look normal.
 *
 * `index.ts` cannot be imported (it boots the server on import), so this reads the
 * source. It anchors on the two SYMBOLS rather than on a formatted line, so Biome
 * reflowing the call cannot break it. The `.js` suffix of the adapter import is
 * optional on purpose, and the setter must be CALLED with the adapter: importing it is
 * not wiring it.
 */
const calendarRevocationPortRegistration: ApiStaticRule = {
    id: 'calendar-revocation-port-registration',
    origin: 'apps/api/test/services/calendar-sync/revocation-port-registration.guard.test.ts',
    check: ({ tree }) => [
        ...checkFile({
            tree,
            file: `${API_SRC}/index.ts`,
            present: [
                SETTER,
                new RegExp(
                    `import\\s*\\{[^}]*\\b${SETTER}\\b[^}]*\\}\\s*from\\s*'@repo/service-core'`,
                    's'
                ),
                new RegExp(
                    `import\\s*\\{[^}]*\\b${ADAPTER}\\b[^}]*\\}\\s*from\\s*'\\./services/calendar-sync/calendar-connection-revocation\\.adapter(\\.js)?'`,
                    's'
                ),
                new RegExp(`${SETTER}\\s*\\(\\s*${ADAPTER}\\s*\\)`)
            ]
        }),
        ...checkFile({
            tree,
            file: `${API_SRC}/services/calendar-sync/calendar-connection-revocation.adapter.ts`,
            present: [new RegExp(`export\\s+const\\s+${ADAPTER}\\b`)]
        })
    ]
};

/** Whether `name(` is called at an identifier boundary, outside comments. */
const callsFunction = (source: string, name: string): boolean =>
    new RegExp(`(?<![\\w$])${name}\\s*\\(`).test(stripAllComments(source));

/**
 * TEST:1738:3 AC:1738:1 AC:1738:3: effective-set invalidation is registered. `index.ts`
 * calls `subscribeEffectiveSetCoverageInvalidation` at composition time and the listener
 * module keeps calling `subscribeCoverageInvalidation`. Comments are removed so a
 * commented-out call never satisfies the guard, and the call is anchored at an
 * identifier boundary so a longer name is not accepted.
 */
const effectiveSetCoverageInvalidation: ApiStaticRule = {
    id: 'effective-set-coverage-invalidation',
    origin: 'apps/api/test/utils/effective-set-coverage-invalidation.guard.test.ts',
    check: ({ tree }) => {
        const index = `${API_SRC}/index.ts`;
        const listener = `${API_SRC}/utils/effective-set-coverage-invalidation.ts`;
        return [
            ...(callsFunction(tree.read(index), 'subscribeEffectiveSetCoverageInvalidation')
                ? []
                : [`${index}: must call subscribeEffectiveSetCoverageInvalidation()`]),
            ...(callsFunction(tree.read(listener), 'subscribeCoverageInvalidation')
                ? []
                : [`${listener}: must call subscribeCoverageInvalidation()`])
        ];
    }
};

/**
 * HOS-1718: listing featured sync composition is wired. `index.ts` calls
 * `subscribeListingFeaturedSync` outside comments, and `reconciler-ports.ts` declares
 * `featured`.
 */
const featuredSyncListener: ApiStaticRule = {
    id: 'featured-sync-listener',
    origin: 'apps/api/test/utils/listing-featured/featured-sync-listener.guard.test.ts',
    check: ({ tree }) => [
        ...(callsFunction(tree.read(`${API_SRC}/index.ts`), 'subscribeListingFeaturedSync')
            ? []
            : [`${API_SRC}/index.ts: must call subscribeListingFeaturedSync() outside comments`]),
        ...checkFile({
            tree,
            file: `${API_SRC}/utils/listing-publication/reconciler-ports.ts`,
            present: [/\bfeatured\s*:\s*\{/]
        })
    ]
};

/** The wiring rules, in report order. */
export const WIRING_RULES: readonly ApiStaticRule[] = [
    authPartnerClaimHook,
    authCookiePrefixWiring,
    authSchemaValidation,
    authHandlerLockoutGate,
    emailAssetsRegistration,
    calendarRevocationPortRegistration,
    effectiveSetCoverageInvalidation,
    featuredSyncListener
];
