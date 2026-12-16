/**
 * @file listing-editor-detail.ts
 * @description Readers that turn one loaded listing into the shapes the
 * editor's pages need (HOS-1080).
 *
 * `ListingDetail` combines the venue and experience variants, and the editor
 * reads heterogeneous fields off it by key — something the union type cannot
 * express, which is why the pre-split page carried a double-cast bridge to a
 * loose record plus inline extraction in its frontmatter. With eleven pages
 * instead of one, that bridge had to stop being copy-paste: these functions are
 * the single place the loose read happens, so a field is parsed the same way for
 * the hub's status line and for the page that edits it.
 *
 * Every reader degrades rather than throws. A listing saved before a column
 * existed, or a payload whose optional block is absent, must render an editor —
 * not a 500 on a page whose whole purpose is to fix incomplete data.
 */

import type { Image, ListingCompletenessListing } from '@repo/schemas';
import type { ListingFaq } from '@/components/account/editor/faq-model';
import type { SupportedLocale } from '@/lib/i18n';
import type { ListingDetail } from '@/lib/listing/owner-listings';
import { resolveI18nTextWithLegacyFallback } from '@/lib/resolve-i18n-text';

/** Seeds the SEO form with its overrides and localized listing defaults. */
export function readListingSeo({
    detail,
    locale
}: {
    readonly detail: ListingDetail;
    readonly locale: SupportedLocale;
}) {
    return {
        seoTitle: detail.seo?.title ?? '',
        seoDescription: detail.seo?.description ?? '',
        seoTitleDefault: resolveI18nTextWithLegacyFallback({
            i18n: detail.nameI18n,
            legacy: detail.name,
            locale
        }),
        seoDescriptionDefault: resolveI18nTextWithLegacyFallback({
            i18n: detail.summaryI18n,
            legacy: detail.summary ?? detail.description,
            locale
        })
    };
}

/** One stored video as the venue editor's video widget reads it. */
export interface ListingVideoEntry {
    readonly url: string;
    readonly caption?: string;
}

/** The loose record view of a listing detail. */
function asRecord(detail: ListingDetail): Record<string, unknown> {
    // TYPE-WORKAROUND: the detail is a venue|experience union; the editor
    // reads heterogeneous operational fields by key, which the union cannot
    // express.
    return detail as unknown as Record<string, unknown>;
}

/**
 * Reads the FAQs stored for a listing.
 *
 * The protected detail includes them when available; anything else collapses to
 * an empty list. Preserved from the pre-split page so `FaqSection`
 * paints real data on first paint instead of flashing empty and filling in.
 *
 * @param params - The loaded listing detail.
 * @returns The FAQs, in the order the API returned them.
 */
export function readListingFaqs({
    detail
}: {
    readonly detail: ListingDetail;
}): readonly ListingFaq[] {
    const raw = asRecord(detail).faqs;
    if (!Array.isArray(raw)) return [];

    return (raw as Array<Record<string, unknown>>).map((faq) => ({
        id: typeof faq.id === 'string' ? faq.id : '',
        question: typeof faq.question === 'string' ? faq.question : '',
        answer: typeof faq.answer === 'string' ? faq.answer : '',
        category: typeof faq.category === 'string' ? faq.category : null,
        displayOrder: typeof faq.displayOrder === 'number' ? faq.displayOrder : null,
        // HOS-400: both flags default to `true` when absent, matching the
        // DB columns' `NOT NULL DEFAULT true` — a listing saved before the
        // columns existed reads as published/AI-usable, today's behaviour.
        isVisibleOnListing:
            typeof faq.isVisibleOnListing === 'boolean' ? faq.isVisibleOnListing : true,
        isUsableByAi: typeof faq.isUsableByAi === 'boolean' ? faq.isUsableByAi : true
    }));
}

/**
 * Reads the media block's first-paint placeholders.
 *
 * These feed `PhotoSection`'s SSR placeholders only. It hydrates its own state
 * from the relational media endpoints and persists every operation there
 * (HOS-372), so nothing read here is ever written back.
 *
 * @param params - The loaded listing detail.
 * @returns The featured image (or `null`), the gallery and the stored videos.
 */
export function readListingMedia({ detail }: { readonly detail: ListingDetail }): {
    readonly featuredImage: Image | null;
    readonly gallery: readonly Image[];
    readonly videos: readonly ListingVideoEntry[];
} {
    const record = asRecord(detail);
    const media = (record.media ?? {}) as Record<string, unknown>;
    // HOS-2258: the owner's own read is not projected by plan, so a venue that
    // dropped to a plan without videos still sees what it loaded. The column is
    // `videos`; `media.videos` is the same value composed on the way out.
    const rawVideos = Array.isArray(record.videos) ? record.videos : media.videos;

    return {
        featuredImage: (media.featuredImage as Image | undefined) ?? null,
        gallery: (media.gallery as Image[] | undefined) ?? [],
        videos: (Array.isArray(rawVideos) ? rawVideos : []).flatMap(
            (entry): ListingVideoEntry[] => {
                const video = entry as Record<string, unknown> | null;
                if (!video || typeof video.url !== 'string' || video.url === '') return [];
                return [
                    {
                        url: video.url,
                        ...(typeof video.caption === 'string' ? { caption: video.caption } : {})
                    }
                ];
            }
        )
    };
}

/**
 * Reads the venue's external menu link (`menuUrl`).
 *
 * HOS-1854: on a `locked` carta the link is stored data like the dishes and the
 * upload, so the section page renders it read-only instead of pretending the
 * section is empty. A missing or non-string value reads as `null`; an
 * experience has no such field and also reads as `null`.
 *
 * @param params - The loaded listing detail.
 * @returns The link, or `null` when the listing does not carry one.
 */
export function readListingMenuUrl({ detail }: { readonly detail: ListingDetail }): string | null {
    const raw = asRecord(detail).menuUrl;
    return typeof raw === 'string' && raw.trim() !== '' ? raw : null;
}

/** What the venue/experience editor hub needs to describe each section. */
export interface ListingEditorHubFacts {
    /** The listing in the shape `resolveListingCompleteness` evaluates. */
    readonly listing: ListingCompletenessListing;
    /** Photos already uploaded, featured image included. */
    readonly photoCount: number;
    /** FAQs already stored. */
    readonly faqCount: number;
    /** Amenities plus features currently ticked. */
    readonly selectedCatalogCount: number;
}

/**
 * Gathers everything the hub's status lines are derived from.
 *
 * The `listing` member is passed to `resolveListingCompleteness` UNCHANGED, so
 * the hub and the publish path reach the same verdict by running the same code
 * rather than two similar-looking copies of it — the rule H-101 established on
 * the accommodation side after the hub warned about what did not block and
 * stayed silent about what did.
 *
 * @param params - The loaded listing detail.
 * @returns The facts, all counts zero-safe.
 */
export function readListingEditorHubFacts({
    detail
}: {
    readonly detail: ListingDetail;
}): ListingEditorHubFacts {
    const data = asRecord(detail);
    const media = readListingMedia({ detail });

    const amenityIds = Array.isArray(data.amenityIds) ? data.amenityIds.length : 0;
    const featureIds = Array.isArray(data.featureIds) ? data.featureIds.length : 0;

    return {
        // TYPE-WORKAROUND: the completeness input is a structural subset of both
        // vertical detail shapes, but the union does not declare it, so the two
        // cannot be related without restating every field.
        listing: detail as unknown as ListingCompletenessListing,
        photoCount: media.gallery.length + (media.featuredImage ? 1 : 0),
        faqCount: readListingFaqs({ detail }).length,
        selectedCatalogCount: amenityIds + featureIds
    };
}
