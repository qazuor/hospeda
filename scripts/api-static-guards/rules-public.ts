/**
 * @file rules-public.ts
 * @description api static guards over public reads, actors and route-tree hygiene
 * (HOS-2808 T-7.2). Each rule keeps the header of the vitest file it replaces.
 */

import {
    API_SRC,
    type ApiStaticRule,
    checkFile,
    compareSets,
    ROUTES,
    relativeTo,
    scanFloor
} from './core.js';

/**
 * HOS-2082 producer-side guard: the public venue and experience review readers must
 * project `overallRating`, because the web review card shows it instead of the dimension
 * mean (`averageRating`).
 */
const publicReviewOverallRating: ApiStaticRule = {
    id: 'public-review-overall-rating',
    origin: 'apps/api/test/routes/public-review-overall-rating.guard.test.ts',
    check: ({ tree }) =>
        ['venue', 'experience'].flatMap((vertical) =>
            checkFile({
                tree,
                file: `${ROUTES}/${vertical}/public/getReviews.ts`,
                present: [/\.pick\(\{[^}]*overallRating:\s*true/s]
            })
        )
};

const PUBLIC_REVIEW_READERS: Readonly<Record<string, string>> = {
    'apps/api/src/routes/accommodation/reviews/public/list.ts': 'listingShowsReviews (HOS-1502)',
    'apps/api/src/routes/experience/public/getReviews.ts': 'listingShowsReviews (HOS-1502)',
    'apps/api/src/routes/venue/public/getReviews.ts': 'listingShowsReviews (HOS-1502)',
    'apps/api/src/routes/stats/public/get-platform-stats.ts':
        'listingReviewsShownCondition (HOS-1686, S2-S4)',
    'apps/api/src/routes/testimonials/public/list.ts': 'listingReviewsShownCondition (HOS-1686, S1)'
};
const REVIEW_READER_PATTERN =
    /\b(AccommodationReviewService|VenueReviewService|ExperienceReviewService|StatsService)\b|\b(accommodationReviews|venueReviews|experienceReviews)\b/;

/**
 * TEST:1686:5 AC:1686:5 public review readers census: the public listing-review readers
 * match a frozen inventory, and each records the rule it applies. A new or missing reader
 * fails until the rule is applied and the reader is added to the inventory.
 */
const publicReviewReaders: ApiStaticRule = {
    id: 'public-review-readers',
    origin: 'apps/api/test/routes/public-review-readers.guard.test.ts',
    check: ({ tree }) => [
        ...compareSets({
            label: 'public listing-review readers (apply the rule and update the inventory)',
            expected: Object.keys(PUBLIC_REVIEW_READERS),
            actual: tree
                .walk({ dir: ROUTES })
                .filter((file) => /\.tsx?$/.test(file) && file.includes('/public/'))
                .filter((file) => REVIEW_READER_PATTERN.test(tree.read(file)))
        }),
        ...(Object.values(PUBLIC_REVIEW_READERS).length === 5
            ? []
            : ['the reader inventory must record 5 rules'])
    ]
};

/**
 * HOS-2042 owner decision (venues), and HOS-2200 (experiences, same decision): a listing's
 * business contact channels are published on the DETAIL responses only, so nobody can
 * harvest phone numbers in bulk from a list call. The two public LIST routes must project
 * through `<Vertical>PublicListItemSchema` (no `contactInfo`), and the detail routes
 * through `<Vertical>PublicSchema` (with it). The response schema is what strips unknown
 * keys before a payload leaves the API, so which schema each route names IS the exposure
 * control. Merged from the venue and experience guards, which were the same rule.
 */
const publicListNoContactInfo: ApiStaticRule = {
    id: 'public-list-no-contact-info',
    origin: 'apps/api/test/static-guards/venue-public-list-no-contact-info.guard.test.ts, apps/api/test/static-guards/experience-public-list-no-contact-info.guard.test.ts',
    check: ({ tree }) =>
        [
            ['venue', 'Venue'],
            ['experience', 'Experience']
        ].flatMap(([dir, name]) => [
            ...['list.ts', 'getByDestination.ts'].flatMap((file) =>
                checkFile({
                    tree,
                    file: `${ROUTES}/${dir}/public/${file}`,
                    present: [`responseSchema: ${name}PublicListItemSchema`],
                    absent: [new RegExp(`responseSchema:\\s*${name}PublicSchema`)]
                })
            ),
            ...['getBySlug.ts', 'getById.ts'].flatMap((file) =>
                checkFile({
                    tree,
                    file: `${ROUTES}/${dir}/public/${file}`,
                    present: [new RegExp(`responseSchema:\\s*${name}PublicSchema`)]
                })
            )
        ])
};

/**
 * HOS-1792. Every public venue route that serializes a venue listing (`VenuePublicSchema`,
 * or `VenuePublicListItemSchema` for the list routes, HOS-2042) can carry
 * `menuFileUrl`/`menuFileKind`, which are plan-gated. It must therefore pass through the
 * section-aware public listing projector, which resolves the owner's menu state once per
 * page.
 *
 * Source-text predicate, so its limit is a gate spelled some other way. The public
 * readers must keep using the projector, and the catalog must retain the legacy response
 * fields as read-only menu fields.
 */
const venuePublicReadsGateMenuFile: ApiStaticRule = {
    id: 'venue-public-reads-gate-menu-file',
    origin: 'apps/api/test/static-guards/venue-public-reads-gate-menu-file.guard.test.ts',
    check: ({ tree }) => {
        const dir = `${ROUTES}/venue/public`;
        const readers = ['getById.ts', 'getBySlug.ts', 'list.ts', 'getByDestination.ts'];
        const serializers = tree
            .walk({ dir, shallow: true })
            .filter(
                (file) =>
                    file.endsWith('.ts') &&
                    /responseSchema:\s*VenuePublic(?:ListItem)?Schema\b/.test(tree.read(file))
            )
            .map((file) => relativeTo({ base: dir, path: file }));
        const violations = readers
            .filter((file) => !serializers.includes(file))
            .map((file) => `${dir}/${file}: no longer serializes a venue listing`);
        for (const file of readers) {
            violations.push(
                ...checkFile({
                    tree,
                    file: `${dir}/${file}`,
                    present: [/\bprojectPublicListings\b/]
                })
            );
        }
        const catalogFile = 'packages/schemas/src/catalog/listing-sections.ts';
        const catalog = tree.read(catalogFile);
        const venueStart = catalog.indexOf('venue: [');
        const experienceStart = catalog.indexOf('experience: [', venueStart);
        const menuStart = catalog.indexOf("id: 'menu'", venueStart);
        if (!(venueStart >= 0 && menuStart > venueStart && menuStart < experienceStart)) {
            return [...violations, `${catalogFile}: the venue menu section was not found`];
        }
        const menuFields =
            catalog.slice(menuStart).match(/readOnlyFields:\s*\[([^\]]*)\]/)?.[1] ?? '';
        for (const field of ['menuFileUrl', 'menuFileKind', 'menuSections']) {
            if (!new RegExp(`\\b${field}\\b`).test(menuFields))
                violations.push(
                    `${catalogFile}: the venue menu must declare ${field} as read-only`
                );
        }
        return violations;
    }
};

const PERMISSION_HELPER = 'PERMISSION_HELPER';
const BASE_METHOD_DELEGATES: Readonly<Record<string, readonly string[]>> = {
    search: ['_executeSearch', '_executeCount'],
    count: ['_executeCount'],
    getById: [PERMISSION_HELPER],
    getBySlug: [PERMISSION_HELPER],
    getByField: [PERMISSION_HELPER]
};

/** A class member body, by the repo's four-space Biome layout; null when not declared here. */
export function extractMethodBody(args: {
    readonly source: string;
    readonly name: string;
    readonly topLevel?: boolean;
}): string | null {
    const lines = args.source.split('\n');
    const declaration = args.topLevel
        ? new RegExp(`^export function ${args.name}\\(`)
        : new RegExp(`^ {4}(?:public |protected |private )?(?:async )?${args.name}\\(`);
    const close = args.topLevel ? '}' : '    }';
    const start = lines.findIndex((line) => declaration.test(line));
    if (start === -1) return null;
    const body: string[] = [];
    for (let i = start; i < lines.length; i++) {
        body.push(lines[i] ?? '');
        if (i > start && lines[i] === close) break;
    }
    return body.join('\n');
}

/**
 * Guard: no public post/event read path is reachable without the public read floor
 * (HOS-374 §5.1.1 / §7.6.5).
 *
 * Before this guard, `PostService` and `EventService` exposed eleven bespoke read methods
 * that never passed through `_executeSearch` and filtered neither `moderationState` nor
 * `lifecycleState`. So this closes the class: it walks the public route tree, collects
 * every service method those routes call, and fails when one does not apply the floor
 * (`applyPublicReadFloor` or `_canView`). Base-class reads authorized through `_canView`
 * are covered by the view permission check consulting `isContentStateApproved`
 * (reachability only; the behaviour is covered by the permissions tests).
 */
const publicReadFloorCoverage: ApiStaticRule = {
    id: 'public-read-floor-coverage',
    origin: 'apps/api/test/routes/public-read-floor-coverage.guard.test.ts',
    check: ({ tree }) => {
        const services = 'packages/service-core/src/services';
        const violations: string[] = [];
        for (const [entity, check] of [
            ['post', 'checkCanViewPost'],
            ['event', 'checkCanViewEvent']
        ] as const) {
            const instance = `${entity}Service`;
            const serviceFile = `${services}/${entity}/${entity}.service.ts`;
            const permissionsFile = `${services}/${entity}/${entity}.permissions.ts`;
            const routeFiles = tree
                .walk({ dir: `${ROUTES}/${entity}/public`, shallow: true })
                .filter((file) => file.endsWith('.ts') && !file.endsWith('/index.ts'));
            const called = [
                ...new Set(
                    routeFiles.flatMap((file) =>
                        [
                            ...tree
                                .read(file)
                                .matchAll(
                                    new RegExp(`${instance}\\.([a-zA-Z_][a-zA-Z0-9_]*)\\s*\\(`, 'g')
                                )
                        ].map((m) => m[1] ?? '')
                    )
                )
            ].sort();
            if (routeFiles.length === 0 || called.length === 0)
                violations.push(`${entity}: no public route calling ${instance} found`);
            const service = tree.read(serviceFile);
            const permissions = tree.read(permissionsFile);
            const viewCheck = extractMethodBody({
                source: permissions,
                name: check,
                topLevel: true
            });
            if (viewCheck === null || !viewCheck.includes('isContentStateApproved')) {
                violations.push(
                    `${permissionsFile}: ${check} must exist and consult isContentStateApproved`
                );
            }
            for (const method of called) {
                const delegates = BASE_METHOD_DELEGATES[method];
                if (delegates?.includes(PERMISSION_HELPER)) {
                    if (!permissions.includes('isContentStateApproved'))
                        violations.push(`${permissionsFile}: must consult isContentStateApproved`);
                    continue;
                }
                for (const symbol of delegates ?? [method]) {
                    const body = extractMethodBody({ source: service, name: symbol });
                    if (body === null) {
                        violations.push(
                            `${serviceFile}: ${symbol} is called from a public ${entity} route but is not declared here`
                        );
                    } else if (
                        !['applyPublicReadFloor', '_canView'].some((marker) =>
                            body.includes(marker)
                        )
                    ) {
                        violations.push(
                            `${serviceFile}: ${symbol} is reachable from a public route but applies no public read floor`
                        );
                    }
                }
            }
        }
        return violations;
    }
};

const OWNERSHIP_COMPARISON =
    /(?<!\bbody|\binput|\bparams|\bquery|\bdata)\.(?:ownerId|userId|authorId|createdById)\s*(?:!==|===)\s*actor\??\.id/g;
const OWNERSHIP_REFUSAL =
    /(?<!\bbody|\binput|\bparams|\bquery|\bdata)\.(?:ownerId|userId|authorId|createdById)\s*!==\s*actor\??\.id/;
const FORBIDDEN_ANSWER = /HTTPException\(\s*403|,\s*(?:ctx|c)\s*,\s*403\s*\)|code:\s*'FORBIDDEN'/;
const BRANCH_WINDOW = 700;
const NOT_FOUND_LITERAL = /['"`][A-Za-z][A-Za-z0-9 ]{0,40}not found/;
const DELEGATES_EXISTENCE = /\.getById\(\s*actor/;

/**
 * Static guard: a route cannot answer an ownership failure in a way that confirms the id
 * exists (HOS-600).
 *
 * It covers ONE of the two idioms: `row.ownerId !== actor.id` written inline in a route.
 * The other lives in `packages/service-core` permission helpers, pinned by their own
 * tests. Two assertions, different in kind:
 *
 *   1. STATUS: a branch that compares an entity's owner field to `actor.id` may not
 *      construct a 403 within {@link BRANCH_WINDOW} characters.
 *   2. MESSAGE: a route that ALSO delegates existence to `service.getById` may not
 *      hand-write its own not-found string (the literal differed from the service's
 *      composed message, which leaked existence with a 404 on both branches).
 *
 * Request-supplied values (`body.userId`, `input.userId`, ...) are excluded: comparing
 * those guards who a request may act FOR, not whether a row exists.
 */
const existenceDisclosure: ApiStaticRule = {
    id: 'existence-disclosure',
    origin: 'apps/api/test/utils/existence-disclosure.guard.test.ts',
    check: ({ tree }) => {
        const files = tree
            .walk({ dir: ROUTES })
            .filter((file) => file.endsWith('.ts') && !file.endsWith('.d.ts'));
        const codes = files.map((file) => ({
            file,
            code: tree.read(file).replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, '')
        }));
        const violations: string[] =
            files.length > 200 ? [] : [`only ${files.length} route files scanned`];
        const withOwnership = codes.filter(
            ({ code }) => [...code.matchAll(OWNERSHIP_COMPARISON)].length > 0
        );
        if (withOwnership.length < 8)
            violations.push(
                `only ${withOwnership.length} routes compare a row owner to the actor, expected >= 8`
            );
        for (const { file, code } of codes) {
            if (
                [...code.matchAll(OWNERSHIP_COMPARISON)].some((m) =>
                    FORBIDDEN_ANSWER.test(code.slice(m.index, m.index + BRANCH_WINDOW))
                )
            ) {
                violations.push(
                    `${file}: answers 403 in a branch that compared a row owner to the actor`
                );
            }
            if (
                OWNERSHIP_REFUSAL.test(code) &&
                DELEGATES_EXISTENCE.test(code) &&
                NOT_FOUND_LITERAL.test(code)
            ) {
                violations.push(
                    `${file}: delegates existence to getById but writes its own not-found message`
                );
            }
        }
        return violations;
    }
};

/**
 * Keeps the removed `cacheTTL` route option from coming back (HOS-1901).
 *
 * `RouteOptions.cacheTTL` was declared and passed by ~170 routes, but nothing ever read
 * it: the in-process TTL is global and edge caching is decided by Cloudflare's cache
 * rule. A per-route TTL that does nothing reads as a working knob. TypeScript's
 * excess-property check rejects it in object literals; this also covers options passed
 * via a variable and mentions in comments that would re-advertise the knob.
 */
const noCacheTtlRouteOption: ApiStaticRule = {
    id: 'no-cache-ttl-route-option',
    origin: 'apps/api/test/static-guards/no-cache-ttl-route-option.guard.test.ts',
    check: ({ tree }) => {
        const files = tree.walk({ dir: API_SRC }).filter((file) => /\.tsx?$/.test(file));
        return [
            ...scanFloor({ label: API_SRC, files }),
            ...files
                .filter((file) => tree.read(file).includes('cacheTTL'))
                .map((file) => `${file}: mentions the removed cacheTTL route option`)
        ];
    }
};

/** True for a line that is only a comment. */
const isCommentLine = (line: string): boolean => /^\s*(?:\/\/|\/\*|\*)/.test(line);

/**
 * UTMs are built only through `withUtm()` from `@repo/analytics` (HOS-2359, OD-4, AC-20).
 *
 * The closed UTM vocabulary is enforced by `withUtm()`. A hand-written UTM literal would
 * bypass it, so no source file under apps/api/src may contain one. Comment lines are
 * ignored (prose explaining a past bug with an example URL), and so are test files under
 * `src` and `__tests__` directories (they may use a UTM URL as input).
 */
const utmOnlyThroughHelper: ApiStaticRule = {
    id: 'utm-only-through-helper',
    origin: 'apps/api/test/static-guards/utm-only-through-helper.guard.test.ts',
    check: ({ tree }) => {
        const files = tree
            .walk({ dir: API_SRC, skipDir: (name) => name === '__tests__' })
            .filter((file) => /\.tsx?$/.test(file) && !/\.(test|spec)\.tsx?$/.test(file));
        const needle = ['utm', '_'].join('');
        return [
            ...(files.length > 10 ? [] : [`only ${files.length} files under ${API_SRC}`]),
            ...files.flatMap((file) =>
                tree
                    .read(file)
                    .split('\n')
                    .flatMap((line, index) =>
                        line.includes(needle) && !isCommentLine(line)
                            ? [`${file}:${index + 1}: hand-written UTM literal; use withUtm()`]
                            : []
                    )
            )
        ];
    }
};

/**
 * Defence in depth behind the HOS-1923 cache bypass (HOS-1924).
 *
 * The public handlers of `event`, `post`, `destination` and `attraction` sit under
 * prefixes the response cache stores with no actor in the key, and their services branch
 * on the actor. They must therefore resolve against `createGuestActor()`; forwarding the
 * request actor (`getActorFromContext`) would make a stored body depend on whoever filled
 * it. Other cached prefixes are not listed because their view checks do not depend on the
 * actor; extend the family list if one of them gains an actor-dependent rule.
 */
const cachedPublicRoutesGuestActor: ApiStaticRule = {
    id: 'cached-public-routes-guest-actor',
    origin: 'apps/api/test/static-guards/cached-public-routes-guest-actor.guard.test.ts',
    check: ({ tree }) => {
        const byFamily = ['event', 'post', 'destination', 'attraction'].map((family) => {
            const dir = `${ROUTES}/${family}/public`;
            return { dir, files: tree.walk({ dir }).filter((file) => file.endsWith('.ts')) };
        });
        const files = byFamily.flatMap(({ files: found }) => found);
        return [
            // Per family: losing a whole family must fail even while the total holds.
            ...byFamily.flatMap(({ dir, files: found }) => scanFloor({ label: dir, files: found })),
            ...(files.length >= 30
                ? []
                : [`only ${files.length} cached public handlers found, expected >= 30`]),
            ...files
                .filter((file) => tree.read(file).includes('getActorFromContext'))
                .map((file) => `${file}: a cached public handler reads the request actor`)
        ];
    }
};

/**
 * Static guard for HOS-786: a route under `src/routes/<entity>/protected/` is reached with
 * a session. If its handler builds its actor with `createGuestActor()` the session is
 * discarded and every permission/visibility check downstream runs as an anonymous reader,
 * which degrades silently (a DRAFT row answers NOT_FOUND). That is how
 * `accommodation/protected/getFaqs.ts` shipped. The detector is anchored on the imported
 * binding `createGuestActor`, the unavoidable token. Use `getActorFromContext(c)` instead.
 */
const protectedRoutesResolveSessionActor: ApiStaticRule = {
    id: 'protected-routes-resolve-session-actor',
    origin: 'apps/api/test/static-guards/protected-routes-resolve-session-actor.test.ts',
    check: ({ tree }) => {
        const files = tree
            .walk({ dir: ROUTES })
            .filter((file) => file.endsWith('.ts') && !file.endsWith('.test.ts'))
            .filter((file) =>
                relativeTo({ base: ROUTES, path: file }).split('/').includes('protected')
            );
        return [
            ...(files.length > 50 ? [] : [`only ${files.length} protected route modules found`]),
            ...files.flatMap((file) =>
                tree
                    .read(file)
                    .split('\n')
                    .flatMap((line, index) =>
                        line.includes('createGuestActor')
                            ? [
                                  `${file}:${index + 1}: discards the session actor; use getActorFromContext(c)`
                              ]
                            : []
                    )
            )
        ];
    }
};

/** The public rules, in report order. */
export const PUBLIC_RULES: readonly ApiStaticRule[] = [
    publicReviewOverallRating,
    publicReviewReaders,
    publicListNoContactInfo,
    venuePublicReadsGateMenuFile,
    publicReadFloorCoverage,
    existenceDisclosure,
    noCacheTtlRouteOption,
    utmOnlyThroughHelper,
    cachedPublicRoutesGuestActor,
    protectedRoutesResolveSessionActor
];
