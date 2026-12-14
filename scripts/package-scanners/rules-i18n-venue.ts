/**
 * @file rules-i18n-venue.ts
 * @description The neutral venue funnel copy scanner of `check:package-scanners` (HOS-2808
 * T-7.4): the "Comer y salir" vertical serves bars and boliches too, so its funnel copy
 * names no kitchen-only word, no single city, no audience word and no approval step.
 */

import type { ScannerRule, SourceTree } from './core.js';
import { getPath, readLocale } from './rules-i18n.js';

type Lang = 'es' | 'en' | 'pt';
const LANGS: readonly Lang[] = ['es', 'en', 'pt'];

const SHARED_KEYS = [
    'venue.listing.subtitle',
    'venue.landing.benefits.item1.desc',
    'venue.landing.benefits.title',
    'venue.landing.benefits.item2.desc',
    'venue.landing.howItWorks.step2.desc',
    'venue.landing.howItWorks.step3.desc',
    'venue.landing.lead.subtitle',
    'venue.landing.faq.q1',
    'publish.venue.meta.description',
    'publish.venue.hero.body',
    'publish.venue.steps.step2.desc',
    'publish.venue.steps.step3.desc',
    'publish.venue.benefits.item1.desc',
    'publish.venue.benefits.item2.desc',
    'pricing.venue.pageDescription',
    'pricing.venue.pageTitle',
    'pricing.recommendedFor.default.venue',
    'pricing.recommendedFor.plan.venue-pro',
    'pricing.recommendedFor.plan.venue-premium',
    'pricing.index.cards.venue.audience',
    'pricing.index.cards.venue.highlights.item1',
    'pricing.index.cards.venue.highlights.item2',
    'account.doors.publish.options.venue.title',
    'account.doors.publish.options.venue.description',
    'account.doors.publish.options.venue.cta',
    'account.welcomeTour.greetingVenue.title',
    'account.welcomeTour.greetingVenue.body',
    'account.welcomeTour.listingVenue.body',
    'account.welcomeTour.venueQr.title',
    'account.welcomeTour.venueQr.body',
    'footer.venue'
] as const;

/** The inventoried promises per locale (`en` adds the hero tagline and `footer.listVenue`). */
const INVENTORY: Readonly<Record<Lang, readonly string[]>> = {
    es: SHARED_KEYS,
    en: [
        ...SHARED_KEYS.slice(0, 9),
        'publish.venue.hero.tagline',
        ...SHARED_KEYS.slice(9, 30),
        'footer.listVenue',
        'footer.venue'
    ],
    pt: SHARED_KEYS
};

const KITCHEN_WORDS: Readonly<Record<Lang, readonly string[]>> = {
    es: ['restaurante', 'platos', 'menú', 'comensales', 'dónde comer'],
    en: ['restaurant', 'dishes', 'menu', 'diners', 'food business', 'where to eat'],
    pt: ['restaurante', 'pratos', 'cardápio', 'onde comer']
};

const MARKETING_WORDS: Readonly<Record<Lang, readonly string[]>> = {
    es: ['viajeros', 'concepción del uruguay', 'entrerrian', 'aprobamos', 'ficha por cuenta'],
    en: ['travelers', 'travellers', 'concepción del uruguay', 'entre ríos', 'we approve'],
    pt: ['viajantes', 'concepción del uruguay', 'entrerrian', 'aprovamos', 'ficha por conta']
};

const MARKETING_KEYS = [
    'venue.landing.benefits.item1.desc',
    'venue.landing.faq.a3',
    'publish.venue.meta.description',
    'publish.venue.benefits.item1.desc',
    'pricing.index.cards.venue.highlights.item2',
    'account.doors.publish.options.venue.description',
    'account.doors.publish.options.experience.description'
] as const;

/** The audience words an experience description may still use. */
const EXPERIENCE_AUDIENCE = new Set(['viajeros', 'travelers', 'viajantes']);

/** A `file.dotted.key` string value, lower-cased for `lang`; throws when absent. */
function value(args: {
    readonly tree: SourceTree;
    readonly lang: Lang;
    readonly fullKey: string;
}): string {
    const [file = '', ...key] = args.fullKey.split('.');
    const found = getPath(
        readLocale({ tree: args.tree, locale: args.lang, ns: file }),
        key.join('.')
    );
    if (typeof found !== 'string')
        throw new Error(`Missing locale key: ${args.lang} ${args.fullKey}`);
    return found.toLocaleLowerCase(args.lang);
}

/** The forbidden words found in `fullKey`. */
function offending(args: {
    readonly tree: SourceTree;
    readonly lang: Lang;
    readonly fullKey: string;
    readonly words: readonly string[];
}): string[] {
    const text = value(args);
    return args.words
        .filter((word) => text.includes(word))
        .map((word) => `${args.lang} ${args.fullKey}: contains "${word}"`);
}

/**
 * Neutral venue funnel copy: every inventoried promise is free of kitchen-only words; the
 * venue marketing copy (HOS-2092) names no city, audience word or approval step (an
 * experience description may keep the audience word); the product-photo plan item names
 * no dish; the account and footer titles carry the approved vertical name.
 */
const venueNeutralFunnelCopy: ScannerRule = {
    id: 'venue-neutral-funnel-copy',
    origin: 'packages/i18n/test/venue-neutral-funnel-copy.test.ts',
    check: ({ tree }) => {
        const out: string[] = [];
        const approved: Record<Lang, string> = {
            es: 'Comer y salir',
            en: 'Food & nightlife',
            pt: 'Comer e sair'
        };
        const dish: Record<Lang, string> = { es: 'plato', en: 'dish', pt: 'prato' };
        for (const lang of LANGS) {
            for (const fullKey of INVENTORY[lang])
                out.push(...offending({ tree, lang, fullKey, words: KITCHEN_WORDS[lang] }));
            for (const fullKey of MARKETING_KEYS) {
                const words = MARKETING_WORDS[lang].filter(
                    (word) => !(fullKey.includes('experience') && EXPERIENCE_AUDIENCE.has(word))
                );
                out.push(...offending({ tree, lang, fullKey, words }));
            }
            out.push(
                ...offending({
                    tree,
                    lang,
                    fullKey: 'billing.entitlement.menu_item_photos',
                    words: [dish[lang]]
                })
            );
            for (const [ns, key] of [
                ['account', 'doors.publish.options.venue.title'],
                ['footer', 'venue']
            ] as const) {
                const title = getPath(readLocale({ tree, locale: lang, ns }), key);
                if (title !== approved[lang])
                    out.push(
                        `${lang}/${ns}.json: ${key} is ${JSON.stringify(title)}, expected ${approved[lang]}`
                    );
            }
        }
        return out;
    }
};

/** The venue funnel copy scanner. */
export const VENUE_FUNNEL_RULES: readonly ScannerRule[] = [venueNeutralFunnelCopy];
