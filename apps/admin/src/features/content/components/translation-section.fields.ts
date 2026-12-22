/**
 * Pure field configuration and state derivation for the admin
 * `TranslationSection` (SPEC-212, widened to venue/experience by HOS-2658).
 *
 * @module features/content/components/translation-section.fields
 */

import type { TranslationFieldState } from './TranslationStatus';

/** Entity types the admin translation section can render. */
export type TranslationSectionEntityType =
    | 'accommodation'
    | 'destination'
    | 'event'
    | 'post'
    | 'pointOfInterest'
    | 'venue'
    | 'experience';

/**
 * Translatable fields per entity type. Mirrors the API's `ENTITY_FIELDS`
 * (`apps/api/src/services/translation/translatable-entities.ts`); the venue's
 * `entryNote` has no plain column, its i18n object is `entryNoteI18n`.
 * `seoTitle` / `seoDescription` (HOS-3189) are the SEO override: their values
 * live in `seoI18n.{en,pt}.{title,description}`, see {@link SEO_FIELD_KEYS}.
 */
export const TRANSLATABLE_FIELDS: Readonly<
    Record<TranslationSectionEntityType, readonly string[]>
> = {
    accommodation: ['name', 'summary', 'description', 'richDescription'],
    destination: ['name', 'summary', 'description', 'seoTitle', 'seoDescription'],
    event: ['name', 'summary', 'description', 'seoTitle', 'seoDescription'],
    post: ['title', 'summary', 'content', 'seoTitle', 'seoDescription'],
    pointOfInterest: ['name', 'description'],
    venue: ['name', 'summary', 'description', 'richDescription', 'entryNote'],
    experience: ['name', 'summary', 'description', 'richDescription']
} as const;

/** SEO field id → key inside `seoI18n.<locale>` (HOS-3189). */
export const SEO_FIELD_KEYS: Readonly<Record<string, 'title' | 'description'>> = {
    seoTitle: 'title',
    seoDescription: 'description'
};

type StoredMeta = Record<
    string,
    Record<string, { autoTranslated?: boolean; translatedAt?: string }>
>;

/** Reads one `(field, locale)` value from the entity, as a string. */
function readFieldValue({
    entity,
    fieldType,
    locale
}: {
    readonly entity: Readonly<Record<string, unknown>>;
    readonly fieldType: string;
    readonly locale: 'en' | 'pt';
}): string {
    const seoKey = SEO_FIELD_KEYS[fieldType];
    const container = seoKey
        ? (entity.seoI18n as Record<string, Record<string, unknown> | null> | null | undefined)?.[
              locale
          ]
        : (entity[`${fieldType}I18n`] as Record<string, unknown> | null | undefined);
    const value = container?.[seoKey ?? locale];
    return typeof value === 'string' ? value : '';
}

/**
 * Builds the per-field, per-locale display state from an admin entity payload.
 *
 * @param input.entityType - The entity type whose field list applies.
 * @param input.entity - The admin GET payload (i18n columns + `translationMeta`).
 * @returns One {@link TranslationFieldState} per translatable field. An SEO
 *   field is left out when the entity has no Spanish `seo` override for it and
 *   no translated value either (HOS-3189): there is nothing to translate, and
 *   listing it would show two "pending" pairs on almost every entity.
 */
export function deriveTranslationFieldStates({
    entityType,
    entity
}: {
    readonly entityType: TranslationSectionEntityType;
    readonly entity: Readonly<Record<string, unknown>>;
}): TranslationFieldState[] {
    const meta = (entity.translationMeta as StoredMeta | null | undefined) ?? {};
    return TRANSLATABLE_FIELDS[entityType].flatMap((fieldType): TranslationFieldState[] => {
        const fieldMeta = meta[fieldType] ?? {};
        const locales: TranslationFieldState['locales'] = {};
        for (const locale of ['en', 'pt'] as const) {
            const localeMeta = fieldMeta[locale];
            const value = readFieldValue({ entity, fieldType, locale });
            locales[locale] = {
                value,
                autoTranslated: localeMeta?.autoTranslated ?? value.length > 0,
                translatedAt: localeMeta?.translatedAt
            };
        }
        if (isEmptySeoField({ entity, fieldType, locales })) return [];
        return [{ fieldType, locales }];
    });
}

/** Whether an SEO field has neither a Spanish source nor any translated value. */
function isEmptySeoField({
    entity,
    fieldType,
    locales
}: {
    readonly entity: Readonly<Record<string, unknown>>;
    readonly fieldType: string;
    readonly locales: TranslationFieldState['locales'];
}): boolean {
    const seoKey = SEO_FIELD_KEYS[fieldType];
    if (!seoKey) return false;
    const source = (entity.seo as Record<string, unknown> | null | undefined)?.[seoKey];
    const hasSource = typeof source === 'string' && source.trim() !== '';
    return !hasSource && Object.values(locales).every((state) => state.value === '');
}
