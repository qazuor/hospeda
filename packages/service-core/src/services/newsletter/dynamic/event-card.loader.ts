import { destinations, eventLocations, eventMedia, getDb } from '@repo/db';
import type { Locale } from '@repo/i18n';
import {
    NewsletterDynamicEntityTypeEnum as Entity,
    EventDatePrecisionEnum,
    ModerationStatusEnum
} from '@repo/schemas';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import { type CardLoader, getCardOrigin, toCardCoverUrl } from './accommodation-card.loader.js';
import { getDynamicEntityTable } from './dynamic-entity-tables.js';
import type { DynamicCard, LocalizedCard } from './dynamic-source.port.js';
import { publicEventPredicate } from './eligible-dynamic-entity.predicate.js';

const CARD_LOCALES: Readonly<Record<Locale, string>> = {
    es: 'es-AR',
    en: 'en-US',
    pt: 'pt-BR'
};

/** Load upcoming EVENT cards; without an injected clock no card is produced. */
export const loadEventCards: CardLoader = async (input) => {
    const cards = new Map<string, LocalizedCard>();
    if (!input.ids.length || !input.now) return cards;
    const now = input.now;
    const table = getDynamicEntityTable({ entityType: Entity.EVENT });
    const origin = getCardOrigin(input);
    const db = input.ctx?.tx ?? getDb();
    const rows = await db
        .select({
            id: table.id,
            slug: table.slug,
            name: table.name,
            summary: table.summary,
            nameI18n: table.nameI18n,
            summaryI18n: table.summaryI18n,
            date: table.date,
            locationName: eventLocations.placeName,
            destination: destinations.name,
            destinationI18n: destinations.nameI18n
        })
        .from(table)
        .leftJoin(eventLocations, eq(eventLocations.id, table.locationId))
        .leftJoin(destinations, eq(destinations.id, table.destinationId))
        .where(and(inArray(table.id, [...input.ids]), publicEventPredicate({ now })));
    if (!rows.length) return cards;
    const covers = await db
        .select({ eventId: eventMedia.eventId, url: eventMedia.url })
        .from(eventMedia)
        .where(
            and(
                inArray(
                    eventMedia.eventId,
                    rows.map(({ id }) => id)
                ),
                eq(eventMedia.isFeatured, true),
                eq(eventMedia.state, 'visible'),
                eq(eventMedia.moderationState, ModerationStatusEnum.APPROVED),
                isNull(eventMedia.deletedAt)
            )
        )
        .orderBy(asc(eventMedia.sortOrder), asc(eventMedia.id));
    const coverById = new Map<string, string | null>();
    for (const cover of covers) {
        if (!coverById.has(cover.eventId)) {
            coverById.set(cover.eventId, toCardCoverUrl({ url: cover.url }));
        }
    }
    for (const row of rows) {
        const start = new Date(row.date.start);
        if (Number.isNaN(start.getTime())) continue;
        const localized: Partial<Record<Locale, DynamicCard>> = {};
        for (const locale of input.locales) {
            const monthPrecision = row.date.precision === EventDatePrecisionEnum.MONTH;
            const date = new Intl.DateTimeFormat(CARD_LOCALES[locale], {
                ...(monthPrecision ? { year: 'numeric', month: 'long' } : { dateStyle: 'medium' }),
                timeZone: 'UTC'
            }).format(start);
            const destination =
                row.locationName || row.destinationI18n?.[locale]?.trim() || row.destination;
            const summary = row.summaryI18n?.[locale]?.trim() || row.summary;
            localized[locale] = {
                name: row.nameI18n?.[locale]?.trim() || row.name,
                summary: [date, destination, summary].filter(Boolean).join(' · '),
                imageUrl: coverById.get(row.id) ?? null,
                url: new URL(`/${locale}/eventos/${encodeURIComponent(row.slug)}/`, origin).href
            };
        }
        cards.set(row.id, localized);
    }
    return cards;
};
