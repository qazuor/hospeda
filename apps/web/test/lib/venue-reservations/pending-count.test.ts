/**
 * P-050: the hub counts the venue's pending reservation requests with the same
 * `pendingByDate` the reservations panel reads.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { listReservationDay } = vi.hoisted(() => ({ listReservationDay: vi.fn() }));

vi.mock('@/lib/venue-reservations/reservations-api', () => ({ listReservationDay }));

import { readPendingReservationCount } from '@/lib/venue-reservations/pending-count';

describe('readPendingReservationCount', () => {
    beforeEach(() => {
        listReservationDay.mockReset();
    });

    it('sums the pending requests of every date, forwarding the session cookie', async () => {
        listReservationDay.mockResolvedValue({
            ok: true,
            data: {
                pendingByDate: [
                    { date: '2026-12-28', count: 2 },
                    { date: '2027-01-02', count: 1 }
                ]
            }
        });

        await expect(
            readPendingReservationCount({ venueId: 'v-1', cookieHeader: 'session=1' })
        ).resolves.toBe(3);
        expect(listReservationDay).toHaveBeenCalledWith(
            expect.objectContaining({ venueId: 'v-1', cookieHeader: 'session=1' })
        );
    });

    it('says nothing when the read fails', async () => {
        listReservationDay.mockResolvedValue({ ok: false, error: { status: 500 } });
        await expect(readPendingReservationCount({ venueId: 'v-1' })).resolves.toBe(0);

        listReservationDay.mockRejectedValue(new Error('down'));
        await expect(readPendingReservationCount({ venueId: 'v-1' })).resolves.toBe(0);
    });
});
