/**
 * @file post-localized-text.ts
 * @description Resolves the localized title, summary and body of a post detail
 * payload (HOS-3081).
 *
 * The post detail page used to read the Spanish `title`/`summary`/`content`
 * columns directly and ignore `titleI18n`/`summaryI18n`/`contentI18n`, which
 * `PostPublicSchema` has carried since SPEC-212. So even a translated post was
 * served in Spanish under `/en/` and `/pt/`.
 *
 * Each field prefers the page locale and falls back to the Spanish source when
 * it is not translated. Whether the page may then declare itself `en`/`pt` is
 * NOT decided here: that is `resolveEntityTranslationSeo`, which turns an
 * untranslated variant `noindex` with its canonical on `/es/`.
 */

import type { SupportedLocale } from '@/lib/i18n';
import { type I18nTextLike, resolveI18nTextWithLegacyFallback } from '@/lib/resolve-i18n-text';

/** Localized text of a post. */
export interface PostLocalizedText {
    /** Headline in the page locale, or the Spanish source when untranslated. */
    readonly title: string;
    /** Lead/summary in the page locale, or the Spanish source when untranslated. */
    readonly summary: string;
    /** Body (markdown/HTML) in the page locale, or the Spanish source when untranslated. */
    readonly content: string;
}

/** Reads one localized field with the legacy Spanish column as fallback. */
function resolveField({
    i18n,
    legacy,
    locale
}: {
    readonly i18n: unknown;
    readonly legacy: unknown;
    readonly locale: SupportedLocale;
}): string {
    const value =
        i18n !== null && (typeof i18n === 'object' || typeof i18n === 'string')
            ? (i18n as I18nTextLike | string)
            : undefined;
    return resolveI18nTextWithLegacyFallback({ i18n: value, legacy, locale });
}

/**
 * Resolves a post's title, summary and content for `locale`.
 *
 * @param params.post - Raw post detail payload (`PostPublicSchema` shape).
 * @param params.locale - Page locale.
 * @returns {@link PostLocalizedText}
 *
 * @example
 * resolvePostLocalizedText({
 *     post: { title: 'Hola', titleI18n: { es: 'Hola', en: 'Hello', pt: 'Olá' } },
 *     locale: 'en'
 * }).title; // 'Hello'
 */
export function resolvePostLocalizedText({
    post,
    locale
}: {
    readonly post: Readonly<Record<string, unknown>>;
    readonly locale: SupportedLocale;
}): PostLocalizedText {
    return {
        title: resolveField({ i18n: post.titleI18n, legacy: post.title, locale }),
        summary:
            resolveField({ i18n: post.summaryI18n, legacy: post.summary, locale }) ||
            (typeof post.excerpt === 'string' ? post.excerpt : ''),
        content: resolveField({ i18n: post.contentI18n, legacy: post.content, locale })
    };
}
