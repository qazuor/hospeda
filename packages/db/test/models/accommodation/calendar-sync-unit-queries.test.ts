/**
 * The retry of a first connect that meets the index that predates the units (HOS-4084).
 *
 * Two simultaneous connects can collide on the OLD index alone, in a window too short to
 * force against a real database, so the refusal is simulated here. The integration test
 * covers what PostgreSQL does when the second connect has to wait for the first.
 */
import { OccupancySourceEnum } from '@repo/schemas';
import { describe, expect, it, vi } from 'vitest';
import { upsertConnectionByScope } from '../../../src/models/accommodation/calendar-sync-unit-queries.ts';
import type { DrizzleClient } from '../../../src/types.ts';

const LEGACY = 'accommodationCalendarSync_accommodationId_provider_uq';

/** What drizzle throws: the PostgreSQL error travels as the cause. */
const refusedBy = (constraint: string) =>
    new Error('Failed query', {
        cause: Object.assign(new Error('duplicate key'), { code: '23505', constraint })
    });

/** A client whose `INSERT ... RETURNING` answers with `returning`. */
const clientOf = (returning: () => Promise<unknown[]>): DrizzleClient =>
    ({
        insert: () => ({ values: () => ({ onConflictDoUpdate: () => ({ returning }) }) })
    }) as unknown as DrizzleClient;

const connectionOf = (unitId: string | null) => ({
    accommodationId: 'listing-1',
    unitId,
    provider: OccupancySourceEnum.GOOGLE_CALENDAR,
    accessTokenCiphertext: 'access',
    accessTokenIv: 'iv',
    accessTokenAuthTag: 'tag',
    createdById: 'host-1'
});

describe('upsertConnectionByScope against the old index (HOS-4084)', () => {
    it('retries a common listing once and returns the stored row', async () => {
        const returning = vi
            .fn()
            .mockRejectedValueOnce(refusedBy(LEGACY))
            .mockResolvedValueOnce([{ id: 'conn-1' }]);

        const row = await upsertConnectionByScope({
            db: clientOf(returning),
            connection: connectionOf(null)
        });

        expect(row).toEqual({ id: 'conn-1' });
        expect(returning).toHaveBeenCalledTimes(2);
    });

    it('makes the first attempt in a savepoint when the caller has a transaction', async () => {
        const inSavepoint = vi.fn().mockRejectedValue(refusedBy(LEGACY));
        const outside = vi.fn().mockResolvedValue([{ id: 'conn-1' }]);
        const tx = Object.assign(clientOf(outside), {
            transaction: (run: (client: DrizzleClient) => unknown) => run(clientOf(inSavepoint))
        }) as unknown as DrizzleClient;

        const row = await upsertConnectionByScope({ db: tx, tx, connection: connectionOf(null) });

        expect(row).toEqual({ id: 'conn-1' });
        expect(inSavepoint).toHaveBeenCalledTimes(1);
        expect(outside).toHaveBeenCalledTimes(1);
    });

    it.each([
        ['a unit, which the old index forbids', 'unit-1', LEGACY],
        ['another constraint', null, 'some_other_uq']
    ])('does not retry %s', async (_label, unitId, constraint) => {
        const returning = vi.fn().mockRejectedValue(refusedBy(constraint));

        await expect(
            upsertConnectionByScope({
                db: clientOf(returning),
                connection: connectionOf(unitId)
            })
        ).rejects.toThrow('Failed query');
        expect(returning).toHaveBeenCalledTimes(1);
    });
});
