import type { Seo, SeoI18n, SeoTranslatedLocale } from '@repo/schemas';

export const SEO_LIMITS = {
    title: { min: 50, max: 60 },
    description: { min: 120, max: 155, validationMax: 160 }
} as const;

/** Default locale used in SEO preview URLs. */
export const SEO_DEFAULT_LOCALE = 'es' as const;

export interface SeoFormValues {
    readonly title: string;
    readonly description: string;
}

export const normalizeSeoText = (value: string | null | undefined): string => value?.trim() ?? '';

export const buildSeoFormValues = (seo: Seo | null | undefined): SeoFormValues => ({
    title: seo?.title ?? '',
    description: seo?.description ?? ''
});

export const buildSeoPayload = ({ description, title }: SeoFormValues): Seo | null => {
    const normalizedTitle = normalizeSeoText(title);
    const normalizedDescription = normalizeSeoText(description);

    if (!normalizedTitle && !normalizedDescription) {
        return null;
    }

    return {
        ...(normalizedTitle ? { title: normalizedTitle } : {}),
        ...(normalizedDescription ? { description: normalizedDescription } : {})
    };
};

/**
 * Locales the SEO editor can edit (HOS-3170). `es` saves into `seo`; the
 * translated locales save into `seoI18n`.
 */
export const SEO_EDITOR_LOCALES = ['es', 'en', 'pt'] as const;

/** A locale the SEO editor can edit. */
export type SeoEditorLocale = (typeof SEO_EDITOR_LOCALES)[number];

/**
 * Builds the `seoI18n` value to save after editing ONE translated locale.
 *
 * Only the edited locale comes from the form. The other translated locale is
 * copied from what is stored, so unsaved edits on another tab are never sent
 * by accident. An empty form removes that locale's override; when no locale
 * keeps one, the whole value is `null` (the page then generates every locale).
 *
 * @param input.stored - The `seoI18n` currently stored.
 * @param input.locale - The translated locale being saved.
 * @param input.values - Form values of that locale.
 * @returns The next `seoI18n`, or `null` when no translated override is left.
 */
export const buildSeoI18nPayload = ({
    stored,
    locale,
    values
}: {
    readonly stored: SeoI18n | null | undefined;
    readonly locale: SeoTranslatedLocale;
    readonly values: SeoFormValues;
}): SeoI18n | null => {
    const next: Partial<Record<SeoTranslatedLocale, Seo>> = {};
    for (const key of ['en', 'pt'] as const) {
        const value = key === locale ? buildSeoPayload(values) : stored?.[key];
        if (value && (value.title || value.description)) next[key] = value;
    }
    return Object.keys(next).length > 0 ? next : null;
};

/** Generated title/description (and page URL) a translated locale falls back to. */
export interface SeoLocaleFallback {
    readonly title: string;
    readonly description: string;
    readonly previewUrl: string;
}

/** Localized text as the admin receives it (`{ es, en, pt }`), possibly partial. */
interface LocalizedTextLike {
    readonly en?: string | null;
    readonly pt?: string | null;
}

/**
 * Builds the en/pt fallbacks the SEO editor previews when a translated locale
 * has no override: the entity's own text in that locale, or the Spanish one
 * when it is not translated yet (what the public page shows in that case).
 *
 * @param input.siteUrl - Public site origin.
 * @param input.pathSegment - Public route segment (`destinos`, `eventos`, ...).
 * @param input.slug - Entity slug.
 * @param input.title - Spanish title/name.
 * @param input.titleI18n - Translated title/name.
 * @param input.description - Spanish summary.
 * @param input.descriptionI18n - Translated summary.
 * @returns One fallback per translated locale.
 */
export const buildSeoLocaleFallbacks = ({
    siteUrl,
    pathSegment,
    slug,
    title,
    titleI18n,
    description,
    descriptionI18n
}: {
    readonly siteUrl: string;
    readonly pathSegment: string;
    readonly slug: string | null | undefined;
    readonly title: string | null | undefined;
    readonly titleI18n?: LocalizedTextLike | null;
    readonly description: string | null | undefined;
    readonly descriptionI18n?: LocalizedTextLike | null;
}): Readonly<Record<SeoTranslatedLocale, SeoLocaleFallback>> => {
    const fallbackFor = (locale: SeoTranslatedLocale): SeoLocaleFallback => ({
        title: normalizeSeoText(titleI18n?.[locale]) || normalizeSeoText(title),
        description: normalizeSeoText(descriptionI18n?.[locale]) || normalizeSeoText(description),
        previewUrl: buildSeoPreviewUrl({ siteUrl, locale, pathSegment, slug })
    });
    return { en: fallbackFor('en'), pt: fallbackFor('pt') };
};

export const buildSeoPreviewTitle = ({
    fallbackTitle,
    title
}: {
    readonly title: string;
    readonly fallbackTitle: string;
}): string => {
    const resolvedTitle = normalizeSeoText(title) || normalizeSeoText(fallbackTitle);

    if (!resolvedTitle) {
        return 'Hospeda';
    }

    return `${resolvedTitle} | Hospeda`;
};

export const buildSeoPreviewDescription = ({
    description,
    fallbackDescription
}: {
    readonly description: string;
    readonly fallbackDescription: string;
}): string => normalizeSeoText(description) || normalizeSeoText(fallbackDescription);

export const truncateSeoPreview = ({
    text,
    maxLength
}: {
    readonly text: string;
    readonly maxLength: number;
}): string => {
    if (text.length <= maxLength) {
        return text;
    }

    return `${text.slice(0, maxLength - 1)}…`;
};

export const getSeoCounterTone = ({
    length,
    min,
    max,
    validationMax
}: {
    readonly length: number;
    readonly min: number;
    readonly max: number;
    readonly validationMax?: number;
}): string => {
    if (length === 0) {
        return 'text-muted-foreground';
    }

    if (validationMax === undefined) {
        if (length > max) {
            return 'text-destructive';
        }
    } else {
        if (length > validationMax) {
            return 'text-destructive';
        }
        if (length > max) {
            return 'text-warning';
        }
    }

    if (length < min) {
        return 'text-warning';
    }

    if (length >= max - 5) {
        return 'text-warning';
    }

    return 'text-success';
};

export const buildSeoPreviewUrl = ({
    locale,
    pathSegment,
    siteUrl,
    slug
}: {
    readonly siteUrl: string;
    readonly locale: string;
    readonly pathSegment: string;
    readonly slug: string | null | undefined;
}): string => {
    const trimmedSiteUrl = siteUrl.replace(/\/$/, '');
    const trimmedSlug = normalizeSeoText(slug);

    if (!trimmedSlug) {
        return `${trimmedSiteUrl}/${locale}/${pathSegment}/`;
    }

    return `${trimmedSiteUrl}/${locale}/${pathSegment}/${trimmedSlug}/`;
};
