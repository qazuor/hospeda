import {
    EVENT_SUCCESSION_MAX_DEPTH,
    LifecycleStatusEnum,
    ModerationStatusEnum,
    VisibilityEnum
} from '@repo/schemas';
import { afterEach, describe, expect, it, vi } from 'vitest';

const scheduleRevalidation = vi.fn();
let revalidationAvailable = true;
vi.mock('../../../src/revalidation/revalidation-init.js', () => ({
    getRevalidationService: () => (revalidationAvailable ? { scheduleRevalidation } : undefined)
}));

import { schedulePredecessorRevalidation } from '../../../src/services/event/event.revalidation';
import {
    attachPublishedSuccessors,
    collectPredecessors,
    type EventSuccessionReader,
    isPublishedEdition,
    resolvePublishedSuccessors
} from '../../../src/services/event/event.succession';
import { chain, chainId, edition, ID, makeReader } from './succession-fixtures';

afterEach(() => {
    scheduleRevalidation.mockReset();
    revalidationAvailable = true;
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

    it('walks through a soft-deleted middle edition to the published one after it', async () => {
        // Arrange
        const { reader } = makeReader([
            edition(ID.e2027, ID.e2028, { deletedAt: new Date('2026-01-01') }),
            edition(ID.e2028, null)
        ]);

        // Act
        const result = await resolvePublishedSuccessors({
            editions: [{ id: ID.e2026, succeededByEventId: ID.e2027 }],
            reader
        });

        // Assert
        expect(result.get(ID.e2026)?.id).toBe(ID.e2028);
    });

    it('fails closed on a corrupted loop: no partial target', async () => {
        // Arrange: 2028 is published, but its chain loops back.
        const { reader } = makeReader([edition(ID.e2027, ID.e2028), edition(ID.e2028, ID.e2027)]);

        // Act
        const result = await resolvePublishedSuccessors({
            editions: [{ id: ID.e2027, succeededByEventId: ID.e2028 }],
            reader
        });

        // Assert
        expect(result.has(ID.e2027)).toBe(false);
    });

    it('resolves a chain of exactly MAX_DEPTH links to its last edition', async () => {
        // Arrange
        const rows = chain(EVENT_SUCCESSION_MAX_DEPTH);
        const { reader } = makeReader(rows);

        // Act
        const result = await resolvePublishedSuccessors({ editions: [rows[0]!], reader });

        // Assert
        expect(result.get(chainId(0))?.id).toBe(chainId(EVENT_SUCCESSION_MAX_DEPTH));
    });

    it('fails closed one link past the cap instead of returning a partial target', async () => {
        // Arrange
        const rows = chain(EVENT_SUCCESSION_MAX_DEPTH + 1);
        const { reader } = makeReader(rows);

        // Act
        const result = await resolvePublishedSuccessors({ editions: [rows[0]!], reader });

        // Assert
        expect(result.has(chainId(0))).toBe(false);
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

describe('collectPredecessors (HOS-3086)', () => {
    it('traverses through a soft-deleted predecessor', async () => {
        // Arrange: A(2026) -> B(2027, deleted) -> C(2028).
        const { reader } = makeReader([
            edition(ID.e2026, ID.e2027),
            edition(ID.e2027, ID.e2028, { deletedAt: new Date('2026-01-01') }),
            edition(ID.e2028, null)
        ]);

        // Act
        const walk = await collectPredecessors({ eventId: ID.e2028, reader });

        // Assert
        expect(walk.rows.map((row) => row.id)).toEqual([ID.e2027, ID.e2026]);
        expect(walk.depth).toBe(2);
        expect(walk.capped).toBe(false);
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

    it('A -> B(deleted) -> C: publishing C purges A and skips the deleted B', async () => {
        // Arrange
        const { reader } = makeReader([
            edition(ID.e2026, ID.e2027),
            edition(ID.e2027, ID.e2028, { deletedAt: new Date('2026-01-01') }),
            edition(ID.e2028, null)
        ]);

        // Act
        await schedulePredecessorRevalidation({ eventId: ID.e2028, reader });

        // Assert
        expect(scheduleRevalidation.mock.calls).toEqual([
            [{ entityType: 'event', slug: 'fiesta-2026', id: ID.e2026 }]
        ]);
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
            },
            lockEditions: async () => []
        };

        // Act + Assert
        await expect(
            schedulePredecessorRevalidation({ eventId: ID.e2028, reader })
        ).resolves.toBeUndefined();
    });
});
