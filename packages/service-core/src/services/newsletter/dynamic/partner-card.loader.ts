import { getDb } from '@repo/db';
import type { Locale } from '@repo/i18n';
import { NewsletterDynamicEntityTypeEnum as Entity } from '@repo/schemas';
import { and, inArray } from 'drizzle-orm';
import { type CardLoader, getCardOrigin } from './accommodation-card.loader.js';
import { getDynamicEntityTable } from './dynamic-entity-tables.js';
import type { DynamicCard, LocalizedCard } from './dynamic-source.port.js';
import { publicPartnerPredicate } from './eligible-dynamic-entity.predicate.js';

function toHttpsImage({ url }: { readonly url: string | null }): string | null {
    if (!url) return null;
    try {
        const image = new URL(url);
        return image.protocol === 'https:' ? image.href : null;
    } catch {
        return null;
    }
}

/** Load only gold, publicly present PARTNER cards; no presence port means no cards. */
export const loadPartnerCards: CardLoader = async (input) => {
    const cards = new Map<string, LocalizedCard>();
    if (!input.ids.length || !input.partnerPresence) return cards;
    const table = getDynamicEntityTable({ entityType: Entity.PARTNER });
    const origin = getCardOrigin(input);
    const db = input.ctx?.tx ?? getDb();
    const rows = await db
        .select({
            id: table.id,
            ownerUserId: table.ownerUserId,
            slug: table.slug,
            name: table.name,
            description: table.description,
            logoUrl: table.logoUrl
        })
        .from(table)
        .where(and(inArray(table.id, [...input.ids]), publicPartnerPredicate()));
    const ownerUserIds = [
        ...new Set(
            rows.map(({ ownerUserId }) => ownerUserId).filter((id): id is string => id !== null)
        )
    ];
    const goldOwners = await input.partnerPresence.goldOwnerIds({ ownerUserIds });
    const byId = new Map(rows.map((row) => [row.id, row]));
    for (const id of input.ids) {
        const row = byId.get(id);
        if (!row?.ownerUserId || !goldOwners.has(row.ownerUserId)) continue;
        const localized: Partial<Record<Locale, DynamicCard>> = {};
        for (const locale of input.locales) {
            localized[locale] = {
                name: row.name,
                summary: row.description ?? '',
                imageUrl: toHttpsImage({ url: row.logoUrl }),
                url: new URL(`/${locale}/partners/${encodeURIComponent(row.slug)}/`, origin).href
            };
        }
        cards.set(row.id, localized);
    }
    return cards;
};
