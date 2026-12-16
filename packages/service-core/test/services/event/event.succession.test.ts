import {
    EventSuccessionErrorReason,
    LifecycleStatusEnum,
    ModerationStatusEnum,
    ServiceErrorCode,
    VisibilityEnum
} from '@repo/schemas';
import { afterEach, describe, expect, it, vi } from 'vitest';

const scheduleRevalidation = vi.fn();
let revalidationAvailable = true;
vi.mock('../../../src/revalidation/revalidation-init.js', () => ({
    getRevalidationService: () => (revalidationAvailable ? { scheduleRevalidation } : undefined)
}));

import {
    attachPublishedSuccessors,
    type EventEditionRow,
    type EventSuccessionReader,
    isPublishedEdition,
    resolvePublishedSuccessors,
    schedulePredecessorRevalidation,
    validateSuccessionLink
} from '../../../src/services/event/event.succession';
import { ServiceError } from '../../../src/types';

const ID = {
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

const edition = (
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

/** In-memory reader over a fixed set of editions; counts its queries. */
const makeReader = (rows: readonly EventEditionRow[]) => {
    const byId = new Map(rows.map((row) => [row.id, row]));
    const calls = { findEditions: 0, findPredecessors: 0 };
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
                    (row) =>
                        row.deletedAt === null &&
                        row.succeededByEventId !== null &&
                        ids.includes(row.succeededByEventId)
                )
                .map(({ id, slug }) => ({ id, slug }));
        }
    };
    return { reader, calls };
};

const captureError = async (promise: Promise<unknown>): Promise<ServiceError> => {
    try {
        await promise;
    } catch (error) {
        if (error instanceof ServiceError) return error;
        throw error;
    }
    throw new Error('expected a ServiceError');
};

afterEach(() => {
    scheduleRevalidation.mockReset();
    revalidationAvailable = true;
});

describe('validateSuccessionLink (HOS-3086)', () => {
    it('rejects a self-link with a typed 400', async () => {
        // Arrange
        const { reader } = makeReader([edition(ID.e2027, null)]);

        // Act
        const error = await captureError(
            validateSuccessionLink({ eventId: ID.e2027, successorId: ID.e2027, reader })
        );

        // Assert
        expect(error.code).toBe(ServiceErrorCode.VALIDATION_ERROR);
        expect(error.reason).toBe(EventSuccessionErrorReason.SELF_LINK);
    });

    it('rejects a direct cycle A -> B -> A', async () => {
        // Arrange: 2028 already continues to 2027; linking 2027 -> 2028 closes a loop.
        const { reader } = makeReader([edition(ID.e2027, null), edition(ID.e2028, ID.e2027)]);

        // Act
        const error = await captureError(
            validateSuccessionLink({ eventId: ID.e2027, successorId: ID.e2028, reader })
        );

        // Assert
        expect(error.code).toBe(ServiceErrorCode.VALIDATION_ERROR);
        expect(error.reason).toBe(EventSuccessionErrorReason.CYCLE);
    });

    it('rejects a longer cycle that passes through a hidden edition', async () => {
        // Arrange: 2028 -> 2029 (unpublished) -> 2026; linking 2026 -> 2028 loops.
        const { reader } = makeReader([
            edition(ID.e2026, null),
            edition(ID.e2028, ID.e2029),
            edition(ID.e2029, ID.e2026, { visibility: VisibilityEnum.PRIVATE })
        ]);

        // Act
        const error = await captureError(
            validateSuccessionLink({ eventId: ID.e2026, successorId: ID.e2028, reader })
        );

        // Assert
        expect(error.reason).toBe(EventSuccessionErrorReason.CYCLE);
    });

    it('rejects a missing or soft-deleted successor', async () => {
        // Arrange
        const { reader } = makeReader([
            edition(ID.e2027, null),
            edition(ID.e2028, null, { deletedAt: new Date('2026-01-01') })
        ]);

        // Act
        const deleted = await captureError(
            validateSuccessionLink({ eventId: ID.e2027, successorId: ID.e2028, reader })
        );
        const missing = await captureError(
            validateSuccessionLink({ eventId: ID.e2027, successorId: ID.e2029, reader })
        );

        // Assert
        expect(deleted.reason).toBe(EventSuccessionErrorReason.TARGET_NOT_FOUND);
        expect(missing.reason).toBe(EventSuccessionErrorReason.TARGET_NOT_FOUND);
    });

    it('accepts a valid link, even to an unpublished successor', async () => {
        // Arrange
        const { reader } = makeReader([
            edition(ID.e2027, null),
            edition(ID.e2028, null, { visibility: VisibilityEnum.PRIVATE })
        ]);

        // Act + Assert
        await expect(
            validateSuccessionLink({ eventId: ID.e2027, successorId: ID.e2028, reader })
        ).resolves.toBeUndefined();
    });

    it('stops on a pre-existing loop that does not involve the event', async () => {
        // Arrange: 2028 <-> 2029 is already corrupt; linking 2027 -> 2028 adds no cycle.
        const { reader } = makeReader([
            edition(ID.e2027, null),
            edition(ID.e2028, ID.e2029),
            edition(ID.e2029, ID.e2028)
        ]);

        // Act + Assert
        await expect(
            validateSuccessionLink({ eventId: ID.e2027, successorId: ID.e2028, reader })
        ).resolves.toBeUndefined();
    });
});

describe('resolvePublishedSuccessors (HOS-3086)', () => {
    it('resolves a chain 2026 -> 2027 -> 2028 to the last published edition in one hop', async () => {
        // Arrange
        const { reader } = makeReader([edition(ID.e2027, ID.e2028), edition(ID.e2028, null)]);

        // Act
        const result = await resolvePublishedSuccessors({
            editions: [{ id: ID.e2026, succeededByEventId: ID.e2027 }],
            reader
        });

        // Assert
        expect(result.get(ID.e2026)).toEqual({ id: ID.e2028, slug: 'fiesta-2028' });
    });

    it('returns nothing when the successor is not published', async () => {
        // Arrange
        const { reader } = makeReader([
            edition(ID.e2028, null, { moderationState: ModerationStatusEnum.PENDING })
        ]);

        // Act
        const result = await resolvePublishedSuccessors({
            editions: [{ id: ID.e2027, succeededByEventId: ID.e2028 }],
            reader
        });

        // Assert
        expect(result.has(ID.e2027)).toBe(false);
    });

    it('falls back to the last PUBLISHED edition when the newest is unpublished', async () => {
        // Arrange
        const { reader } = makeReader([
            edition(ID.e2027, ID.e2028),
            edition(ID.e2028, null, { visibility: VisibilityEnum.PRIVATE })
        ]);

        // Act
        const result = await resolvePublishedSuccessors({
            editions: [{ id: ID.e2026, succeededByEventId: ID.e2027 }],
            reader
        });

        // Assert
        expect(result.get(ID.e2026)?.id).toBe(ID.e2027);
    });

    it('never answers a deleted or archived successor', async () => {
        // Arrange
        const { reader } = makeReader([
            edition(ID.e2028, null, { deletedAt: new Date('2026-01-01') }),
            edition(ID.e2029, null, { lifecycleState: LifecycleStatusEnum.ARCHIVED })
        ]);

        // Act
        const result = await resolvePublishedSuccessors({
            editions: [
                { id: ID.e2026, succeededByEventId: ID.e2028 },
                { id: ID.e2027, succeededByEventId: ID.e2029 }
            ],
            reader
        });

        // Assert
        expect(result.size).toBe(0);
    });

    it('terminates on a corrupted loop', async () => {
        // Arrange
        const { reader } = makeReader([edition(ID.e2027, ID.e2028), edition(ID.e2028, ID.e2027)]);

        // Act
        const result = await resolvePublishedSuccessors({
            editions: [{ id: ID.e2027, succeededByEventId: ID.e2028 }],
            reader
        });

        // Assert: the walk never returns the starting edition itself.
        expect(result.get(ID.e2027)?.id).toBe(ID.e2028);
    });

    it('makes no query when no edition names a successor', async () => {
        // Arrange
        const { reader, calls } = makeReader([]);

        // Act
        await resolvePublishedSuccessors({
            editions: [{ id: ID.e2026 }, { id: ID.e2027, succeededByEventId: null }],
            reader
        });

        // Assert
        expect(calls.findEditions).toBe(0);
    });
});

describe('attachPublishedSuccessors (HOS-3086)', () => {
    it('adds successor only to items that have a published one', async () => {
        // Arrange
        const { reader } = makeReader([edition(ID.e2028, null)]);
        const plain = { id: ID.e2026 };

        // Act
        const [linked, untouched] = await attachPublishedSuccessors({
            items: [{ id: ID.e2027, succeededByEventId: ID.e2028 }, plain],
            reader
        });

        // Assert
        expect(linked?.successor).toEqual({ id: ID.e2028, slug: 'fiesta-2028' });
        expect(untouched).toBe(plain);
        expect(untouched).not.toHaveProperty('successor');
    });
});

describe('isPublishedEdition (HOS-3086)', () => {
    it('requires the whole public read floor and no deletion', () => {
        // Assert
        expect(isPublishedEdition({ edition: edition(ID.e2028, null) })).toBe(true);
        expect(
            isPublishedEdition({
                edition: edition(ID.e2028, null, { visibility: VisibilityEnum.PRIVATE })
            })
        ).toBe(false);
    });
});

describe('schedulePredecessorRevalidation (HOS-3086)', () => {
    it('purges every edition whose chain passes through the changed one', async () => {
        // Arrange
        const { reader } = makeReader([
            edition(ID.e2026, ID.e2027),
            edition(ID.e2027, ID.e2028),
            edition(ID.e2028, null)
        ]);

        // Act
        await schedulePredecessorRevalidation({ eventId: ID.e2028, reader });

        // Assert
        const purgedIds = scheduleRevalidation.mock.calls.map(([arg]) => arg.id);
        expect(purgedIds.sort()).toEqual([ID.e2026, ID.e2027].sort());
        expect(scheduleRevalidation).toHaveBeenCalledWith({
            entityType: 'event',
            slug: 'fiesta-2027',
            id: ID.e2027
        });
    });

    it('does nothing without a revalidation service', async () => {
        // Arrange
        revalidationAvailable = false;
        const { reader, calls } = makeReader([edition(ID.e2027, ID.e2028)]);

        // Act
        await schedulePredecessorRevalidation({ eventId: ID.e2028, reader });

        // Assert
        expect(calls.findPredecessors).toBe(0);
        expect(scheduleRevalidation).not.toHaveBeenCalled();
    });

    it('swallows a reader failure', async () => {
        // Arrange
        const reader: EventSuccessionReader = {
            findEditions: async () => [],
            findPredecessors: async () => {
                throw new Error('db down');
            }
        };

        // Act + Assert
        await expect(
            schedulePredecessorRevalidation({ eventId: ID.e2028, reader })
        ).resolves.toBeUndefined();
    });
});
