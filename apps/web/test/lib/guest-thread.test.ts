/** @module test/lib/guest-thread (HOS-2779) */
import { describe, expect, it } from 'vitest';
import { formatGuestThreadDate, shouldShowOwnerReadReceipt } from '../../src/lib/guest-thread';

describe('formatGuestThreadDate', () => {
    it('prints Argentina time even when the process runs in UTC', () => {
        const out = formatGuestThreadDate({ iso: '2026-12-04T19:02:00Z', locale: 'es' });
        expect(out).toMatch(/04:02/);
        expect(out).not.toMatch(/07:02/);
    });

    it('returns the input when it is not a date', () => {
        expect(formatGuestThreadDate({ iso: 'nope', locale: 'es' })).toBe('nope');
    });
});

describe('shouldShowOwnerReadReceipt', () => {
    const guestMsg = { senderType: 'GUEST', createdAt: '2026-12-04T10:00:00Z' };
    const ownerMsg = { senderType: 'OWNER', createdAt: '2026-12-04T11:00:00Z' };

    it("shows when the host read the guest's newest message", () => {
        expect(
            shouldShowOwnerReadReceipt({
                messages: [guestMsg],
                lastReadAtByOwner: '2026-12-04T10:30:00Z'
            })
        ).toBe(true);
    });

    it("hides it under the host's own reply", () => {
        expect(
            shouldShowOwnerReadReceipt({
                messages: [guestMsg, ownerMsg],
                lastReadAtByOwner: '2026-12-04T12:00:00Z'
            })
        ).toBe(false);
    });

    it('hides it when the host has not read the guest message yet', () => {
        expect(
            shouldShowOwnerReadReceipt({
                messages: [guestMsg],
                lastReadAtByOwner: '2026-12-04T09:00:00Z'
            })
        ).toBe(false);
    });

    it('hides it on an older-messages page, whose last guest message is historical', () => {
        expect(
            shouldShowOwnerReadReceipt({
                messages: [guestMsg],
                lastReadAtByOwner: '2026-12-04T10:30:00Z',
                isLatestPage: false
            })
        ).toBe(false);
    });

    it('hides it when the host never read', () => {
        expect(shouldShowOwnerReadReceipt({ messages: [guestMsg], lastReadAtByOwner: null })).toBe(
            false
        );
    });
});
