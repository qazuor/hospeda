import { events, partners, posts } from '@repo/db';
import { NewsletterDynamicEntityTypeEnum as Entity } from '@repo/schemas';
import { DynamicResolutionError } from './dynamic-resolution.error.js';

/** Non-listing tables that can supply dynamic blocks. */
export type DynamicEntityTable = typeof posts | typeof events | typeof partners;

/**
 * Table decision for non-listing entities. Lazy access keeps API route tests
 * with partially mocked `@repo/db` modules importable.
 */
const DYNAMIC_ENTITY_TABLES: Record<Entity, (() => DynamicEntityTable) | null> = {
    [Entity.ACCOMMODATION]: null,
    [Entity.VENUE]: null,
    [Entity.POST]: () => posts,
    [Entity.EVENT]: () => events,
    [Entity.EXPERIENCE]: null,
    [Entity.PARTNER]: () => partners,
    [Entity.WHATS_NEW]: null
};

/** Get a non-listing table, or null when the entity has no such table. */
export function findDynamicEntityTable({
    entityType
}: {
    readonly entityType: Entity;
}): DynamicEntityTable | null {
    return DYNAMIC_ENTITY_TABLES[entityType]?.() ?? null;
}

/** Get the POST table. */
export function getDynamicEntityTable({
    entityType
}: {
    readonly entityType: Entity.POST;
}): typeof posts;
/** Get the EVENT table. */
export function getDynamicEntityTable({
    entityType
}: {
    readonly entityType: Entity.EVENT;
}): typeof events;
/** Get the PARTNER table. */
export function getDynamicEntityTable({
    entityType
}: {
    readonly entityType: Entity.PARTNER;
}): typeof partners;
/** Get a registered non-listing table. */
export function getDynamicEntityTable({
    entityType
}: {
    readonly entityType: Entity;
}): DynamicEntityTable;
/** Get a registered non-listing table. */
export function getDynamicEntityTable({
    entityType
}: {
    readonly entityType: Entity;
}): DynamicEntityTable {
    const table = findDynamicEntityTable({ entityType });
    if (!table) throw new DynamicResolutionError({ code: 'ENTITY_TYPE_NOT_ENABLED' });
    return table;
}
