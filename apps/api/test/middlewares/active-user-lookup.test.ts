import { getDb } from '@repo/db';
import { describe, expect, it, vi } from 'vitest';
import { findActiveUserForActor } from '../../src/middlewares/active-user-lookup';

/**
 * HOS-2185 H1: the account-state check shared by the MCP bearer middleware and
 * the WhatsApp assistant. `getDb` is the global `@repo/db` mock.
 */

const USER_ID = '43a7b0fb-bde8-4109-a553-1134f2f917fd';
const LIVE_ROW = {
    id: USER_ID,
    name: 'Ana',
    email: 'ana@test.dev',
    image: null,
    emailVerified: true,
    mustChangePassword: false,
    deletedAt: null,
    banned: false,
    banExpires: null
};

function givenRows(rows: readonly Record<string, unknown>[]): void {
    const limit = vi.fn().mockResolvedValue(rows);
    const where = vi.fn().mockReturnValue({ limit });
    const from = vi.fn().mockReturnValue({ where });
    const select = vi.fn().mockReturnValue({ from });
    vi.mocked(getDb).mockReturnValueOnce({ select } as unknown as ReturnType<typeof getDb>);
}

describe('findActiveUserForActor', () => {
    it('should return the actor source fields of a live account', async () => {
        givenRows([LIVE_ROW]);
        expect(await findActiveUserForActor({ userId: USER_ID })).toEqual({
            id: USER_ID,
            name: 'Ana',
            email: 'ana@test.dev',
            image: null,
            emailVerified: true,
            mustChangePassword: false
        });
    });

    it('should refuse a missing account', async () => {
        givenRows([]);
        expect(await findActiveUserForActor({ userId: USER_ID })).toBeNull();
    });

    it('should refuse a soft-deleted account', async () => {
        givenRows([{ ...LIVE_ROW, deletedAt: new Date('2026-11-01T00:00:00Z') }]);
        expect(await findActiveUserForActor({ userId: USER_ID })).toBeNull();
    });

    it('should refuse an account under an active ban, with or without an expiry', async () => {
        givenRows([{ ...LIVE_ROW, banned: true, banExpires: null }]);
        expect(await findActiveUserForActor({ userId: USER_ID })).toBeNull();
        givenRows([{ ...LIVE_ROW, banned: true, banExpires: new Date(Date.now() + 60_000) }]);
        expect(await findActiveUserForActor({ userId: USER_ID })).toBeNull();
    });

    it('should accept an account whose ban has expired', async () => {
        givenRows([{ ...LIVE_ROW, banned: true, banExpires: new Date(Date.now() - 60_000) }]);
        expect(await findActiveUserForActor({ userId: USER_ID })).not.toBeNull();
    });
});
