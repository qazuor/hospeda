import { z } from 'zod';

/**
 * Length bounds of a non-empty SEO title override, in characters.
 *
 * Exported so code that PRODUCES a title (the AI translation, HOS-3189) can
 * state the same bounds to the model that {@link SeoSchema} enforces.
 */
export const SEO_TITLE_LENGTH = { min: 30, max: 60 } as const;

/** Length bounds of a non-empty SEO description override, in characters. */
export const SEO_DESCRIPTION_LENGTH = { min: 70, max: 160 } as const;

/**
 * SEO Schema - Search Engine Optimization information
 *
 * `.strip()` ensures legacy payloads that still carry `keywords` (removed)
 * parse without error — the extra key is silently dropped.
 *
 * ## Why the empty string is accepted (HOS-792)
 *
 * Both fields are OPTIONAL overrides: when they are absent, each consumer
 * falls back to a value it computes itself (an accommodation's `name` for the
 * title, its `summary` for the description — see `pickLocalizedSeo` in
 * `apps/web/src/lib/seo.ts`, which treats any falsy stored value as "no
 * override"). The length bounds exist to keep an override that IS authored
 * inside what a search engine will actually render.
 *
 * Before this, `''` failed `.min()` like any other short string. That made a
 * stored override impossible to REMOVE: the host editor sends a diff, so
 * clearing the field put `''` on the wire and the request was rejected by
 * both the client-side slice and the server. Nothing anywhere could return
 * the field to its default once a value had been saved.
 *
 * So `''` is admitted explicitly and means exactly "no override" — the same
 * thing an absent key means. The bounds still apply to every non-empty value,
 * which is the case they were written for.
 */
export const SeoSchema = z
    .object({
        title: z
            .union(
                [
                    z.literal(''),
                    z
                        .string({
                            message: 'zodError.common.seo.title.required'
                        })
                        .min(SEO_TITLE_LENGTH.min, { message: 'zodError.common.seo.title.min' })
                        .max(SEO_TITLE_LENGTH.max, { message: 'zodError.common.seo.title.max' })
                ],
                // Zod reports `invalid_union` for a non-string input, which swallows
                // the branch's own `invalid_type` message and emits the literal
                // "Invalid input" — untranslatable, since it carries no `zodError.`
                // prefix for the message resolver to look up. Naming the union keeps
                // the key reachable. Length errors are unaffected: Zod unwraps
                // `too_small`/`too_big` with their message and bounds intact.
                { message: 'zodError.common.seo.title.required' }
            )
            .optional(),
        description: z
            .union(
                [
                    z.literal(''),
                    z
                        .string({
                            message: 'zodError.common.seo.description.required'
                        })
                        .min(SEO_DESCRIPTION_LENGTH.min, {
                            message: 'zodError.common.seo.description.min'
                        })
                        .max(SEO_DESCRIPTION_LENGTH.max, {
                            message: 'zodError.common.seo.description.max'
                        })
                ],
                { message: 'zodError.common.seo.description.required' }
            )
            .optional()
    })
    .strip();
export type Seo = z.infer<typeof SeoSchema>;

/**
 * Base SEO fields
 */
export const BaseSeoFields = {
    seo: SeoSchema.nullish()
} as const;

/**
 * Locales that carry a translated SEO override in `seoI18n` (HOS-3170).
 *
 * Spanish is deliberately absent: the Spanish override stays in the plain
 * `seo` column, exactly like `name` is the Spanish source of `nameI18n`.
 * Keeping it out of `seoI18n` means there is ONE place to edit the Spanish
 * title and description, so an edit to `seo` can never drift from a mirrored
 * copy that the page would not read anyway.
 */
export const SEO_TRANSLATED_LOCALES = ['en', 'pt'] as const;

/** A locale that stores its SEO override in `seoI18n`. */
export type SeoTranslatedLocale = (typeof SEO_TRANSLATED_LOCALES)[number];

/**
 * Per-locale SEO overrides for the translated locales (HOS-3170).
 *
 * Each locale is a full {@link SeoSchema} object, so the 30–60 title and
 * 70–160 description bounds apply to every locale independently, and `''`
 * still means "no override" for that locale. A missing locale means the page
 * in that locale uses its generated title and description; it never falls
 * back to the Spanish override in `seo`.
 *
 * `.strip()` drops any other key (an `es` sent by an older client included):
 * the Spanish override lives only in `seo`.
 */
export const SeoI18nSchema = z
    .object({
        en: SeoSchema.nullish(),
        pt: SeoSchema.nullish()
    })
    .strip();
export type SeoI18n = z.infer<typeof SeoI18nSchema>;

/**
 * Per-locale SEO fields for the entities whose public pages are translated
 * (destinations, posts and events, HOS-3170).
 */
export const BaseSeoI18nFields = {
    seoI18n: SeoI18nSchema.nullish()
} as const;
