import { ServiceErrorCode } from '@repo/schemas';
import { ServiceError } from '@repo/service-core';
import { createGuestActor } from './actor';

/**
 * Error codes a single comparable listing may answer with and still be
 * dropped silently from the comparison (not publicly viewable, gone, or
 * soft-deleted). Anything else is a real failure and aborts the request.
 */
const SILENT_DROP_CODES: ReadonlySet<string> = new Set([
    ServiceErrorCode.NOT_FOUND,
    ServiceErrorCode.FORBIDDEN,
    ServiceErrorCode.UNAUTHORIZED,
    // Published, then deleted: omitted like any other non-viewable listing, so one retired
    // id never aborts the batch (and the response says nothing about it).
    ServiceErrorCode.GONE
]);

/**
 * The actor the comparison ROWS are read as: a guest, whoever compares. Rows are
 * strictly public (no owner drafts, no `*_VIEW_ALL` staff bypass); the authenticated
 * actor only feeds the tourist plan gate. Kept here, not in the routes, because the
 * protected-route guard forbids a route from building its own actor.
 *
 * @returns A guest actor.
 */
export function publicCompareActor(): ReturnType<typeof createGuestActor> {
    return createGuestActor();
}

/** Result shape every service `getById` answers with. */
interface ServiceReadResult<T> {
    readonly data?: T | null;
    readonly error?: { readonly code: string; readonly message: string };
}

/**
 * Loads the listings a tourist selected for a side-by-side comparison
 * (HOS-3128), ordered to match the input IDs.
 *
 * Mirrors the accommodation `compareByIds` contract: a listing the actor cannot
 * view (unpublished, plan-restricted, deleted) is OMITTED rather than failing
 * the whole request with a 404/403, so one stale ID in the browser never breaks
 * a comparison. Duplicate IDs are collapsed, keeping the first position.
 *
 * Each listing goes through the same read the public detail route uses, so the
 * `_canView` rule is the public one, with no parallel visibility logic.
 *
 * @param input.ids - Requested listing UUIDs, in display order.
 * @param input.read - Reads one listing; returns the service result.
 * @param input.project - Projects a visible listing to the public comparison item.
 * @returns The projected items for the listings that are viewable.
 * @throws {ServiceError} when a read fails for a reason other than visibility.
 */
export async function loadComparableListings<TEntity, TItem>({
    ids,
    read,
    project
}: {
    readonly ids: readonly string[];
    readonly read: (id: string) => Promise<ServiceReadResult<TEntity>>;
    readonly project: (entity: TEntity) => Promise<TItem | null | undefined>;
}): Promise<TItem[]> {
    const uniqueIds = [...new Set(ids)];
    const projected = await Promise.all(
        uniqueIds.map(async (id) => {
            const result = await read(id);
            if (result.error) {
                if (SILENT_DROP_CODES.has(result.error.code)) return null;
                throw new ServiceError(result.error.code as ServiceErrorCode, result.error.message);
            }
            if (!result.data) return null;
            return (await project(result.data)) ?? null;
        })
    );
    return projected.filter((item): item is NonNullable<typeof item> => item !== null) as TItem[];
}
