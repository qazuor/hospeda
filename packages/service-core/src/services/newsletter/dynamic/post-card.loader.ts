import { getDb, postMedia } from '@repo/db';
import type { Locale } from '@repo/i18n';
import { NewsletterDynamicEntityTypeEnum as Entity, ModerationStatusEnum } from '@repo/schemas';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import { type CardLoader, getCardOrigin, toCardCoverUrl } from './accommodation-card.loader.js';
import { getDynamicEntityTable } from './dynamic-entity-tables.js';
import type { DynamicCard, LocalizedCard } from './dynamic-source.port.js';
import { publicPostPredicate } from './eligible-dynamic-entity.predicate.js';

/** Load public POST cards with localized text and approved featured covers. */
export const loadPostCards: CardLoader = async (input) => {
    const cards = new Map<string, LocalizedCard>();
    if (!input.ids.length) return cards;
    const table = getDynamicEntityTable({ entityType: Entity.POST });
    const origin = getCardOrigin(input);
    const db = input.ctx?.tx ?? getDb();
    const rows = await db
        .select({
            id: table.id,
            slug: table.slug,
            title: table.title,
            summary: table.summary,
            titleI18n: table.titleI18n,
            summaryI18n: table.summaryI18n
        })
        .from(table)
        .where(and(inArray(table.id, [...input.ids]), publicPostPredicate()));
    if (!rows.length) return cards;
    const covers = await db
        .select({ postId: postMedia.postId, url: postMedia.url })
        .from(postMedia)
        .where(
            and(
                inArray(
                    postMedia.postId,
                    rows.map(({ id }) => id)
                ),
                eq(postMedia.isFeatured, true),
                eq(postMedia.state, 'visible'),
                eq(postMedia.moderationState, ModerationStatusEnum.APPROVED),
                isNull(postMedia.deletedAt)
            )
        )
        .orderBy(asc(postMedia.sortOrder), asc(postMedia.id));
    const coverById = new Map<string, string | null>();
    for (const cover of covers) {
        if (!coverById.has(cover.postId)) {
            coverById.set(cover.postId, toCardCoverUrl({ url: cover.url }));
        }
    }
    for (const row of rows) {
        const localized: Partial<Record<Locale, DynamicCard>> = {};
        for (const locale of input.locales) {
            localized[locale] = {
                name: row.titleI18n?.[locale]?.trim() || row.title,
                summary: row.summaryI18n?.[locale]?.trim() || row.summary,
                imageUrl: coverById.get(row.id) ?? null,
                url: new URL(`/${locale}/publicaciones/${encodeURIComponent(row.slug)}/`, origin)
                    .href
            };
        }
        cards.set(row.id, localized);
    }
    return cards;
};
