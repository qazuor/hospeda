/**
 * @file translation-indexability.ts
 * @description The ONE predicate that decides whether an entity page is really
 * translated into a locale (HOS-3081).
 *
 * Owner decision (HOS-3075, option 1): an `/en/` or `/pt/` page is indexed only
 * when its content is really translated. Before this module the detail pages
 * resolved every content field through a cross-locale fallback
 * (`resolveI18nTextWithLegacyFallback`), so an untranslated accommodation,
 * destination, event or post served Spanish prose under `/en/` while declaring
 * itself English — in `<html lang>`, in the hreflang cluster and in the sitemap.
 *
 * The same function is read by three consumers, and that is the point:
 *
 * - the detail page, to decide `noindex` + canonical-to-`es` ({@link resolveEntityTranslationSeo});
 * - `SEOHead`, to emit hreflang alternates only for the translated locales;
 * - `sitemap-dynamic.xml.ts`, to list only the translated locale URLs.
 *
 * Deciding it a second time anywhere would let the sitemap advertise a URL the
 * page serves `noindex`, the failure HOS-294 and HOS-375 already hit once.
 *
 * ## What "translated" means
 *
 * An entity carries up to four translatable slots, read from the public API
 * payload (raw, before `transforms.ts` resolves them):
 *
 * | Slot | i18n field (first present wins) | legacy plain field |
 * |------|---------------------------------|--------------------|
 * | headline | `titleI18n` (posts), `nameI18n` | `title`, `name` |
 * | summary | `summaryI18n` | `summary` |
 * | body | `contentI18n` (posts), `descriptionI18n` | `content`, `description` |
 * | rich body | `richDescriptionI18n` | `richDescription` |
 *
 * A slot is REQUIRED for a locale only when it has Spanish source text (the
 * `es` key of its i18n object, or the legacy plain column, which is the
 * authoritative Spanish source). A slot with no source has nothing to
 * translate and cannot leak Spanish. A required slot is satisfied only when the
 * locale's own key is a non-blank string — no cross-locale fallback.
 *
 * `es` is always translated: it is the source locale.
 *
 * Destinations are the one exception to the headline slot: their names are
 * proper nouns the page renders untranslated on purpose (`destinos/[...path]`
 * reads the plain `name`), so `kind: 'destination'` skips that slot.
 */

import { SUPPORTED_LOCALES, type SupportedLocale } from '@/lib/i18n';

/** Source locale every entity is authored in. */
const SOURCE_LOCALE: SupportedLocale = 'es';

/** Entity kinds whose public detail page is decided by this module. */
export type TranslatableEntityKind =
    | 'accommodation'
    | 'destination'
    | 'event'
    | 'post'
    | 'venue'
    | 'experience';

/** Kinds whose headline is a proper noun rendered untranslated by design. */
const PROPER_NOUN_HEADLINE_KINDS: ReadonlySet<TranslatableEntityKind> = new Set(['destination']);

/** One translatable slot: candidate i18n keys and legacy plain keys, in priority order. */
interface TranslationSlot {
    readonly isHeadline?: boolean;
    readonly i18nKeys: readonly string[];
    readonly legacyKeys: readonly string[];
}

/**
 * The translatable slots of a public entity payload. Shared by every entity
 * type: posts carry `title*`/`content*`, the rest `name*`/`description*`, and
 * no payload carries both, so the first present key decides.
 */
const TRANSLATION_SLOTS: readonly TranslationSlot[] = [
    { isHeadline: true, i18nKeys: ['titleI18n', 'nameI18n'], legacyKeys: ['title', 'name'] },
    { i18nKeys: ['summaryI18n'], legacyKeys: ['summary'] },
    { i18nKeys: ['contentI18n', 'descriptionI18n'], legacyKeys: ['content', 'description'] },
    { i18nKeys: ['richDescriptionI18n'], legacyKeys: ['richDescription'] }
];

/**
 * Raw public entity payload. Typed as `object` so typed list items, typed
 * detail payloads and `Record<string, unknown>` all fit; fields are read
 * defensively.
 */
export type TranslatableEntity = object;

/** Reads `key` from `entity` as an unknown value. */
function readField(entity: TranslatableEntity, key: string): unknown {
    return (entity as Readonly<Record<string, unknown>>)[key];
}

/** Returns the trimmed string, or `''` for anything that is not a string. */
function asText(value: unknown): string {
    return typeof value === 'string' ? value.trim() : '';
}

/** First i18n object present on the entity for this slot (null when none). */
function findI18nObject(
    entity: TranslatableEntity,
    slot: TranslationSlot
): Readonly<Record<string, unknown>> | null {
    for (const key of slot.i18nKeys) {
        const value = readField(entity, key);
        if (value !== null && typeof value === 'object') {
            return value as Readonly<Record<string, unknown>>;
        }
    }
    return null;
}

/** Spanish source text of a slot: the i18n `es` key, else the first legacy plain value. */
function sourceText(entity: TranslatableEntity, slot: TranslationSlot): string {
    const i18n = findI18nObject(entity, slot);
    const fromI18n = asText(i18n?.[SOURCE_LOCALE]);
    if (fromI18n) return fromI18n;
    for (const key of slot.legacyKeys) {
        const legacy = asText(readField(entity, key));
        if (legacy) return legacy;
    }
    // A plain string in the i18n position (defensive) is Spanish source too.
    for (const key of slot.i18nKeys) {
        const plain = asText(readField(entity, key));
        if (plain) return plain;
    }
    return '';
}

/**
 * Whether an entity's content is really translated into `locale`.
 *
 * @param params.entity - Raw public API payload (list item or detail).
 * @param params.locale - Locale to check.
 * @param params.kind - Entity kind; only `destination` changes the rule (see file header).
 * @returns `true` for `es`; otherwise `true` only when every slot with Spanish
 *   source text has a non-blank value in `locale`.
 *
 * @example
 * isTranslated({ entity: { nameI18n: { es: 'Casa', en: 'House', pt: '' } }, locale: 'en' }); // true
 * isTranslated({ entity: { nameI18n: { es: 'Casa', en: 'House', pt: '' } }, locale: 'pt' }); // false
 */
export function isTranslated({
    entity,
    locale,
    kind
}: {
    readonly entity: TranslatableEntity;
    readonly locale: SupportedLocale;
    readonly kind?: TranslatableEntityKind;
}): boolean {
    if (locale === SOURCE_LOCALE) return true;
    const skipHeadline = kind !== undefined && PROPER_NOUN_HEADLINE_KINDS.has(kind);
    for (const slot of TRANSLATION_SLOTS) {
        if (skipHeadline && slot.isHeadline) continue;
        if (!sourceText(entity, slot)) continue;
        const i18n = findI18nObject(entity, slot);
        if (!asText(i18n?.[locale])) return false;
    }
    return true;
}

/**
 * The locales an entity is really translated into, in `SUPPORTED_LOCALES`
 * order. Always contains `es`. This is the hreflang cluster of the entity and
 * the set of locale URLs the sitemap lists for it.
 *
 * @param params.entity - Raw public API payload.
 * @param params.kind - Entity kind (see {@link isTranslated}).
 * @returns The translated locales.
 */
export function resolveTranslatedLocales({
    entity,
    kind
}: {
    readonly entity: TranslatableEntity;
    readonly kind?: TranslatableEntityKind;
}): readonly SupportedLocale[] {
    return SUPPORTED_LOCALES.filter((locale) => isTranslated({ entity, locale, kind }));
}

/** What a detail page needs to publish its translation status honestly. */
export interface EntityTranslationSeo {
    /** Whether the page's own locale is really translated (false ⇒ noindex + canonical to `es`). */
    readonly isTranslated: boolean;
    /** Language the entity content is actually shown in on this page. */
    readonly contentLocale: SupportedLocale;
    /** Locales of the hreflang cluster (the translated locales; always includes `es`). */
    readonly translatedLocales: readonly SupportedLocale[];
}

/**
 * Resolves the translation status of an entity detail page. Feed the result to
 * `DetailLayout`'s `translation` prop: it turns an untranslated `/en/` or
 * `/pt/` page `noindex,follow`, points its canonical at `/es/`, drops it from
 * the hreflang cluster and marks the main content `lang="es"`.
 *
 * @param params.entity - Raw public API payload of the detail page.
 * @param params.locale - Page locale.
 * @param params.kind - Entity kind (see {@link isTranslated}).
 * @returns {@link EntityTranslationSeo}
 */
export function resolveEntityTranslationSeo({
    entity,
    locale,
    kind
}: {
    readonly entity: TranslatableEntity;
    readonly locale: SupportedLocale;
    readonly kind?: TranslatableEntityKind;
}): EntityTranslationSeo {
    const translatedLocales = resolveTranslatedLocales({ entity, kind });
    const translated = translatedLocales.includes(locale);
    return {
        isTranslated: translated,
        contentLocale: translated ? locale : SOURCE_LOCALE,
        translatedLocales
    };
}
