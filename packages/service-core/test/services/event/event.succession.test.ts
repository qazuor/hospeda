import type { DrizzleClient } from '@repo/db';
import {
    EVENT_SUCCESSION_MAX_DEPTH,
    EventSuccessionErrorReason,
    ServiceErrorCode,
    VisibilityEnum
} from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import {
    lockSuccessionNeighbourhood,
    validateSuccessionLink
} from '../../../src/services/event/event.succession';
import { checkCreateSuccession } from '../../../src/services/event/event.succession-write';
import { captureError, chain, chainId, edition, ID, makeReader } from './succession-fixtures';

/** The lock only forwards `tx` to the reader; the fake reader ignores it. */
const tx = {} as DrizzleClient;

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

    it('fails closed on a pre-existing loop that does not involve the event', async () => {
        // Arrange: 2028 <-> 2029 is already corrupt; the walk cannot prove the link safe.
        const { reader } = makeReader([
            edition(ID.e2027, null),
            edition(ID.e2028, ID.e2029),
            edition(ID.e2029, ID.e2028)
        ]);

        // Act
        const error = await captureError(
            validateSuccessionLink({ eventId: ID.e2027, successorId: ID.e2028, reader })
        );

        // Assert
        expect(error.code).toBe(ServiceErrorCode.VALIDATION_ERROR);
        expect(error.reason).toBe(EventSuccessionErrorReason.CYCLE);
    });
});

describe('validateSuccessionLink depth cap (HOS-3086)', () => {
    const fresh = '00000000-0000-4000-9000-000000000001';

    it('accepts a link that makes the chain exactly MAX_DEPTH links long', async () => {
        // Arrange: the successor heads a chain of MAX-1 links; the new hop makes MAX.
        const { reader } = makeReader([
            edition(fresh, null),
            ...chain(EVENT_SUCCESSION_MAX_DEPTH - 1)
        ]);

        // Act + Assert
        await expect(
            validateSuccessionLink({ eventId: fresh, successorId: chainId(0), reader })
        ).resolves.toBeUndefined();
    });

    it('refuses, with a typed 400, a link one past the cap ahead of the event', async () => {
        // Arrange: the successor heads a chain of MAX links; the new hop makes MAX+1.
        const { reader } = makeReader([edition(fresh, null), ...chain(EVENT_SUCCESSION_MAX_DEPTH)]);

        // Act
        const error = await captureError(
            validateSuccessionLink({ eventId: fresh, successorId: chainId(0), reader })
        );

        // Assert
        expect(error.code).toBe(ServiceErrorCode.VALIDATION_ERROR);
        expect(error.reason).toBe(EventSuccessionErrorReason.TOO_DEEP);
    });

    it('refuses a successor chain the walk cannot even finish within the cap', async () => {
        // Arrange
        const { reader } = makeReader([
            edition(fresh, null),
            ...chain(EVENT_SUCCESSION_MAX_DEPTH + 5)
        ]);

        // Act
        const error = await captureError(
            validateSuccessionLink({ eventId: fresh, successorId: chainId(0), reader })
        );

        // Assert
        expect(error.reason).toBe(EventSuccessionErrorReason.TOO_DEEP);
    });

    it('counts the predecessors too: the tail of a MAX-1 chain may link once more', async () => {
        // Arrange
        const tail = chainId(EVENT_SUCCESSION_MAX_DEPTH - 1);
        const { reader } = makeReader([
            ...chain(EVENT_SUCCESSION_MAX_DEPTH - 1),
            edition(fresh, null)
        ]);

        // Act + Assert
        await expect(
            validateSuccessionLink({ eventId: tail, successorId: fresh, reader })
        ).resolves.toBeUndefined();
    });

    it('refuses the tail of a MAX chain linking one more edition', async () => {
        // Arrange
        const tail = chainId(EVENT_SUCCESSION_MAX_DEPTH);
        const { reader } = makeReader([...chain(EVENT_SUCCESSION_MAX_DEPTH), edition(fresh, null)]);

        // Act
        const error = await captureError(
            validateSuccessionLink({ eventId: tail, successorId: fresh, reader })
        );

        // Assert
        expect(error.reason).toBe(EventSuccessionErrorReason.TOO_DEEP);
    });

    it('checks only the successor chain on create (no event id)', async () => {
        // Arrange
        const { reader, calls } = makeReader(chain(EVENT_SUCCESSION_MAX_DEPTH - 1));

        // Act
        await validateSuccessionLink({ successorId: chainId(0), reader });

        // Assert
        expect(calls.findPredecessors).toBe(0);
    });
});

describe('lockSuccessionNeighbourhood (HOS-3086)', () => {
    it('locks the event, the successor chain and the predecessors, in id order', async () => {
        // Arrange: 2026 -> 2027 (being linked) ; 2028 -> 2029.
        const { reader, locked } = makeReader([
            edition(ID.e2026, ID.e2027),
            edition(ID.e2027, null),
            edition(ID.e2028, ID.e2029),
            edition(ID.e2029, null)
        ]);

        // Act
        await lockSuccessionNeighbourhood({
            eventId: ID.e2027,
            successorId: ID.e2028,
            reader,
            tx
        });

        // Assert: one round locked everything, sorted ascending; the next found nothing new.
        expect(locked).toEqual([[ID.e2026, ID.e2027, ID.e2028, ID.e2029]]);
    });

    it('never locks the same row twice', async () => {
        // Arrange
        const { reader, locked } = makeReader([edition(ID.e2027, null), edition(ID.e2028, null)]);

        // Act
        await lockSuccessionNeighbourhood({
            eventId: ID.e2027,
            successorId: ID.e2028,
            reader,
            tx
        });

        // Assert
        expect(locked.flat()).toEqual([ID.e2027, ID.e2028]);
    });

    it('on create (no event yet) locks only the successor chain and reads no predecessors', async () => {
        // Arrange: 2026 -> 2027 is someone else's link; the new row names 2028 -> 2029.
        const { reader, locked, calls } = makeReader([
            edition(ID.e2026, ID.e2027),
            edition(ID.e2027, null),
            edition(ID.e2028, ID.e2029),
            edition(ID.e2029, null)
        ]);

        // Act
        await lockSuccessionNeighbourhood({ successorId: ID.e2028, reader, tx });

        // Assert
        expect(locked).toEqual([[ID.e2028, ID.e2029]]);
        expect(calls.findPredecessors).toBe(0);
    });
});

describe('checkCreateSuccession (HOS-3086)', () => {
    it('locks the successor chain inside the create transaction before validating', async () => {
        // Arrange
        const { reader, locked } = makeReader([
            edition(ID.e2028, ID.e2029),
            edition(ID.e2029, null)
        ]);

        // Act
        await checkCreateSuccession({ successorId: ID.e2028, reader, tx });

        // Assert
        expect(locked).toEqual([[ID.e2028, ID.e2029]]);
    });

    it('still refuses a chain over the cap', async () => {
        // Arrange: the successor already heads MAX links, so a new head makes MAX+1.
        const { reader } = makeReader(chain(EVENT_SUCCESSION_MAX_DEPTH));

        // Act
        const error = await captureError(
            checkCreateSuccession({ successorId: chainId(0), reader, tx })
        );

        // Assert
        expect(error.reason).toBe(EventSuccessionErrorReason.TOO_DEEP);
    });
});
