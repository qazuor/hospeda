/**
 * Undoes 0251 (HOS-3211) on a baseline destination fixture, so the tests of earlier migrations
 * keep asserting the baseline they produced. 0251 rewrote the summary, description and SEO title
 * of Concepción del Uruguay (es, en, pt) after 0239 and 0247 froze them, and moved the matching
 * `translation_meta` source hashes with the Spanish text.
 */
import { computeTranslationSourceHash } from '@repo/service-core';
import { localityDestinationFixes } from '../../../src/data-migrations/0251-hos-3211-locality-wording';

type Json = Record<string, unknown>;

const META_KEYS = ['summary', 'description', 'seoTitle'] as const;

type Locale = 'es' | 'pt' | 'en';

/** Language of a fix, read from its old text (two fixes may share the same new Spanish/Portuguese text). */
function localeOf({ from }: { readonly from: string }): Locale {
    if (/\b(?:Primeira|Foi a|e foi)\b/.test(from)) return 'pt';
    if (/\b(?:First|It was|and was)\b/.test(from)) return 'en';
    return 'es';
}

function revertText({
    text,
    seedKey,
    locale
}: {
    readonly text: string;
    readonly seedKey: string;
    readonly locale: Locale;
}) {
    return localityDestinationFixes
        .filter((fix) => fix.seedKey === seedKey && localeOf(fix) === locale)
        .reduce((current, fix) => current.split(fix.to).join(fix.from), text);
}

function revertDeep({
    node,
    seedKey,
    locale
}: {
    readonly node: unknown;
    readonly seedKey: string;
    readonly locale: Locale;
}): unknown {
    if (typeof node === 'string') return revertText({ text: node, seedKey, locale });
    if (Array.isArray(node)) return node.map((item) => revertDeep({ node: item, seedKey, locale }));
    if (node !== null && typeof node === 'object') {
        return Object.fromEntries(
            Object.entries(node).map(([key, value]) => [
                key,
                revertDeep({
                    node: value,
                    seedKey,
                    locale: key === 'es' || key === 'pt' || key === 'en' ? key : locale
                })
            ])
        );
    }
    return node;
}

/**
 * Returns the destination fixture as it stood before 0251.
 *
 * @param input.seedKey - Destination fixture seed key.
 * @param input.fixture - The fixture as parsed from `src/data/destination`.
 * @returns A deep copy with every 0251 rewrite and source hash reverted (unchanged for other rows).
 */
export function revertLocalityDestination<T extends Json>({
    seedKey,
    fixture
}: {
    readonly seedKey: string;
    readonly fixture: T;
}): T {
    if (!localityDestinationFixes.some((fix) => fix.seedKey === seedKey)) return fixture;
    const sources: Record<(typeof META_KEYS)[number], string> = {
        summary: String(fixture.summary ?? ''),
        description: String(fixture.description ?? ''),
        seoTitle: String((fixture.seo as Json | undefined)?.title ?? '')
    };
    const reverted = revertDeep({ node: fixture, seedKey, locale: 'es' }) as Json;
    const meta = reverted.translationMeta as Record<string, Record<string, Json>> | undefined;
    for (const key of META_KEYS) {
        const entries = meta?.[key];
        if (!entries) continue;
        const after = computeTranslationSourceHash({ text: sources[key] }).hash;
        const before = computeTranslationSourceHash({
            text: revertText({ text: sources[key], seedKey, locale: 'es' })
        }).hash;
        for (const entry of Object.values(entries)) {
            if (entry.sourceHash === after) entry.sourceHash = before;
        }
    }
    return reverted as T;
}
