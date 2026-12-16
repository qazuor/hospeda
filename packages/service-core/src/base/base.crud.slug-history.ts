import type { EntitySlugHistoryModel } from '@repo/db';
import type { SlugRedirectEntityTypeEnum } from '@repo/schemas';
import type { DrizzleClient } from '../types';

/**
 * One retired slug, ready to be written to `entity_slug_history` (HOS-3080).
 */
export interface RetiredSlug {
    /** Which slug-addressed entity the slug belonged to. */
    readonly entityType: SlugRedirectEntityTypeEnum;
    /** The entity that stopped answering to `oldSlug`. */
    readonly entityId: string;
    /** The slug the entity had before the update. */
    readonly oldSlug: string;
}

/**
 * Decides whether an update retires the entity's current slug.
 *
 * Reads the slug from the FINAL update payload — the one about to be written,
 * after normalizers and `_beforeUpdate` have run — rather than from the caller's
 * input. That is what catches the renames nobody asked for explicitly: the
 * listing services regenerate the slug inside `_beforeUpdate` when the name
 * changes (`shouldRegenerateSlugOnListingChange`), so the input never carries a
 * `slug` at all.
 *
 * Reading the payload rather than the row the database returns is also what
 * keeps the decision honest: the slug written is exactly the slug in the
 * payload, so the two agree in production, while the payload cannot be
 * contradicted by a test double returning an unrelated row.
 *
 * @param params.entityType - The service's slug-history entity type; `undefined`
 *   for services whose entity has no slug-addressed public page.
 * @param params.previous - The entity as it is right before the write.
 * @param params.payload - The final update payload.
 * @returns The slug to record, or `null` when the slug does not change.
 */
export function resolveRetiredSlug({
    entityType,
    previous,
    payload
}: {
    readonly entityType: SlugRedirectEntityTypeEnum | undefined;
    readonly previous: { readonly id: string; readonly slug?: unknown };
    readonly payload: Readonly<Record<string, unknown>>;
}): RetiredSlug | null {
    if (entityType === undefined) return null;

    const oldSlug = previous.slug;
    const newSlug = payload.slug;
    if (typeof oldSlug !== 'string' || oldSlug.length === 0) return null;
    if (typeof newSlug !== 'string' || newSlug.length === 0) return null;
    if (newSlug === oldSlug) return null;

    return { entityType, entityId: previous.id, oldSlug };
}

/**
 * The two slug-history operations a rename needs, bound to one service's
 * entity table (see `BaseCrudHooks._getSlugHistoryModel`).
 */
export interface SlugHistoryWriter {
    /** Locks the entity row and returns the slug it holds now. */
    readonly lockCurrentSlug: (params: {
        readonly id: string;
        readonly tx: DrizzleClient;
    }) => Promise<string | null>;
    /** Records one retired slug. */
    readonly recordRetiredSlug: EntitySlugHistoryModel['recordRetiredSlug'];
}

/**
 * Whether an update payload carries a slug at all, i.e. whether it MAY retire
 * the current one. Only such updates pay for the row lock and, without a caller
 * transaction, for a transaction of their own.
 *
 * @param params.payload - The final update payload.
 * @returns `true` when the payload holds a non-empty `slug`.
 */
export function payloadCarriesSlug({
    payload
}: {
    readonly payload: Readonly<Record<string, unknown>>;
}): boolean {
    return typeof payload.slug === 'string' && payload.slug.length > 0;
}

/**
 * Writes one entity row and, when the write changes its slug, records the slug
 * it replaced — both in one transaction (HOS-3080).
 *
 * The previous slug is NOT the one the service read before validating the
 * update: it is re-read under `SELECT ... FOR UPDATE` inside the transaction,
 * right before the write. Two concurrent renames of one entity (`a→b`, `b→c`)
 * thus serialize on the row lock, and the second records `b` — the slug it
 * really replaced — instead of the stale `a` both of them read earlier.
 *
 * Services that did not opt in (`entityType` undefined) and payloads without a
 * slug go straight to `writeRow` with the caller's transaction, unchanged.
 *
 * @param params.entityType - The service's slug-history opt-in.
 * @param params.entityId - The entity being updated.
 * @param params.payload - The final update payload.
 * @param params.history - The slug-history model.
 * @param params.tx - The caller's transaction, when there is one.
 * @param params.runInTransaction - Opens a transaction when the caller gave none.
 * @param params.writeRow - The row update itself.
 * @returns What `writeRow` returned.
 */
export async function writeRecordingRetiredSlug<T>({
    entityType,
    entityId,
    payload,
    history,
    tx,
    runInTransaction,
    writeRow
}: {
    readonly entityType: SlugRedirectEntityTypeEnum | undefined;
    readonly entityId: string;
    readonly payload: Readonly<Record<string, unknown>>;
    readonly history: () => SlugHistoryWriter;
    readonly tx: DrizzleClient | undefined;
    readonly runInTransaction: (run: (tx: DrizzleClient) => Promise<T>) => Promise<T>;
    readonly writeRow: (tx: DrizzleClient | undefined) => Promise<T>;
}): Promise<T> {
    if (entityType === undefined || !payloadCarriesSlug({ payload })) return writeRow(tx);

    const run = async (activeTx: DrizzleClient): Promise<T> => {
        const writer = history();
        const currentSlug = await writer.lockCurrentSlug({ id: entityId, tx: activeTx });
        const written = await writeRow(activeTx);
        const retired = resolveRetiredSlug({
            entityType,
            previous: { id: entityId, slug: currentSlug },
            payload
        });
        if (written && retired) await writer.recordRetiredSlug({ ...retired, tx: activeTx });
        return written;
    };
    return tx ? run(tx) : runInTransaction(run);
}
