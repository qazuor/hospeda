import { accommodations, experiences, venues } from '@repo/db';
import { NewsletterDynamicEntityTypeEnum as Entity } from '@repo/schemas';
import { DynamicResolutionError } from './dynamic-resolution.error.js';

/** Relational listings that can supply dynamic blocks. */
export type DynamicListingTable = typeof accommodations | typeof venues | typeof experiences;

/**
 * Table decision per type; external and disabled types have no listing table here.
 * Tables are read lazily so importing this module never touches `@repo/db` exports
 * (API route tests partially mock that package).
 */
const DYNAMIC_LISTING_TABLES: Record<Entity, (() => DynamicListingTable) | null> = {
    [Entity.ACCOMMODATION]: () => accommodations,
    [Entity.VENUE]: () => venues,
    [Entity.EXPERIENCE]: () => experiences,
    [Entity.POST]: null,
    [Entity.EVENT]: null,
    [Entity.PARTNER]: null,
    [Entity.WHATS_NEW]: null
};

/** Get the table for an entity type, or null when it has no relational listing table. */
export function findDynamicListingTable({
    entityType
}: {
    readonly entityType: Entity;
}): DynamicListingTable | null {
    return DYNAMIC_LISTING_TABLES[entityType]?.() ?? null;
}

/** Get the table for a registered relational listing source. */
export function getDynamicListingTable({ entityType }: { readonly entityType: Entity }) {
    const table = findDynamicListingTable({ entityType });
    if (!table) throw new DynamicResolutionError({ code: 'ENTITY_TYPE_NOT_ENABLED' });
    return table;
}
