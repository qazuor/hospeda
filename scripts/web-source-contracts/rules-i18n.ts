/**
 * @file rules-i18n.ts
 * @description The rules of `check:web-i18n-usage` (HOS-2808 T-7.3): i18n keys apps/web relies
 * on are present in every locale, and the `authors` namespace holds only keys the app reads.
 *
 * The originals hardcoded `['es', 'en', 'pt']`. Here the locale set is the directory listing
 * of `packages/i18n/src/locales`, so a fourth locale is checked the day it lands (and the
 * exact-copy rule fails until its expected copy is written down).
 */

import type { SourceTree } from '../package-scanners/core.js';
import type { WebContractRule } from './runner.js';

/** `packages/i18n/src/locales`. */
export const LOCALES_DIR = 'packages/i18n/src/locales';

/** The locales: every directory under {@link LOCALES_DIR}. Throws when it is absent. */
export function localesOf(tree: SourceTree): readonly string[] {
    return tree.subdirs(LOCALES_DIR);
}

/** One locale's namespace, parsed. */
function namespace(tree: SourceTree, locale: string, ns: string): Record<string, unknown> {
    return JSON.parse(tree.read(`${LOCALES_DIR}/${locale}/${ns}.json`)) as Record<string, unknown>;
}

/** The value at a dotted path of a parsed document, or `undefined`. */
export function valueAt(doc: unknown, path: string): unknown {
    return path.split('.').reduce<unknown>((node, key) => {
        if (node === null || typeof node !== 'object') return undefined;
        return (node as Record<string, unknown>)[key];
    }, doc);
}

/** Whether a value is a string with non-blank content. */
const nonBlank = (value: unknown): boolean => typeof value === 'string' && value.trim().length > 0;

/** Fails a rule that found no locale at all (an emptied locales directory). */
function localeFloor(locales: readonly string[]): readonly string[] {
    return locales.length > 0 ? [] : [`${LOCALES_DIR}: no locale directory`];
}

// ---------------------------------------------------------------------------------------
// user-reviews-listing-gone
// ---------------------------------------------------------------------------------------

/**
 * Locale copy for the deleted listing notice (HOS-1706, TEST:1706:4), from
 * `apps/web/test/components/account/user-reviews-listing-gone.i18n.test.ts`: every locale has
 * the exact notice, and the copy is distinct per locale.
 */
export const LISTING_GONE_COPY: Readonly<Record<string, string>> = {
    es: 'La ficha ya no existe',
    en: 'This listing no longer exists',
    pt: 'Este anúncio não existe mais'
};

const listingGoneRule: WebContractRule = {
    id: 'user-reviews-listing-gone-i18n',
    origin: 'apps/web/test/components/account/user-reviews-listing-gone.i18n.test.ts',
    check: ({ tree }) => {
        const locales = localesOf(tree);
        const out = [...localeFloor(locales)];
        const copies = locales.map((locale) => {
            const copy = valueAt(namespace(tree, locale, 'account'), 'reviews.listingGone');
            const expected = LISTING_GONE_COPY[locale];
            if (!nonBlank(copy))
                out.push(`${locale}: account.reviews.listingGone is missing or blank`);
            else if (expected === undefined)
                out.push(`${locale}: no expected listingGone copy recorded`);
            else if (copy !== expected)
                out.push(`${locale}: account.reviews.listingGone is not "${expected}"`);
            return copy;
        });
        if (new Set(copies).size !== locales.length) {
            out.push('account.reviews.listingGone is not distinct across the locales');
        }
        return out;
    }
};

// ---------------------------------------------------------------------------------------
// location-pin-not-set and eventos-nuevo-no-access
// ---------------------------------------------------------------------------------------

/**
 * Source-level translations for the unplaced location pin notice (HOS-1767, TEST:1767:17),
 * from `apps/web/test/components/host/editor/location-pin-not-set.i18n.test.ts`.
 */
const pinNotSetRule: WebContractRule = {
    id: 'location-pin-not-set-i18n',
    origin: 'apps/web/test/components/host/editor/location-pin-not-set.i18n.test.ts',
    check: ({ tree }) => {
        const locales = localesOf(tree);
        return [
            ...localeFloor(locales),
            ...locales
                .filter(
                    (locale) =>
                        !nonBlank(
                            valueAt(
                                namespace(tree, locale, 'host'),
                                'properties.editor.location.pinNotSet'
                            )
                        )
                )
                .map(
                    (locale) =>
                        `${locale}: host.properties.editor.location.pinNotSet is missing or blank`
                )
        ];
    }
};

/**
 * Source-level translations for the account event no-access states (HOS-1767, TEST:1767:23
 * and TEST:1767:26), from `apps/web/test/pages/eventos-nuevo-no-access.i18n.test.ts`: the
 * create-page copy and the neutral list/editor copy each carry a non-blank title,
 * description and CTA.
 */
const eventsNoAccessRule: WebContractRule = {
    id: 'eventos-nuevo-no-access-i18n',
    origin: 'apps/web/test/pages/eventos-nuevo-no-access.i18n.test.ts',
    check: ({ tree }) => {
        const locales = localesOf(tree);
        const out = [...localeFloor(locales)];
        for (const locale of locales) {
            const account = namespace(tree, locale, 'account');
            for (const path of ['myContent.events.create.noAccess', 'myContent.events.noAccess']) {
                const copy = valueAt(account, path);
                if (copy === undefined) {
                    out.push(`${locale}: account.${path} is missing`);
                    continue;
                }
                for (const field of ['title', 'description', 'cta']) {
                    if (!nonBlank(valueAt(copy, field))) {
                        out.push(`${locale}: account.${path}.${field} is missing or blank`);
                    }
                }
            }
        }
        return out;
    }
};

// ---------------------------------------------------------------------------------------
// authors-namespace
// ---------------------------------------------------------------------------------------

/**
 * From `apps/web/test/lib/i18n/authors-namespace.test.ts`. The `authors` i18n namespace exists
 * for exactly one page, so it is small enough to hold to a rule the rest of the catalogue
 * cannot follow: every key in it is READ by that page. It shipped with six that nothing read.
 * Dead copy is worse than missing copy: a translator localises it into three locales, a
 * reviewer assumes it is on screen somewhere, and nobody can tell which of the two it is.
 *
 * "Read" means the dotted key occurs as text somewhere in `apps/web/src` (`.astro`, `.ts`,
 * `.tsx`); a key built from fragments counts as unread.
 */
export const DEAD_AUTHOR_KEYS = [
    'authors.posts.empty',
    'authors.events.empty',
    'authors.pagination.label',
    'authors.pagination.previous',
    'authors.pagination.next',
    'authors.pagination.page'
] as const;

/** A nested locale object flattened into dotted keys under `prefix`. */
export function flattenKeys(value: Record<string, unknown>, prefix: string): readonly string[] {
    return Object.entries(value).flatMap(([key, child]) =>
        typeof child === 'object' && child !== null
            ? flattenKeys(child as Record<string, unknown>, `${prefix}.${key}`)
            : [`${prefix}.${key}`]
    );
}

const authorsRule: WebContractRule = {
    id: 'authors-namespace',
    origin: 'apps/web/test/lib/i18n/authors-namespace.test.ts',
    check: ({ tree }) => {
        const sourceText = tree
            .walk({ dir: 'apps/web/src' })
            .filter((file) => /\.(astro|ts|tsx)$/.test(file))
            .map((file) => tree.read(file))
            .join('\n');
        const out: string[] = [];
        // Non-vacuity: a broken walk would make every check below pass by finding nothing.
        if (!sourceText.includes("t('authors.posts.heading'")) {
            out.push("the scan never finds t('authors.posts.heading' (broken walk?)");
        }
        const es = flattenKeys(namespace(tree, 'es', 'authors'), 'authors');
        for (const key of es) if (!sourceText.includes(key)) out.push(`${key} is read by nothing`);
        const locales = localesOf(tree);
        out.push(...localeFloor(locales));
        for (const locale of locales) {
            const keys = [...flattenKeys(namespace(tree, locale, 'authors'), 'authors')].sort();
            if (keys.join(',') !== [...es].sort().join(',')) {
                out.push(`${locale}: authors key set differs from es`);
            }
        }
        for (const dead of DEAD_AUTHOR_KEYS)
            if (es.includes(dead)) out.push(`${dead} is shipped again`);
        return out;
    }
};

/** Every i18n-usage rule. */
export const I18N_RULES: readonly WebContractRule[] = [
    listingGoneRule,
    pinNotSetRule,
    eventsNoAccessRule,
    authorsRule
];
