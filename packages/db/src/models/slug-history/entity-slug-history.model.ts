import type { SlugRedirectEntityTypeEnum } from '@repo/schemas';
import { and, eq, sql, type Table } from 'drizzle-orm';
import { BaseModelImpl } from '../../base/base.model.ts';
import {
    entitySlugHistory,
    type SelectEntitySlugHistory
} from '../../schemas/slug-history/entity_slug_history.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';

/**
 * Model over `entity_slug_history` (HOS-3080): the retired slugs of the six
 * slug-addressed content entities.
 *
 * The write is an UPSERT on
 * `(entity_type, old_slug)` so a slug retired twice — by two different entities
 * of the same type — ends up owned by the most recent one; the read is the
 * resolver's single-row lookup on that same key. {@link lockCurrentSlug}
 * serializes concurrent renames of one entity.
 */
export class EntitySlugHistoryModel extends BaseModelImpl<SelectEntitySlugHistory> {
    protected table = entitySlugHistory;
    public entityName = 'entity_slug_history';

    protected getTableName(): string {
        return 'entitySlugHistory';
    }

    /**
     * Locks one slug-addressed entity row and returns the slug it holds NOW.
     *
     * Runs `SELECT slug ... FOR UPDATE` on the entity's own table inside the
     * rename's transaction. Two concurrent renames of the same entity (`a→b`
     * and `b→c`) therefore take turns: the second one blocks until the first
     * commits and then reads `b`, so each records the slug it really replaced
     * instead of both recording the `a` they read before writing.
     *
     * @param params.table - The entity table (must have `id` and `slug` columns).
     * @param params.id - The entity id.
     * @param params.tx - The rename's transaction; the lock lives until it ends.
     * @returns The current slug, or `null` when the row does not exist.
     */
    async lockCurrentSlug({
        table,
        id,
        tx
    }: {
        readonly table: Table;
        readonly id: string;
        readonly tx: DrizzleClient;
    }): Promise<string | null> {
        const result = await tx.execute(sql`SELECT slug FROM ${table} WHERE id = ${id} FOR UPDATE`);
        // DRIZZLE-LIMITATION: `execute` returns the driver result untyped; node-postgres puts the rows on `.rows`.
        const rows = (result as unknown as { rows?: ReadonlyArray<{ slug?: unknown }> }).rows;
        const slug = rows?.[0]?.slug;
        return typeof slug === 'string' ? slug : null;
    }

    /**
     * Records that `entityId` no longer answers to `oldSlug`.
     *
     * Upserts on `(entity_type, old_slug)`: when the slug was already retired by
     * another entity of the same type, the row moves to `entityId` and its
     * `created_at` is refreshed — the newest use of a URL wins.
     *
     * @param params.entityType - Which slug-addressed entity the slug belonged to.
     * @param params.entityId - The entity that just stopped using `oldSlug`.
     * @param params.oldSlug - The slug the entity had before the update.
     * @param params.tx - The caller's transaction, so the record commits (or rolls
     *   back) together with the rename itself.
     * @returns The stored row.
     */
    async recordRetiredSlug({
        entityType,
        entityId,
        oldSlug,
        tx
    }: {
        readonly entityType: SlugRedirectEntityTypeEnum;
        readonly entityId: string;
        readonly oldSlug: string;
        readonly tx?: DrizzleClient;
    }): Promise<SelectEntitySlugHistory | undefined> {
        const db = this.getClient(tx);
        const [row] = await db
            .insert(entitySlugHistory)
            .values({ entityType, entityId, oldSlug })
            .onConflictDoUpdate({
                target: [entitySlugHistory.entityType, entitySlugHistory.oldSlug],
                set: { entityId, createdAt: sql`now()` }
            })
            .returning();
        return row;
    }

    /**
     * Passes every slug an entity had to another one of its type: the entity was joined to it
     * (HOS-55). Each row keeps its `created_at`. The slug the entity has now is not here: record it
     * with {@link recordRetiredSlug}.
     *
     * @param params.entityType - The type of both entities.
     * @param params.fromEntityId - The entity that goes away.
     * @param params.toEntityId - The entity its old addresses lead to from now on.
     * @param params.tx - The transaction that joins them.
     * @returns How many slugs passed.
     */
    async reassignRetiredSlugs({
        entityType,
        fromEntityId,
        toEntityId,
        tx
    }: {
        readonly entityType: SlugRedirectEntityTypeEnum;
        readonly fromEntityId: string;
        readonly toEntityId: string;
        readonly tx: DrizzleClient;
    }): Promise<number> {
        const rows = await tx
            .update(entitySlugHistory)
            .set({ entityId: toEntityId })
            .where(
                and(
                    eq(entitySlugHistory.entityType, entityType),
                    eq(entitySlugHistory.entityId, fromEntityId)
                )
            )
            .returning({ id: entitySlugHistory.id });
        return rows.length;
    }

    /**
     * Finds which entity last retired `oldSlug`.
     *
     * @param params.entityType - Which slug-addressed entity to look in.
     * @param params.oldSlug - The slug a public detail page could not find.
     * @param params.tx - Optional transaction client.
     * @returns The owning entity id, or `null` when the slug was never retired.
     */
    async findEntityIdByOldSlug({
        entityType,
        oldSlug,
        tx
    }: {
        readonly entityType: SlugRedirectEntityTypeEnum;
        readonly oldSlug: string;
        readonly tx?: DrizzleClient;
    }): Promise<string | null> {
        const db = this.getClient(tx);
        const [row] = await db
            .select({ entityId: entitySlugHistory.entityId })
            .from(entitySlugHistory)
            .where(
                and(
                    eq(entitySlugHistory.entityType, entityType),
                    eq(entitySlugHistory.oldSlug, oldSlug)
                )
            )
            .limit(1);
        return row?.entityId ?? null;
    }
}
