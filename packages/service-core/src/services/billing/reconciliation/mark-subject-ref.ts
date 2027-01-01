import type { EntityRefRequest } from '../../entity-ref/resolve-entity-refs.js';

/**
 * What to name for the subject of a reconciliation mark: a subscription or an add-on.
 *
 * @param row - The two subject columns of a mark; the table allows exactly one of them.
 * @returns The request for `resolveEntityRefs`.
 */
export function markSubjectRefRequest(row: {
    readonly subscriptionId: string | null;
    readonly addonInstanceId: string | null;
}): EntityRefRequest {
    return row.subscriptionId
        ? { type: 'subscription', id: row.subscriptionId }
        : { type: 'addonInstance', id: row.addonInstanceId as string };
}
