/**
 * Shared fixtures of the edition-succession unit tests (HOS-3086): an
 * in-memory {@link EventSuccessionReader} over a fixed set of editions.
 */
import { LifecycleStatusEnum, ModerationStatusEnum, VisibilityEnum } from '@repo/schemas';
import type {
    EventEditionRow,
    EventSuccessionReader
} from '../../../src/services/event/event.succession';
import { ServiceError } from '../../../src/types';

export const ID = {
    e2026: '00000000-0000-4000-8000-000000002026',
    e2027: '00000000-0000-4000-8000-000000002027',
    e2028: '00000000-0000-4000-8000-000000002028',
    e2029: '00000000-0000-4000-8000-000000002029'
} as const;

const published = {
    moderationState: ModerationStatusEnum.APPROVED,
    visibility: VisibilityEnum.PUBLIC,
    lifecycleState: LifecycleStatusEnum.ACTIVE,
    deletedAt: null
} as const;

/** A published edition row whose slug is `fiesta-<last 4 of id>`. */
export const edition = (
    id: string,
    succeededByEventId: string | null,
    overrides: Partial<EventEditionRow> = {}
): EventEditionRow => ({
    id,
    slug: `fiesta-${id.slice(-4)}`,
    succeededByEventId,
    ...published,
    ...overrides
});

/** Deterministic uuid for the n-th edition of a long chain. */
export const chainId = (n: number): string =>
    `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

/**
 * A linear chain chainId(0) → chainId(1) → … → chainId(hops); `hops` links.
 */
export const chain = (hops: number): EventEditionRow[] =>
    Array.from({ length: hops + 1 }, (_, n) =>
        edition(chainId(n), n < hops ? chainId(n + 1) : null)
    );

/**
 * In-memory reader. Predecessor lookups include soft-deleted rows, like the
 * real model; `locked` records every id passed to `lockEditions`, in order.
 */
export const makeReader = (rows: readonly EventEditionRow[]) => {
    const byId = new Map(rows.map((row) => [row.id, row]));
    const calls = { findEditions: 0, findPredecessors: 0 };
    const locked: string[][] = [];
    const reader: EventSuccessionReader = {
        findEditions: async ({ ids }) => {
            calls.findEditions++;
            return ids.flatMap((id) => {
                const row = byId.get(id);
                return row ? [row] : [];
            });
        },
        findPredecessors: async ({ ids }) => {
            calls.findPredecessors++;
            return rows
                .filter(
                    (row) => row.succeededByEventId !== null && ids.includes(row.succeededByEventId)
                )
                .map(({ id, slug, deletedAt }) => ({ id, slug, deletedAt }));
        },
        lockEditions: async ({ ids }) => {
            locked.push([...ids]);
            return ids.filter((id) => byId.has(id));
        }
    };
    return { reader, calls, locked };
};

/** Awaits a promise expected to reject with a ServiceError and returns it. */
export const captureError = async (promise: Promise<unknown>): Promise<ServiceError> => {
    try {
        await promise;
    } catch (error) {
        if (error instanceof ServiceError) return error;
        throw error;
    }
    throw new Error('expected a ServiceError');
};
