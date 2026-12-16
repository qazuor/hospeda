import { destinations, experienceMedia, getDb, venueMedia } from '@repo/db';
import type { Locale } from '@repo/i18n';
import { NewsletterDynamicEntityTypeEnum as Entity, ModerationStatusEnum } from '@repo/schemas';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import { type CardLoader, getCardOrigin, toCardCoverUrl } from './accommodation-card.loader.js';
import type { DynamicCard, LocalizedCard } from './dynamic-source.port.js';
import { publicListingPredicate } from './eligible-listing.predicate.js';
import { getDynamicListingTable } from './listing-tables.js';

/** Intl tags matching the platform's es/en/pt formatting (no runtime @repo/i18n import: it loads locale JSON). */
const RATING_LOCALES: Readonly<Record<Locale, string>> = {
    es: 'es-AR',
    en: 'en-US',
    pt: 'pt-BR'
};

function createListingCardLoader(
    getListing: () => {
        readonly entityType: Entity;
        readonly path: string;
        readonly media: typeof venueMedia | typeof experienceMedia;
        readonly listingId: typeof venueMedia.venueId | typeof experienceMedia.experienceId;
    }
): CardLoader {
    return async (input) => {
        const cards = new Map<string, LocalizedCard>();
        if (!input.ids.length) return cards;
        const { entityType, path, media, listingId } = getListing();
        const origin = getCardOrigin(input);
        const table = getDynamicListingTable({ entityType });
        const db = input.ctx?.tx ?? getDb();
        const rows = await db
            .select({
                id: table.id,
                slug: table.slug,
                name: table.name,
                nameI18n: table.nameI18n,
                destination: destinations.name,
                destinationI18n: destinations.nameI18n,
                rating: table.averageRating,
                reviewsCount: table.reviewsCount
            })
            .from(table)
            .innerJoin(destinations, eq(destinations.id, table.destinationId))
            .where(and(inArray(table.id, [...input.ids]), publicListingPredicate({ entityType })));
        if (!rows.length) return cards;

        const covers = await db
            .select({ listingId, url: media.url })
            .from(media)
            .where(
                and(
                    inArray(
                        listingId,
                        rows.map(({ id }) => id)
                    ),
                    eq(media.isFeatured, true),
                    eq(media.state, 'visible'),
                    eq(media.moderationState, ModerationStatusEnum.APPROVED),
                    isNull(media.deletedAt)
                )
            )
            .orderBy(asc(media.id));
        const coverById = new Map<string, string>();
        for (const cover of covers) {
            if (!coverById.has(cover.listingId)) coverById.set(cover.listingId, cover.url);
        }

        for (const row of rows) {
            const localized: Partial<Record<Locale, DynamicCard>> = {};
            const cover = coverById.get(row.id);
            const imageUrl = cover ? toCardCoverUrl({ url: cover }) : null;
            for (const locale of input.locales) {
                const destination = row.destinationI18n?.[locale]?.trim() || row.destination;
                const rating =
                    row.reviewsCount > 0 && row.rating > 0
                        ? `★ ${new Intl.NumberFormat(RATING_LOCALES[locale], { maximumFractionDigits: 2 }).format(row.rating)}/5`
                        : null;
                localized[locale] = {
                    name: row.nameI18n?.[locale]?.trim() || row.name,
                    // The existing summary field preserves this localized metadata in the snapshot.
                    summary: [destination, rating].filter(Boolean).join(' · '),
                    imageUrl,
                    url: new URL(`/${locale}/${path}/${encodeURIComponent(row.slug)}/`, origin).href
                };
            }
            cards.set(row.id, localized);
        }
        return cards;
    };
}

/** Load venue cards for the public Comer y salir detail routes. */
export const loadVenueCards = createListingCardLoader(() => ({
    entityType: Entity.VENUE,
    path: 'comer-y-salir',
    media: venueMedia,
    listingId: venueMedia.venueId
}));

/** Load experience cards for the public Experiencias detail routes. */
export const loadExperienceCards = createListingCardLoader(() => ({
    entityType: Entity.EXPERIENCE,
    path: 'experiencias',
    media: experienceMedia,
    listingId: experienceMedia.experienceId
}));
