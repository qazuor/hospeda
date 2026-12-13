/**
 * @file rules-partners.ts
 * @description api static guards over partners, host trade benefit usages and WhatsApp
 * linking (HOS-2808 T-7.2). Each rule keeps the header of the vitest file it replaces.
 */

import {
    API_SRC,
    type ApiStaticRule,
    checkFile,
    checkText,
    compareSets,
    ROUTES,
    type SourceTree,
    stripCommentLines
} from './core.js';

/** ACC:25: Partner empty presence is gated by its dedicated capability throughout the route and service. */
const partnerEmptyPresenceGate: ApiStaticRule = {
    id: 'partner-empty-presence-gate',
    origin: 'apps/api/test/routes/partners/partner-empty-presence-gate.guard.test.ts',
    check: ({ tree }) => [
        ...checkFile({
            tree,
            file: `${ROUTES}/partners/admin/empty-presence.ts`,
            transform: stripCommentLines,
            present: [/requiredPermissions:\s*\[PermissionEnum\.PARTNER_EMPTY_PRESENCE\]/],
            absent: ['PARTNER_MANAGE']
        }),
        ...checkFile({
            tree,
            file: `${API_SRC}/services/partner-presence/partner-presence-emptying.service.ts`,
            transform: stripCommentLines,
            absent: ['PARTNER_MANAGE']
        })
    ]
};

/**
 * AC:V7:17 ACC:6: both action 6 routes (preview and act) share the own permission
 * `partner.configureBilling` at the factory, and the file never reads the broad Partner
 * management permission.
 */
const partnerBillingSetupGate: ApiStaticRule = {
    id: 'partner-billing-setup-gate',
    origin: 'apps/api/test/routes/partners/partner-billing-setup-gate.guard.test.ts',
    check: ({ tree }) => {
        const file = `${ROUTES}/partners/admin/billing-setup.ts`;
        const code = stripCommentLines(tree.read(file));
        const violations = checkText({ label: file, text: code, absent: ['PARTNER_MANAGE'] });
        for (const route of [
            'adminPreviewPartnerBillingSetupRoute',
            'adminConfigurePartnerBillingRoute'
        ]) {
            const start = code.indexOf(`export const ${route} =`);
            if (start < 0) {
                violations.push(`${file}: ${route} is not declared`);
                continue;
            }
            const next = code.indexOf('\nexport ', start + 1);
            violations.push(
                ...checkText({
                    label: `${file} (${route})`,
                    text: next < 0 ? code.slice(start) : code.slice(start, next),
                    present: [
                        /requiredPermissions:\s*\[PermissionEnum\.PARTNER_CONFIGURE_BILLING\]/
                    ]
                })
            );
        }
        return violations;
    }
};

/** Production `.ts`/`.tsx` files under `dir`, dot directories skipped as `glob` does. */
const tsUnder = (tree: SourceTree, dir: string, optional = false): readonly string[] =>
    tree
        .walk({ dir, optional, skipDir: (name) => name.startsWith('.') })
        .filter((file) => /\.tsx?$/.test(file));

/**
 * AC:V7:14: Partner presence moderation is gated by ACC:12 (sources: action 13), V7 §1.6.
 * The presence-first route requires `LISTING_MODERATE`; no presence moderation writer or
 * route names `PARTNER_MANAGE`; and `setPresenceModerated` is called only by this action's
 * service and defined only there and in the model. Comments are stripped, so
 * documentation cannot satisfy a gate.
 */
const partnerPresenceModerationGate: ApiStaticRule = {
    id: 'partner-presence-moderation-gate',
    origin: 'apps/api/test/routes/partners/partner-presence-moderation-gate.guard.test.ts',
    check: ({ tree }) => {
        const service =
            'apps/api/src/services/partner-presence/partner-presence-moderation.service.ts';
        const code = (file: string): string => stripCommentLines(tree.read(file));
        const violations = checkText({
            label: `${ROUTES}/partners/admin/presence-moderation.ts`,
            text: code(`${ROUTES}/partners/admin/presence-moderation.ts`),
            present: [/requiredPermissions:\s*\[PermissionEnum\.LISTING_MODERATE\]/]
        });
        const candidates = [`${ROUTES}/partners`, `${API_SRC}/services/partner-presence`]
            .flatMap((dir) => tsUnder(tree, dir))
            .filter(
                (file) =>
                    code(file).includes('setPresenceModerated') ||
                    code(file).includes('presence-moderation')
            );
        if (candidates.length === 0)
            violations.push('no presence moderation writer or route found');
        for (const file of candidates) {
            if (code(file).includes('PARTNER_MANAGE'))
                violations.push(`${file}: a presence moderation file names PARTNER_MANAGE`);
        }
        const production = [
            API_SRC,
            ...tree.subdirs('packages').map((pkg) => `packages/${pkg}/src`)
        ].flatMap((dir) => tsUnder(tree, dir, dir !== API_SRC));
        violations.push(
            ...compareSets({
                label: 'callers of .setPresenceModerated(',
                expected: [service],
                actual: production.filter((file) => /\.setPresenceModerated\s*\(/.test(code(file)))
            }),
            ...compareSets({
                label: 'files naming setPresenceModerated(',
                expected: [service, 'packages/db/src/models/partner/partner.model.ts'],
                actual: production.filter((file) => /\bsetPresenceModerated\s*\(/.test(code(file)))
            })
        );
        return violations;
    }
};

const REVOKERS = [
    'apps/api/src/routes/user/admin/roles.ts',
    'packages/service-core/src/services/user-role/super-admin-role.service.ts',
    'packages/service-core/src/services/user-role/user-role.service.ts'
];
const DELETERS = ['packages/service-core/src/services/user-role/user-role.service.ts'];

/**
 * Static guard for AC:V7:12 and V/17 §4.1 (D-9): loss of coverage never revokes
 * PARTNER_OWNER. G4 covers subscription and trial machines; these censuses protect other
 * role writers. Any new file that removes roles must enter the census in the same PR with
 * its reason. The super-admin role service may revoke only SUPER_ADMIN.
 */
const partnerRoleNeverRevoked: ApiStaticRule = {
    id: 'partner-role-never-revoked',
    origin: 'apps/api/test/routes/partners/partner-role-never-revoked.guard.test.ts',
    check: ({ tree }) => {
        const roots = [
            API_SRC,
            ...tree
                .subdirs('packages')
                .filter((pkg) => pkg !== 'seed')
                .map((pkg) => `packages/${pkg}/src`)
        ];
        const files = roots
            .flatMap((dir) =>
                tree.walk({
                    dir,
                    optional: dir !== API_SRC,
                    skipDir: (name) => name === 'migrations'
                })
            )
            .filter(
                (file) =>
                    /\.(?:ts|tsx|js|jsx)$/.test(file) &&
                    !/\.test\./.test(file.split('/').pop() ?? '')
            );
        const code = (file: string): string => stripCommentLines(tree.read(file));
        const violations = [
            ...compareSets({
                label: 'revokeRole call and definition census',
                expected: REVOKERS,
                actual: files.filter(
                    (file) =>
                        /\brevokeRole\s*\(/.test(code(file)) ||
                        /\bexport\s+const\s+revokeRole\s*=/.test(code(file))
                )
            }),
            ...compareSets({
                label: 'direct user_role deletion census',
                expected: DELETERS,
                actual: files.filter(
                    (file) =>
                        /\bDELETE\s+FROM\s+["']?user_role\b/i.test(code(file)) ||
                        /\.delete\s*\(\s*userRole\b/.test(code(file))
                )
            })
        ];
        const superAdmin = code(
            'packages/service-core/src/services/user-role/super-admin-role.service.ts'
        );
        const calls = [...superAdmin.matchAll(/\brevokeRole\s*\(\s*\{([\s\S]*?)\}\s*\)/g)];
        const roles = calls.map((call) => call[1]?.match(/\brole\s*:\s*RoleEnum\.([A-Z_]+)/)?.[1]);
        if (calls.length === 0 || roles.some((role) => role !== 'SUPER_ADMIN')) {
            violations.push(
                'super-admin-role.service.ts: revokeRole must be called, and only for SUPER_ADMIN'
            );
        }
        if (
            !/\bexport\s+const\s+revokeRole\s*=/.test(
                code('packages/service-core/src/services/user-role/user-role.service.ts')
            )
        ) {
            violations.push('user-role.service.ts: must define revokeRole');
        }
        return violations;
    }
};

/**
 * HOS-1063: static guards over the partner-statistics surface.
 *
 * 1. AC-7: `mine-stats.ts` declares no `requiredPermissions` and no `requireEntitlement`
 *    (a `PARTNER_*` permission would lock an approved partner out of their own numbers,
 *    and an entitlement resolves against the ACCOMMODATION subscription). It is a
 *    protected route reading the actor from the context, with no addressable id in its
 *    path.
 * 2. §7.2 / OQ-7: no file in the partner-statistics surface decides card visibility
 *    (that is `resolvePartnerLogoLink` in `apps/web`).
 * 3. AC-11 / G-5: nothing here touches the dead `partners.analytics` column.
 * 4. A-3: the public capture endpoint keeps the view beacon contract: skips auth, is
 *    rate-limited, imports `isBotUserAgent` from `@repo/utils` and computes the visitor
 *    hash server-side.
 *
 * Comments are stripped first: the route's header explains at length why it declares no
 * `requiredPermissions`, and a naive match would fire on that sentence.
 */
const partnerStatsGates: ApiStaticRule = {
    id: 'partner-stats-gates',
    origin: 'apps/api/test/routes/partners/partner-stats-gates.guard.test.ts',
    check: ({ tree }) => {
        const mine = `${ROUTES}/partners/protected/mine-stats.ts`;
        const capture = `${ROUTES}/partner-logo-clicks/capture.ts`;
        const shared = [
            /membership\s*===/,
            /['"]gold['"]/,
            /['"]silver['"]/,
            /PartnerAnalytics/,
            /incrementAnalytics/,
            /\banalytics\b/
        ];
        return [
            ...checkFile({
                tree,
                file: mine,
                transform: stripCommentLines,
                present: [/createProtectedRoute/, /getActorFromContext/, /path:\s*'\/mine\/stats'/],
                absent: [
                    /requiredPermissions/,
                    /requireEntitlement/,
                    /path:\s*'[^']*:\w/,
                    ...shared
                ]
            }),
            ...checkFile({
                tree,
                file: capture,
                transform: stripCommentLines,
                present: [
                    /skipAuth:\s*true/,
                    /customRateLimit/,
                    /import\s*\{\s*isBotUserAgent\s*\}\s*from\s*'@repo\/utils'/,
                    /computeVisitorHash/
                ],
                absent: [/BOT_UA_REGEX\s*=/, /parsed\.data\.visitorHash/, ...shared]
            })
        ];
    }
};

/** TEST:V7:9: partner link claims hash with the shared helper and compare fixed-length digests in constant time. */
const partnerLinkClaimConstantTime: ApiStaticRule = {
    id: 'partner-link-claim-constant-time',
    origin: 'apps/api/test/services/partner-application/partner-link-claim.static.test.ts',
    check: ({ tree }) =>
        checkFile({
            tree,
            file: `${API_SRC}/services/partner-application/partner-link-claim.service.ts`,
            present: ['timingSafeEqual', 'hashPartnerClaimSecret'],
            absent: [/computedHex\s*(?:===|!==)|storedHex\s*(?:===|!==)/]
        })
};

/** Regression guard (spec 6.4.6): WhatsApp linking never touches the user contact info. */
const whatsappLinkServiceNoContactInfo: ApiStaticRule = {
    id: 'whatsapp-link-service-no-contact-info',
    origin: 'apps/api/test/whatsapp/linking/link-service.static.test.ts',
    check: ({ tree }) =>
        checkFile({
            tree,
            file: `${API_SRC}/whatsapp/linking/link-service.ts`,
            transform: (source) => source.replace(/\/\*[\s\S]*?\*\//g, ''),
            absent: [/contactInfo|contact_info|mobilePhone|userModel|UserModel/]
        })
};

interface RouteDeclaration {
    readonly name: string;
    readonly factory: string;
    readonly config: string;
}

/** Every `export const X = factory({...})`, its config delimited by brace matching. */
export function parseRouteDeclarations(source: string): RouteDeclaration[] {
    const declarations: RouteDeclaration[] = [];
    for (const match of source.matchAll(/export const (\w+) = (\w+)\(\{/g)) {
        const open = source.indexOf('{', match.index);
        let depth = 0;
        let end = -1;
        for (let i = open; i < source.length; i++) {
            if (source[i] === '{') depth++;
            else if (source[i] === '}') {
                depth--;
                if (depth === 0) {
                    end = i;
                    break;
                }
            }
        }
        if (end === -1) throw new Error(`Unbalanced braces in the config of ${match[1]}`);
        declarations.push({
            name: match[1] ?? '',
            factory: match[2] ?? '',
            config: source.slice(open, end + 1)
        });
    }
    return declarations;
}

/** Whether the config DECLARES the key (own line after indentation), not a prose mention. */
export function declaresKey(args: { readonly config: string; readonly key: string }): boolean {
    return new RegExp(`^[ \\t]*${args.key}\\s*:`, 'm').test(args.config);
}

const TRANSITIONS = [
    'protectedConfirmUsageRoute',
    'protectedRejectUsageRoute',
    'protectedUndoRejectionRoute'
];

/**
 * Static guard on the shape of the HOS-376 usage endpoints (T-061).
 *
 * 1. The 401 comes from the factory, not from the handler: every usage endpoint is built
 *    by a `createProtected*` factory and none opts out with `skipAuth`.
 * 2. The three shared transitions carry NO `requiredPermissions`: a permission would turn
 *    every refusal for a non-holder from 404 into 403, and a 403 on
 *    `/usages/{id}/confirm` confirms that the id exists (§6.2, AC-6).
 * 3. T-062: every write path declares its rate limit (a deleted `middlewares` line leaves
 *    the endpoint unlimited with both suites green).
 *
 * Nothing here strips comments: every check runs against the object literal passed to
 * the factory, located by brace matching. The QR declaration is the positive control: it
 * DOES declare `HOST_TRADE_VIEW`.
 */
const hostTradeUsageEndpointShape: ApiStaticRule = {
    id: 'host-trade-usage-endpoint-shape',
    origin: 'apps/api/test/routes/host-trade/usage-endpoint-shape.guard.test.ts',
    check: ({ tree }) => {
        const dir = `${ROUTES}/host-trade/protected`;
        const load = (file: string): RouteDeclaration[] =>
            parseRouteDeclarations(tree.read(`${dir}/${file}`));
        const routes = ['usages.ts', 'mine-usages.ts', 'usage-transitions.ts'].flatMap((file) =>
            load(file).map((route) => ({ ...route, file }))
        );
        const violations: string[] =
            routes.length >= 9 ? [] : [`only ${routes.length} usage routes found, expected >= 9`];
        const qr = routes.find((route) => route.name === 'protectedDeclareUsageRoute');
        if (
            !qr ||
            !declaresKey({ config: qr.config, key: 'requiredPermissions' }) ||
            !qr.config.includes('HOST_TRADE_VIEW')
        ) {
            violations.push(
                'protectedDeclareUsageRoute must declare requiredPermissions with HOST_TRADE_VIEW (positive control)'
            );
        }
        for (const route of routes) {
            if (!route.factory.startsWith('createProtected'))
                violations.push(`${route.file}: ${route.name} is built by ${route.factory}`);
            if (declaresKey({ config: route.config, key: 'skipAuth' }))
                violations.push(`${route.file}: ${route.name} opts out of auth`);
        }
        for (const [file, name, limiter] of [
            ['usages.ts', 'protectedDeclareUsageRoute', 'hostDeclarationRateLimit'],
            [
                'mine-usages.ts',
                'protectedDeclareUsageAsProviderRoute',
                'providerDeclarationRateLimit'
            ],
            ['reviews.ts', 'protectedCreateReviewRoute', 'hostTradeReviewRateLimit']
        ] as const) {
            const route = load(file).find((candidate) => candidate.name === name);
            if (
                !route ||
                !declaresKey({ config: route.config, key: 'middlewares' }) ||
                !route.config.includes(limiter)
            ) {
                violations.push(`${file}: ${name} must wire ${limiter} in its middlewares`);
            }
        }
        const transitions = routes.filter((route) => TRANSITIONS.includes(route.name));
        violations.push(
            ...compareSets({
                label: 'shared usage transitions',
                expected: TRANSITIONS,
                actual: transitions.map((route) => route.name)
            })
        );
        for (const route of transitions) {
            if (declaresKey({ config: route.config, key: 'requiredPermissions' }))
                violations.push(
                    `${route.name}: declares requiredPermissions, so its refusals become 403`
                );
        }
        return violations;
    }
};

/** The partner rules, in report order. */
export const PARTNER_RULES: readonly ApiStaticRule[] = [
    partnerEmptyPresenceGate,
    partnerBillingSetupGate,
    partnerPresenceModerationGate,
    partnerRoleNeverRevoked,
    partnerStatsGates,
    partnerLinkClaimConstantTime,
    whatsappLinkServiceNoContactInfo,
    hostTradeUsageEndpointShape
];
