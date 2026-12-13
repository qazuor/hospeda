/**
 * @file rules-i18n.ts
 * @description The `packages/i18n` locale-content scanners of `check:package-scanners`
 * (HOS-2808 T-7.4). They read the locale JSON straight from disk: the vitest files had to
 * dodge `test/setup.ts`, which mocks `node:fs` package-wide. Each rule keeps the header of
 * the file it replaces. Like every i18n guard, they see structure and pinned words, never
 * translation quality.
 */

import { type ScannerRule, type SourceTree, scanFloor } from './core.js';

const LOCALES = 'packages/i18n/src/locales';
const T = 'packages/i18n/test';
const ALL = ['es', 'en', 'pt'] as const;

/** A parsed locale namespace. */
type Json = Record<string, unknown>;

/** Reads `<locale>/<namespace>.json`. */
export function readLocale(args: {
    readonly tree: SourceTree;
    readonly locale: string;
    readonly ns: string;
}): Json {
    return JSON.parse(args.tree.read(`${LOCALES}/${args.locale}/${args.ns}.json`)) as Json;
}

/** The value at a dotted path, or `undefined`. */
export function getPath(node: unknown, path: string): unknown {
    return path.split('.').reduce<unknown>((current, key) => {
        if (current === null || typeof current !== 'object') return undefined;
        return (current as Json)[key];
    }, node);
}

/** Every string leaf of a parsed JSON value. */
function stringLeaves(node: unknown): string[] {
    if (typeof node === 'string') return [node];
    if (Array.isArray(node)) return node.flatMap(stringLeaves);
    if (node !== null && typeof node === 'object')
        return Object.values(node as Json).flatMap(stringLeaves);
    return [];
}

/** Dot-notation leaf keys of a nested object (arrays are leaves). */
function leafKeys(obj: Json, prefix = ''): string[] {
    return Object.keys(obj).flatMap((key) => {
        const full = prefix ? `${prefix}.${key}` : key;
        const value = obj[key];
        return typeof value === 'object' && value !== null && !Array.isArray(value)
            ? leafKeys(value as Json, full)
            : [full];
    });
}

/** One message when `path` in `<locale>/<ns>` is not a non-empty string. */
function requireString(args: {
    readonly doc: Json;
    readonly label: string;
    readonly path: string;
}): string[] {
    const value = getPath(args.doc, args.path);
    return typeof value === 'string' && value.trim().length > 0
        ? []
        : [`${args.label}: ${args.path} must be a non-empty string`];
}

/** HOS-1787 leaf 6.10: a non-empty `listing.amenities` label in every venue locale. */
const venueListingAmenities: ScannerRule = {
    id: 'venue-listing-amenities-i18n',
    origin: `${T}/venue-listing-amenities-i18n.test.ts`,
    check: ({ tree }) =>
        ALL.flatMap((locale) =>
            requireString({
                doc: readLocale({ tree, locale, ns: 'venue' }),
                label: `${locale}/venue.json`,
                path: 'listing.amenities'
            })
        )
};

/** Technical jargon the owner-facing FAQ intro must never carry again. */
export const FAQ_JARGON = /JSON-?LD|estructurad|structured data|dados estruturados/i;

/**
 * HOS-1763: the listing FAQ manager's channel intro is a short summary, and none of the
 * locales may reintroduce the jargon (`JSON-LD`, structured data). Each locale's
 * `owner.editor.faqManager.channelIntro` must exist with a `summary`.
 */
const listingFaqIntroCopy: ScannerRule = {
    id: 'listing-faq-intro-copy',
    origin: `${T}/listing-faq-intro-copy.guard.test.ts`,
    check: ({ tree }) => {
        // The locale set comes from the directory, as the original's `locales/*/listing.json`
        // glob did, so a fourth locale is noticed instead of silently left unchecked.
        const locales = tree
            .subdirs(LOCALES)
            .filter((locale) => tree.exists(`${LOCALES}/${locale}/listing.json`));
        const expected = [...ALL].sort();
        const setMessage =
            JSON.stringify(locales) === JSON.stringify(expected)
                ? []
                : [
                      `locales with listing.json are [${locales.join(', ')}], expected [${expected.join(', ')}]`
                  ];
        return [
            ...setMessage,
            ...locales.flatMap((locale) => {
                const intro = getPath(
                    readLocale({ tree, locale, ns: 'listing' }),
                    'owner.editor.faqManager.channelIntro'
                );
                if (intro === null || typeof intro !== 'object')
                    return [`${locale}/listing.json: channelIntro is missing`];
                return [
                    ...(typeof (intro as Json).summary === 'string'
                        ? []
                        : [`${locale}/listing.json: channelIntro.summary is missing`]),
                    ...stringLeaves(intro)
                        .filter((value) => FAQ_JARGON.test(value))
                        .map(
                            (value) =>
                                `${locale}/listing.json: channelIntro carries jargon: ${value}`
                        )
                ];
            })
        ];
    }
};

/**
 * HOS-940: the auth/error copyright line is translated. `footer.allRightsReserved` (printed
 * by AuthLayout and ErrorLayout) and `footer.bottom.rights` must be present and differ from
 * the Spanish string in `en` and `pt`. No claim about translation quality.
 */
const authFooterCopyright: ScannerRule = {
    id: 'auth-footer-copyright',
    origin: `${T}/auth-footer-copyright.guard.test.ts`,
    check: ({ tree }) => {
        const es = readLocale({ tree, locale: 'es', ns: 'footer' });
        return ['allRightsReserved', 'bottom.rights'].flatMap((key) =>
            (['en', 'pt'] as const).flatMap((locale) => {
                const spanish = getPath(es, key);
                const translated = getPath(readLocale({ tree, locale, ns: 'footer' }), key);
                if (typeof spanish !== 'string' || spanish === '')
                    return [`es/footer.json: ${key} missing`];
                if (typeof translated !== 'string' || translated === '')
                    return [`${locale}/footer.json: ${key} missing`];
                return translated === spanish
                    ? [
                          `${locale}/footer.json: ${key} still carries the Spanish copy ("${spanish}")`
                      ]
                    : [];
            })
        );
    }
};

/**
 * WhatsApp support is not a promise to every account: wherever the benefits copy mentions
 * it, the sentence scopes it to the plans that include it (`priority_support` /
 * `vip_support` entitlements).
 */
const benefitsWhatsappScope: ScannerRule = {
    id: 'benefits-whatsapp-support-scope',
    origin: `${T}/benefits-whatsapp-support-scope.test.ts`,
    check: ({ tree }) => {
        const scope: Record<(typeof ALL)[number], RegExp> = {
            es: /en los planes que lo incluyen/,
            en: /on the plans that include it/,
            pt: /nos planos que o incluem/
        };
        return ALL.flatMap((locale) => {
            const doc = readLocale({ tree, locale, ns: 'benefits' });
            return ['description', 'benefits.support247.description'].flatMap((path) => {
                const value = getPath(doc, path);
                const text = typeof value === 'string' ? value : '';
                return /WhatsApp/.test(text) && scope[locale].test(text)
                    ? []
                    : [
                          `${locale}/benefits.json: ${path} must mention WhatsApp with the plan scope`
                      ];
            });
        });
    }
};

/**
 * HOS-2766: the admin sign-in error copy. Six error messages (the lockout in `_one` /
 * `_other`) exist and are non-empty in every locale; only the plural interpolates
 * (`{{count}}`); the removed sign-up and OAuth copy stays gone.
 */
const adminSigninErrors: ScannerRule = {
    id: 'admin-signin-errors-i18n',
    origin: `${T}/admin-signin-errors-i18n.test.ts`,
    check: ({ tree }) =>
        ALL.flatMap((locale) => {
            const label = `${locale}/admin-pages.json`;
            const auth = getPath(readLocale({ tree, locale, ns: 'admin-pages' }), 'auth') as
                | Json
                | undefined;
            if (auth === undefined) return [`${label}: auth missing`];
            const errors = getPath(auth, 'signin.errors') as Json | undefined;
            const out = [
                'invalidCredentials',
                'accountLocked_one',
                'accountLocked_other',
                'rateLimited',
                'banned',
                'emailNotVerified',
                'generic'
            ].flatMap((key) =>
                requireString({ doc: errors ?? {}, label: `${label} signin.errors`, path: key })
            );
            if (!String(errors?.accountLocked_other ?? '').includes('{{count}}'))
                out.push(`${label}: accountLocked_other must interpolate {{count}}`);
            if (String(errors?.accountLocked_one ?? '').includes('{{'))
                out.push(`${label}: accountLocked_one must not interpolate`);
            const signin = (getPath(auth, 'signin') as Json | undefined) ?? {};
            for (const key of ['orSeparator', 'continueWithGoogle', 'noAccount', 'signUpLink']) {
                if (key in signin) out.push(`${label}: signin.${key} must be gone`);
            }
            if ('signup' in auth) out.push(`${label}: auth.signup must be gone`);
            return out;
        })
};

/** Parity of a key subset (or a whole namespace) against es, plus no empty values. */
function parityAndEmpty(args: {
    readonly tree: SourceTree;
    readonly ns: string;
    readonly filter: (key: string) => boolean;
    readonly required: readonly string[];
}): string[] {
    const es = leafKeys(readLocale({ tree: args.tree, locale: 'es', ns: args.ns })).filter(
        args.filter
    );
    const out = args.required
        .filter((key) => !es.includes(key))
        .map((key) => `es/${args.ns}.json: missing required key ${key}`);
    for (const locale of ALL) {
        const doc = readLocale({ tree: args.tree, locale, ns: args.ns });
        const keys = leafKeys(doc).filter(args.filter);
        out.push(
            ...es
                .filter((k) => !keys.includes(k))
                .map((k) => `${locale}/${args.ns}.json: missing ${k}`)
        );
        out.push(
            ...keys
                .filter((k) => !es.includes(k))
                .map((k) => `${locale}/${args.ns}.json: extra ${k}`)
        );
        out.push(
            ...keys
                .filter((k) => getPath(doc, k) === '')
                .map((k) => `${locale}/${args.ns}.json: empty ${k}`)
        );
    }
    return out;
}

/** SPEC-174 §7.9: the `admin-common` `tour.*` keys, with parity and no empty value. */
const adminTour: ScannerRule = {
    id: 'admin-tour-i18n',
    origin: `${T}/admin-tour-i18n.test.ts`,
    check: ({ tree }) =>
        parityAndEmpty({
            tree,
            ns: 'admin-common',
            filter: (key) => key.startsWith('tour.'),
            required: [
                'tour.skip',
                'tour.showMe',
                'tour.next',
                'tour.prev',
                'tour.done',
                'tour.replay',
                'tour.replayPage'
            ]
        })
};

/** SPEC-175 §8.1: the `admin-whats-new` namespace, with parity, no empty value and `{{count}}`. */
const adminWhatsNew: ScannerRule = {
    id: 'admin-whats-new-i18n',
    origin: `${T}/admin-whats-new-i18n.test.ts`,
    check: ({ tree }) => [
        ...parityAndEmpty({
            tree,
            ns: 'admin-whats-new',
            filter: () => true,
            required: [
                'badge.label',
                'badge.labelNone',
                'modal.title',
                'modal.close',
                'panel.title',
                'panel.markAllRead',
                'panel.empty',
                'panel.seeEntry',
                'card.seeAll',
                'status.new',
                'status.seen'
            ]
        }),
        ...ALL.filter(
            (locale) =>
                !String(
                    getPath(readLocale({ tree, locale, ns: 'admin-whats-new' }), 'badge.label') ??
                        ''
                ).includes('{{count}}')
        ).map((locale) => `${locale}/admin-whats-new.json: badge.label must keep {{count}}`)
    ]
};

const SINGLE_CITY = /Concepci[oó]n del Uruguay/i;

/** Every `description` string under a dotted container path. */
function descriptions(doc: Json, path: string): Record<string, string> | undefined {
    const container = getPath(doc, path) as Record<string, { description?: unknown }> | undefined;
    if (container === undefined) return undefined;
    return Object.fromEntries(
        Object.entries(container)
            .filter(([, v]) => typeof v?.description === 'string')
            .map(([k, v]) => [`${path}.${k}`, v.description as string])
    );
}

/**
 * HOS-2647: generic meta descriptions speak for the whole Entre Ríos Litoral. The
 * accommodation-type (at least 8) and event-category (at least 6) descriptions, and four
 * pinned strings, never name a single city; the retired single-city home keys stay gone.
 */
const regionalGenericCopy: ScannerRule = {
    id: 'regional-generic-copy',
    origin: `${T}/regional-generic-copy.guard.test.ts`,
    check: ({ tree }) =>
        ALL.flatMap((locale) => {
            const out: string[] = [];
            const accommodations = readLocale({ tree, locale, ns: 'accommodations' });
            const groups: [string, Record<string, string> | undefined, number][] = [];
            const type = descriptions(accommodations, 'typePage.typeDetails');
            const byType = descriptions(accommodations, 'byType.types');
            groups.push([
                'accommodation types',
                type && byType ? { ...type, ...byType } : undefined,
                8
            ]);
            groups.push([
                'event categories',
                descriptions(readLocale({ tree, locale, ns: 'event' }), 'categoryPage.categories'),
                6
            ]);
            for (const [label, found, min] of groups) {
                if (found === undefined) {
                    out.push(`${locale}: ${label} container missing`);
                    continue;
                }
                if (Object.keys(found).length < min)
                    out.push(
                        `${locale}: only ${Object.keys(found).length} ${label}, expected >= ${min}`
                    );
                for (const [key, text] of Object.entries(found))
                    if (SINGLE_CITY.test(text)) out.push(`${locale}:${key} names a single city`);
            }
            for (const [ns, path] of [
                ['contact', 'page.description'],
                ['common', 'promotions.page.description'],
                ['features', 'hero.lede'],
                ['experience', 'landing.benefits.item1.desc']
            ] as const) {
                const value = getPath(readLocale({ tree, locale, ns }), path);
                if (typeof value !== 'string' || SINGLE_CITY.test(value))
                    out.push(`${locale}:${ns}.${path} must be a string that names no single city`);
            }
            const home = readLocale({ tree, locale, ns: 'home' });
            for (const [container, retired] of [
                ['page', 'description'],
                ['heroCarousel', 'subheadline']
            ] as const) {
                const node = home[container];
                if (node === undefined || node === null || typeof node !== 'object')
                    out.push(`${locale}: home.${container} missing`);
                else if (retired in (node as Json))
                    out.push(`${locale}: home.${container}.${retired} is retired`);
                if (SINGLE_CITY.test(JSON.stringify(node)))
                    out.push(`${locale}: home.${container} names a single city`);
            }
            return out;
        })
};

/** A bracketed uppercase development marker at the start of a value (`[EN] `, `[TODO]`). */
export const PLACEHOLDER_MARKER = /^\s*\[[A-Z][A-Z0-9_]*\]/;

/**
 * H-57: no servable locale value BEGINS with a bracketed uppercase development marker.
 * Floors: at least 180 namespaces and more than 30 000 string leaves, so an emptied or
 * stubbed locale tree cannot pass. No claim about translation quality.
 */
const localePlaceholderMarkers: ScannerRule = {
    id: 'locale-placeholder-markers',
    origin: `${T}/locale-placeholder-markers.guard.test.ts`,
    check: ({ tree }) => {
        const files = tree
            .subdirs(LOCALES)
            .flatMap((locale) =>
                tree
                    .walk({ dir: `${LOCALES}/${locale}`, shallow: true })
                    .filter((p) => p.endsWith('.json'))
            );
        let leaves = 0;
        const out: string[] = [];
        for (const file of files) {
            const values = stringLeaves(JSON.parse(tree.read(file)));
            leaves += values.length;
            for (const value of values)
                if (PLACEHOLDER_MARKER.test(value)) out.push(`${file}: ${JSON.stringify(value)}`);
        }
        return [
            ...scanFloor({ label: LOCALES, files, min: 180 }),
            ...(leaves > 30_000 ? [] : [`only ${leaves} string leaves, expected > 30000`]),
            ...out
        ];
    }
};

/**
 * Interpolation placeholders, empty values and extra keys of `en`/`pt` against `es`, over
 * every namespace (the generic i18n Key Coverage suite). Its missing-key half is asserted
 * by `packages/i18n/scripts/check-locales.ts` (CI step "Verify i18n locale parity"), which
 * fails on a missing key but only warns on an extra one, so that half is not repeated.
 */
const keyCoverage: ScannerRule = {
    id: 'i18n-key-coverage',
    origin: `${T}/key-coverage.test.ts`,
    check: ({ tree }) => {
        const namespaces = tree
            .walk({ dir: `${LOCALES}/es`, shallow: true })
            .filter((p) => p.endsWith('.json'))
            .map((p) => p.slice(`${LOCALES}/es/`.length, -'.json'.length));
        const out: string[] = [...scanFloor({ label: `${LOCALES}/es`, files: namespaces })];
        const placeholders = (text: string): string =>
            (text.match(/\{\{(\w+)\}\}/g) ?? []).sort().join(',');
        for (const locale of ['en', 'pt']) {
            for (const ns of namespaces) {
                const es = readLocale({ tree, locale: 'es', ns });
                const path = `${LOCALES}/${locale}/${ns}.json`;
                const target = tree.exists(path) ? readLocale({ tree, locale, ns }) : {};
                const esKeys = leafKeys(es);
                const esSet = new Set(esKeys);
                for (const key of esKeys) {
                    const a = getPath(es, key);
                    const b = getPath(target, key);
                    if (typeof a !== 'string' || typeof b !== 'string') continue;
                    if (placeholders(a) !== '' && placeholders(a) !== placeholders(b))
                        out.push(
                            `${locale}/${ns}.json: ${key} placeholders ${placeholders(b)}, es has ${placeholders(a)}`
                        );
                }
                for (const key of leafKeys(target)) {
                    if (getPath(target, key) === '')
                        out.push(`${locale}/${ns}.json: ${key} is empty`);
                    if (!esSet.has(key)) out.push(`${locale}/${ns}.json: ${key} is not in es`);
                }
            }
        }
        return out;
    }
};

/** The packages/i18n locale-content scanners. */
export const I18N_RULES: readonly ScannerRule[] = [
    venueListingAmenities,
    listingFaqIntroCopy,
    authFooterCopyright,
    benefitsWhatsappScope,
    adminSigninErrors,
    adminTour,
    adminWhatsNew,
    regionalGenericCopy,
    localePlaceholderMarkers,
    keyCoverage
];
