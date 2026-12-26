// HOS-3539: the coverage loss of a subscription ROW. An agreement payer covers nothing itself (its
// children do, and the propagation records theirs), so it neither reads nor writes; every other
// class behaves exactly as `recordCoverageLossIfUncovered` always did.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { DrizzleClient } from '@repo/db';
import { describe, expect, it, vi } from 'vitest';
import {
    recordCoverageLossForRow,
    recordCoverageLossIfUncovered
} from '../../../../src/services/billing/coverage/coverage-loss';

const USER = '11111111-1111-4111-8111-111111111111';
/** 23:30 of 2026-11-30 in Argentina, already December in UTC. */
const now = new Date('2026-12-01T02:30:00.000Z');
const serviceEnd = new Date('2026-11-30T03:00:00.000Z');

/** A transaction that answers one read per entry of `reads` and keeps every inserted value. */
function fakeTx(reads: readonly (readonly unknown[])[] = [[]]) {
    const pending = [...reads];
    const values = vi.fn((_row: unknown) => ({ onConflictDoUpdate: async () => undefined }));
    const select = vi.fn(() => ({
        from: () => ({ where: async () => pending.shift() ?? [] })
    }));
    const insert = vi.fn(() => ({ values }));
    return { tx: { select, insert } as unknown as DrizzleClient, select, insert, values };
}

/** A live principal of the vertical that keeps covering until `serviceEndsAt`. */
const scheduled = (serviceEndsAt: Date) => ({
    id: '22222222-2222-4222-8222-222222222222',
    payerSubscriptionId: null,
    planVersionId: '33333333-3333-4333-8333-333333333333',
    status: 'CANCEL_SCHEDULED',
    serviceEndsAt,
    createdAt: serviceEnd
});

describe('HOS-3539 recordCoverageLossForRow', () => {
    it.each([null, 'venue'])('an ACUERDO row neither reads nor writes (vertical %s)', async (vertical) => {
        // Arrange
        const { tx, select, insert } = fakeTx();

        // Act
        const result = await recordCoverageLossForRow({
            tx,
            row: { class: 'ACUERDO', userId: USER, vertical },
            now
        });

        // Assert
        expect(result).toEqual({ recorded: false });
        expect(select).not.toHaveBeenCalled();
        expect(insert).not.toHaveBeenCalled();
    });

    it('a principal left uncovered records its loss exactly as recordCoverageLossIfUncovered', async () => {
        // Arrange
        const forRow = fakeTx();
        const direct = fakeTx();

        // Act
        const result = await recordCoverageLossForRow({
            tx: forRow.tx,
            row: { class: 'PRINCIPAL', userId: USER, vertical: 'venue' },
            now
        });
        const expected = await recordCoverageLossIfUncovered({
            tx: direct.tx,
            userId: USER,
            vertical: 'venue',
            lostAt: now,
            clock: { now: () => now }
        });

        // Assert
        expect(result).toEqual({ recorded: true });
        expect(result).toEqual(expected);
        expect(forRow.values.mock.calls).toEqual([
            [{ userId: USER, vertical: 'venue', lostAt: now }]
        ]);
        expect(forRow.values.mock.calls).toEqual(direct.values.mock.calls);
    });

    it('records `lostAt` when the source went off before the write (S12)', async () => {
        // Arrange
        const { tx, values } = fakeTx();

        // Act
        await recordCoverageLossForRow({
            tx,
            row: { class: 'PRINCIPAL', userId: USER, vertical: 'accommodation' },
            now,
            lostAt: serviceEnd
        });

        // Assert
        expect(values).toHaveBeenCalledWith({
            userId: USER,
            vertical: 'accommodation',
            lostAt: serviceEnd
        });
    });

    it('reads the sources left at `now`, or at the clock of the writer when it passes one', async () => {
        // Arrange: the other principal ends one minute after `now`.
        const row = { class: 'PRINCIPAL', userId: USER, vertical: 'venue' };
        const oneMinuteLater = new Date(now.getTime() + 60_000);
        const atNow = fakeTx([[scheduled(oneMinuteLater)], []]);
        const atClock = fakeTx([[scheduled(oneMinuteLater)], []]);

        // Act
        const covered = await recordCoverageLossForRow({ tx: atNow.tx, row, now });
        const uncovered = await recordCoverageLossForRow({
            tx: atClock.tx,
            row,
            now,
            clock: { now: () => oneMinuteLater }
        });

        // Assert
        expect(covered).toEqual({ recorded: false });
        expect(atNow.insert).not.toHaveBeenCalled();
        expect(uncovered).toEqual({ recorded: true });
    });

    it.each(['PRINCIPAL', 'COMPLEMENTO', 'LAPIDA'])(
        'a %s row without a vertical throws and writes nothing',
        async (rowClass) => {
            // Arrange
            const { tx, select, insert } = fakeTx();

            // Act
            const act = recordCoverageLossForRow({
                tx,
                row: { class: rowClass, userId: USER, vertical: null },
                now
            });

            // Assert
            await expect(act).rejects.toMatchObject({
                reason: 'COVERAGE_LOSS_UNKNOWN_VERTICAL',
                message: expect.stringContaining(`${rowClass} subscription without a vertical`)
            });
            expect(select).not.toHaveBeenCalled();
            expect(insert).not.toHaveBeenCalled();
        }
    );

    it.each([
        'subscription/arrears-suspension-write.ts',
        'subscription/suspend-for-chargeback-write.ts',
        'subscription/service-end-s12.ts',
        'subscription/service-end-s12-chargeback.ts',
        'subscription/cancel-direct-subscription.service.ts',
        'subscription/revoke-subscription.service.ts',
        'subscription/decline-first-charge.service.ts',
        'notice/process-provider-notice.service.ts',
        'notice/mirror-cancelled-on-grace.ts'
    ])('%s, which a payer can reach, records the loss by row', (file) => {
        // Arrange
        const source = readFileSync(
            resolve(process.cwd(), 'src/services/billing', file),
            'utf8'
        );

        // Assert
        expect(source.match(/await recordCoverageLossForRow\(/g)).toHaveLength(1);
        expect(source).not.toContain('recordCoverageLossIfUncovered');
    });
});
