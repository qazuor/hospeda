/**
 * @file rules-billing.ts
 * @description api static guards over billing, payments and listing-publication wiring
 * (HOS-2808 T-7.2). Each rule keeps the header of the vitest file it replaces.
 */

import {
    API_SRC,
    type ApiStaticRule,
    checkFile,
    compareSets,
    relativeTo,
    stripCommentsKeepUrls
} from './core.js';
import { agreementStaffGateDeclared } from './rules-agreement-staff-gate.js';

/** TEST:B8b:24 S38: both production receivers pass the request collector to the notice ports. */
const mercadopagoPortsCallers: ApiStaticRule = {
    id: 'mercadopago-ports-callers',
    origin: 'apps/api/test/routes/webhooks/mercadopago-ports-callers.test.ts',
    check: ({ tree }) =>
        [
            `${API_SRC}/routes/webhooks/mercadopago.ts`,
            `${API_SRC}/routes/billing-refund/admin/settle-external-charge.ts`
        ].flatMap((file) =>
            checkFile({
                tree,
                file,
                present: [
                    /buildMercadoPagoNoticePorts\(\{ scheduledChangeApplier: collector\.applier \}\)/,
                    'await collector.finish()',
                    'collector.discard()'
                ]
            })
        )
};

/**
 * HOS-1554 TEST:B6:9: no local charge clock. No cron or service calls `charge`, and the
 * card order charge is gone (HOS-2179 T-7).
 */
const oneTimeChargeNoClock: ApiStaticRule = {
    id: 'one-time-charge-no-clock',
    origin: 'apps/api/test/cron/one-time-charge-no-clock.guard.test.ts',
    check: ({ tree }) => {
        const files = [`${API_SRC}/cron`, 'packages/service-core/src']
            .flatMap((dir) => tree.walk({ dir }))
            .filter((file) => /\.[cm]?[jt]sx?$/.test(file));
        const violations: string[] =
            files.length > 50 ? [] : [`only ${files.length} cron and service files scanned`];
        for (const file of files) {
            const source = tree.read(file);
            for (const pattern of [
                /\.charge\(/,
                /\.chargeOnce\(/,
                /sendOneTimeOrder|send-one-time-order/
            ]) {
                if (pattern.test(source)) violations.push(`${file}: matches ${String(pattern)}`);
            }
        }
        return violations;
    }
};

/** Production composition points allowed to build a payment provider, with the reason. */
const PROVIDER_ALLOWLIST: Readonly<Record<string, string>> = {
    'apps/api/src/app.ts': 'interactive (trafficClassMiddleware)',
    'apps/api/src/utils/payment-provider.ts': 'definition site',
    // Reached only from the provider-watch-battery cron job (runCronHandlerInBackground). It has
    // no governor on purpose: every request is one guarded watch send, never retried (HOS-1512).
    'packages/payments/src/battery/catalog/watch-adapter-bridge.ts':
        'background (provider-watch-battery cron job, no governor)'
};

/** Counts the calls that build a payment provider, following renamed imports. */
export function providerCalls(source: string): number {
    const aliases = new Set(['defaultPaymentProvider', 'MercadoPagoPaymentProvider']);
    for (const match of source.matchAll(/import\s*\{([^}]+)\}\s*from\s*['"][^'"]+['"]/g)) {
        for (const named of (match[1] ?? '').split(',')) {
            const parts = named.trim().split(/\s+as\s+/);
            const imported = parts[0] ?? '';
            if (
                imported === 'defaultPaymentProvider' ||
                imported === 'MercadoPagoPaymentProvider'
            ) {
                aliases.add(parts[1] ?? imported);
            }
        }
    }
    let count = 0;
    for (const alias of aliases) {
        const escaped = alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        for (const match of source.matchAll(new RegExp(`\\b${escaped}\\s*\\(`, 'g'))) {
            const prefix = source.slice(Math.max(0, match.index - 4), match.index);
            if (alias === 'MercadoPagoPaymentProvider' && /new\s+$/.test(prefix)) count += 1;
            else if (alias !== 'MercadoPagoPaymentProvider') count += 1;
        }
    }
    return count;
}

/**
 * Payment provider traffic class guard: every production composition point of the
 * payment provider is allowlisted with its traffic class, and `create-app.ts` installs
 * `trafficClassMiddleware()` (kills unclassified provider construction).
 */
const paymentProviderTrafficClass: ApiStaticRule = {
    id: 'payment-provider-traffic-class',
    origin: 'apps/api/test/guards/payment-provider-traffic-class.guard.test.ts',
    check: ({ tree }) => [
        ...['apps', 'packages']
            .flatMap((dir) =>
                tree.walk({ dir, skipDir: (name) => ['dist', 'test', '__tests__'].includes(name) })
            )
            .filter((file) => /\.(?:ts|tsx|js|mjs)$/.test(file))
            .filter((file) => providerCalls(tree.read(file)) > 0 && !PROVIDER_ALLOWLIST[file])
            .map((file) => `${file}: unlisted provider composition`),
        ...checkFile({
            tree,
            file: `${API_SRC}/utils/create-app.ts`,
            present: [/trafficClassMiddleware\(\)/]
        })
    ]
};

const BUILDER = 'utils/billing-chargeback-detection.ts';
const CHARGEBACK_WIRING = 'chargebacks: buildChargebackDetection(';
const PRIMITIVES = [
    'recordChargeFact(',
    'runCreditedPaymentsCheck(',
    'confirmRefund(',
    'processProviderNotice('
] as const;
const CHARGEBACK_ROOTS: readonly { readonly file: string; readonly calls: number }[] = [
    { file: 'routes/webhooks/mercadopago-ports.ts', calls: 1 },
    { file: 'cron/jobs/billing-reconciliation-sweep.job.ts', calls: 2 },
    { file: 'routes/billing-refund/admin/confirm.ts', calls: 1 }
];
const DECLARED_PRIMITIVE_CALLS: readonly { readonly file: string; readonly primitive: string }[] = [
    { file: 'routes/billing-refund/admin/confirm.ts', primitive: 'confirmRefund(' }
];

/** Removes line and block comments while preserving quoted strings and template contents. */
export function stripCommentsPreservingStrings(source: string): string {
    let result = '';
    let state: 'code' | 'single' | 'double' | 'template' | 'line' | 'block' = 'code';
    for (let i = 0; i < source.length; i++) {
        const char = source.charAt(i);
        const next = source.charAt(i + 1);
        if (state === 'line') {
            if (char === '\n') {
                result += char;
                state = 'code';
            }
            continue;
        }
        if (state === 'block') {
            if (char === '*' && next === '/') {
                state = 'code';
                i++;
            }
            continue;
        }
        if (state !== 'code') {
            result += char;
            if (char === '\\') {
                result += next;
                i++;
                continue;
            }
            if (
                (state === 'single' && char === "'") ||
                (state === 'double' && char === '"') ||
                (state === 'template' && char === '`')
            )
                state = 'code';
            continue;
        }
        if (char === '/' && next === '/') {
            state = 'line';
            i++;
            continue;
        }
        if (char === '/' && next === '*') {
            state = 'block';
            i++;
            continue;
        }
        if (char === "'") state = 'single';
        else if (char === '"') state = 'double';
        else if (char === '`') state = 'template';
        result += char;
    }
    return result;
}

const occurrences = (source: string, needle: string): number => source.split(needle).length - 1;

/**
 * TEST:B7:7 AC:B7:10 production wiring of the complete chargeback detection.
 *
 * The detection that runs S6 on a `charged_back` read is assembled ONCE, in
 * `src/utils/billing-chargeback-detection.ts`. Every production root hands it to
 * its `chargebacks` port, and only the builder may call `createChargebackDetection`.
 * AC:B8a:7: the builder also carries the S12 `serviceEnd` port.
 *
 * What this guard does NOT see, one per line:
 * - a root that assembles the ports in a helper with another name;
 * - a `...ports` spread that brings `chargebacks` from somewhere else;
 * - a dynamic call (a variable holding the primitive, `Reflect.apply`, etc.).
 * - whether S12's service-end implementation changes behavior after composition.
 */
const chargebackDetectionWiring: ApiStaticRule = {
    id: 'chargeback-detection-wiring',
    origin: 'apps/api/test/routes/chargeback-detection-wiring.guard.test.ts',
    check: ({ tree }) => {
        const files = tree
            .walk({ dir: API_SRC })
            .filter((file) => /\.tsx?$/.test(file))
            .map((file) => ({
                path: relativeTo({ base: API_SRC, path: file }),
                source: stripCommentsPreservingStrings(tree.read(file))
            }));
        const byPath = new Map(files.map((file) => [file.path, file.source]));
        const violations: string[] = [];
        const builder = byPath.get(BUILDER) ?? '';
        for (const needle of ['serviceEnd: {', 'applyS12ByChargeback(request, {']) {
            if (!builder.includes(needle)) violations.push(`${BUILDER}: must contain ${needle}`);
        }
        for (const root of CHARGEBACK_ROOTS) {
            const source = byPath.get(root.file);
            const count = source === undefined ? -1 : occurrences(source, CHARGEBACK_WIRING);
            if (count !== root.calls) {
                violations.push(
                    `${root.file}: expected ${root.calls} chargebacks wiring, found ${count}`
                );
            }
        }
        const total = files.reduce(
            (sum, file) => sum + occurrences(file.source, CHARGEBACK_WIRING),
            0
        );
        if (total !== 4) violations.push(`expected 4 chargebacks wirings in total, found ${total}`);
        violations.push(
            ...compareSets({
                label: 'files calling createChargebackDetection(',
                expected: [BUILDER],
                actual: files
                    .filter((file) => file.source.includes('createChargebackDetection('))
                    .map((file) => file.path)
            })
        );
        for (const file of files) {
            for (const primitive of PRIMITIVES) {
                if (!file.source.includes(primitive)) continue;
                const declared = DECLARED_PRIMITIVE_CALLS.some(
                    (call) => call.file === file.path && call.primitive === primitive
                );
                const wired = declared
                    ? file.source.includes(CHARGEBACK_WIRING)
                    : file.source.includes('buildMercadoPagoNoticePorts(');
                if (!wired)
                    violations.push(
                        `${file.path}: calls ${primitive} without the built chargebacks port`
                    );
            }
        }
        return violations;
    }
};

/**
 * HOS-1579 AC:B8b:8 / AC:B8b:24: plan change route wiring. The plan change route exists
 * (it is HOS-1579's, owner Q3), and while API source references `requestPlanChange`
 * every succession wire must be in place: B1 the webhook no longer names
 * `unimplementedSuccessionCloser` and the API references `createSuccessionCloser`; B2 the
 * API references `cancelSuccessionPredecessor`; B3 a cron references
 * `reevaluateSuccessionPredecessors`.
 */
const planChangeSuccessionWiring: ApiStaticRule = {
    id: 'plan-change-succession-wiring',
    origin: 'apps/api/test/routes/plan-change-route-requires-succession-wiring.guard.test.ts',
    check: ({ tree }) => {
        const rows = tree
            .walk({ dir: API_SRC })
            .filter((file) => /\.tsx?$/.test(file))
            .map((file) => ({
                file: relativeTo({ base: API_SRC, path: file }),
                text: stripCommentsKeepUrls(tree.read(file))
            }));
        const mentions = (text: string, name: string): boolean =>
            new RegExp(`\\b${name}\\b`).test(text);
        const anyMentions = (name: string): boolean =>
            rows.some(({ text }) => mentions(text, name));
        const requestsPlanChange =
            anyMentions('requestPlanChange') || anyMentions('request-plan-change');
        if (!requestsPlanChange) {
            return [
                'no API source references requestPlanChange: the HOS-1579 plan change route is gone'
            ];
        }
        const webhookPorts = tree.read(`${API_SRC}/routes/webhooks/mercadopago-ports.ts`);
        const missing = [
            ...(webhookPorts.includes('unimplementedSuccessionCloser') ||
            !anyMentions('createSuccessionCloser')
                ? [
                      'B1: webhook still mentions unimplementedSuccessionCloser or API has no createSuccessionCloser reference'
                  ]
                : []),
            ...(anyMentions('cancelSuccessionPredecessor')
                ? []
                : ['B2: API has no cancelSuccessionPredecessor reference']),
            ...(rows.some(
                ({ file, text }) =>
                    file.startsWith('cron/') && mentions(text, 'reevaluateSuccessionPredecessors')
            )
                ? []
                : ['B3: cron has no reevaluateSuccessionPredecessors reference'])
        ];
        return missing.map((item) => `HOS-1579 AC:B8b:8 / AC:B8b:24: ${item}`);
    }
};

const PROVIDER_WATCH_ROUTES = [
    'adminGetProviderWatchAccountRoute',
    'adminProviderWatchAuthorizationPreviewRoute',
    'adminAuthorizeProviderWatchRoute',
    'adminListProviderWatchShapesRoute',
    'adminAcceptProviderWatchShapeRoute'
] as const;

/** One route's declaration block, from its `export const` to the next one or the router. */
export function sliceProviderWatchRoute(args: {
    readonly source: string;
    readonly name: string;
}): string | null {
    const { source, name } = args;
    const start = source.indexOf(`export const ${name} = createAdminRoute(`);
    if (start === -1) return null;
    const next = source.indexOf('\nexport const ', start + 10);
    const routerStart = source.indexOf('\nconst router', start);
    return source.slice(start, next === -1 ? routerStart : Math.min(next, routerStart));
}

/**
 * HOS-1512 D2: every provider watch admin route is gated by the dedicated SUPER_ADMIN-only
 * permission. A static guard over the source: one slice per route, because asserting over the whole
 * file would pass while one route lost its gate. The route handlers are not reachable through the
 * mocked test harness (see apps/api/CLAUDE.md), so the gate is checked where it is declared.
 * The authorize route also refuses a wrong amount before it reads the provider account:
 * check, then read, then write, and a sum of 0 is never refused outright (F5, 2026-11-18).
 */
const providerWatchAdminGate: ApiStaticRule = {
    id: 'provider-watch-admin-gate',
    origin: 'apps/api/test/routes/provider-watch-admin-gate.guard.test.ts',
    check: ({ tree }) => {
        const file = `${API_SRC}/routes/provider-watch/admin/index.ts`;
        const source = tree.read(file);
        const violations: string[] = [];
        const slices = new Map<string, string>();
        for (const name of PROVIDER_WATCH_ROUTES) {
            const block = sliceProviderWatchRoute({ source, name });
            if (block === null) {
                violations.push(`${file}: ${name} is not declared`);
                continue;
            }
            slices.set(name, block);
            if (
                !block.includes(
                    'requiredPermissions: [PermissionEnum.BILLING_PROVIDER_WATCH_MANAGE]'
                )
            ) {
                violations.push(
                    `${file}: ${name} must require exactly BILLING_PROVIDER_WATCH_MANAGE`
                );
            }
            for (const forbidden of ['MAINTENANCE_MODE_WRITE', 'BILLING_SETTINGS']) {
                if (block.includes(forbidden))
                    violations.push(`${file}: ${name} names ${forbidden}`);
            }
            if (!source.includes(`router.route('/', ${name});`))
                violations.push(`${file}: ${name} is not mounted`);
        }
        if (
            (slices.get('adminGetProviderWatchAccountRoute') ?? '').includes(
                "path: '/authorization'"
            )
        ) {
            violations.push(`${file}: the route slicer does not cut between routes`);
        }
        if ((slices.get('adminAcceptProviderWatchShapeRoute') ?? '').includes("path: '/account'")) {
            violations.push(`${file}: the route slicer does not cut between routes`);
        }
        const declared = [
            ...source.matchAll(/export const (admin\w+Route) = createAdminRoute\(/g)
        ].map((match) => match[1] ?? '');
        if (declared.join(',') !== PROVIDER_WATCH_ROUTES.join(',')) {
            violations.push(
                `${file}: declared routes [${declared.join(', ')}] differ from the five expected`
            );
        }
        const authorize = slices.get('adminAuthorizeProviderWatchRoute') ?? '';
        const check = authorize.indexOf('checkAuthorizedAmount(');
        const read = authorize.indexOf('readConfirmedAccount(');
        const write = authorize.indexOf('setProviderWatchAuthorization(');
        if (!(check > -1 && check < read && read < write)) {
            violations.push(
                `${file}: the authorize route must check the amount, then read the account, then write`
            );
        }
        if (authorize.includes('NO_MONEY_MEASUREMENTS')) {
            violations.push(`${file}: the authorize route must not refuse a zero sum outright`);
        }
        return violations;
    }
};

/** TEST:1744:7: the production publication composition implements the PB3 port. */
const listingPublicationPortsCompleteness: ApiStaticRule = {
    id: 'listing-publication-ports-completeness',
    origin: 'apps/api/test/utils/listing-publication/ports-completeness.test.ts',
    check: ({ tree }) =>
        checkFile({
            tree,
            file: `${API_SRC}/utils/listing-publication/ports.ts`,
            present: ['async readIncompleteListingIds(input)', 'readIncompleteListingIds(input)']
        })
};

/**
 * Accommodation import access reader wiring: uses the canonical trial reader and the
 * subscription model history reader, and requires a live, non-deleted published
 * accommodation to disqualify a new user.
 */
const accommodationImportAccessPorts: ApiStaticRule = {
    id: 'accommodation-import-access-ports',
    origin: 'apps/api/test/utils/listing-access/accommodation-import-access-ports.guard.test.ts',
    check: ({ tree }) =>
        checkFile({
            tree,
            file: `${API_SRC}/utils/listing-access/accommodation-import-access-ports.ts`,
            present: [
                'buildTrialStartReader',
                'reader.findTrialOfUser',
                'subscriptionModel.existsAnyForUser',
                'AI_ENTITLEMENT_KEY_BY_FEATURE.accommodation_import',
                'PublicationStatusEnum.PUBLISHED',
                'isNull(accommodations.deletedAt)',
                'eq(accommodations.ownerId, input.userId)'
            ],
            absent: ['from(subscriptions)']
        })
};

/** The billing rules, in report order. */
export const BILLING_RULES: readonly ApiStaticRule[] = [
    mercadopagoPortsCallers,
    oneTimeChargeNoClock,
    paymentProviderTrafficClass,
    chargebackDetectionWiring,
    planChangeSuccessionWiring,
    providerWatchAdminGate,
    listingPublicationPortsCompleteness,
    accommodationImportAccessPorts,
    agreementStaffGateDeclared
];
