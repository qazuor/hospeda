import type { DrizzleClient } from '@repo/db';
import type { EntityRef, EntityRefType } from '@repo/schemas';
import { ENTITY_REF_FINDERS } from './entity-ref-builders.js';

/** What to name: one entity by type and id. */
export interface EntityRefRequest {
    readonly type: EntityRefType;
    readonly id: string;
}

/** The outcome of {@link resolveEntityRefs}. */
export interface ResolvedEntityRefs {
    /** One reference per distinct request, in the order first asked. */
    readonly refs: readonly EntityRef[];
    /**
     * The reference of one requested entity.
     *
     * @throws Error when it was not among the requests: that is a mistake of the caller, and
     * answering «missing» would tell staff that something real does not exist.
     */
    readonly refFor: (request: EntityRefRequest) => EntityRef;
}

/** Any UUID PostgreSQL accepts in canonical form; `z.uuid()` rejects some seeded ones. */
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

const keyOf = ({ type, id }: EntityRefRequest): string => `${type}:${id.toLowerCase()}`;

/**
 * Names many entities at once (HOS-4583): one query per TYPE present, never one per id.
 *
 * Every request gets an answer. Soft-deleted entities come as `deleted` with their name; an id
 * with no row, a purged listing or a malformed id comes as `missing`.
 *
 * INTERNAL: it checks no permission and never answers `forbidden`. Names and emails are personal
 * data, so call it only after validating that the actor may read the records the ids come from.
 * It logs nothing. A caller that returns this from a `BaseService` method must set `logOutput`,
 * because the base service logs whole outputs at debug level.
 *
 * A failed query rejects the whole call; it is never reported as a deleted or missing entity.
 *
 * @param input.refs - What to name; repeated entries are asked once.
 * @param input.tx - Transaction to read in.
 * @returns The references and a lookup by request.
 *
 * @example
 * ```ts
 * const { refFor } = await resolveEntityRefs({
 *     refs: rows.map((row) => ({ type: 'user', id: row.ownerId }))
 * });
 * return rows.map((row) => ({ ...row, owner: refFor({ type: 'user', id: row.ownerId }) }));
 * ```
 */
export async function resolveEntityRefs(input: {
    readonly refs: readonly EntityRefRequest[];
    readonly tx?: DrizzleClient;
}): Promise<ResolvedEntityRefs> {
    const requests = new Map<string, EntityRefRequest>();
    const idsByType = new Map<EntityRefType, string[]>();
    for (const { type, id } of input.refs) {
        const key = keyOf({ type, id });
        if (requests.has(key)) continue;
        requests.set(key, { type, id });
        const lowerId = id.toLowerCase();
        // PostgreSQL rejects the whole query over one malformed uuid.
        if (UUID.test(lowerId)) idsByType.set(type, [...(idsByType.get(type) ?? []), lowerId]);
    }

    const { tx } = input;
    const found: EntityRef[] = [];
    if (tx) {
        // One connection: `pg` deprecates overlapping queries on a client and 9.0 drops them.
        for (const [type, ids] of idsByType)
            found.push(...(await ENTITY_REF_FINDERS[type]({ ids, tx })));
    } else {
        const pages = await Promise.all(
            [...idsByType].map(([type, ids]) => ENTITY_REF_FINDERS[type]({ ids }))
        );
        found.push(...pages.flat());
    }
    const byKey = new Map(found.map((ref) => [keyOf(ref), ref]));
    for (const [key, { type, id }] of requests)
        if (!byKey.has(key))
            byKey.set(key, { type, id, name: null, context: [], status: 'missing' });

    const refFor = (request: EntityRefRequest): EntityRef => {
        const ref = byKey.get(keyOf(request));
        if (!ref) throw new Error(`Entity reference of type "${request.type}" was not requested`);
        return ref;
    };
    return { refs: [...requests.values()].map(refFor), refFor };
}
