/**
 * `/auth/me` — `passwordChangeRequired` comes from either password flag (HOS-4431).
 *
 * The `mustChangePassword` column rules; `adminInfo.passwordChangeRequired` is the
 * old copy and still counts during this release.
 */

import { PermissionEnum } from '@repo/schemas';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockFindUser } = vi.hoisted(() => ({ mockFindUser: vi.fn() }));

vi.mock('@repo/db', async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    UserModel: class {
        findById = mockFindUser;
    }
}));
vi.mock('../../../src/utils/business-ownership', () => ({
    probeBusinessOwnership: async () => ({ ownsHostTradeListing: false, ownsPartner: false })
}));

import { handleAuthMe } from '../../../src/routes/auth/me';

const STAFF = {
    id: '11111111-1111-4111-8111-111111111111',
    roles: ['ADMIN'],
    permissions: [PermissionEnum.ACCESS_PANEL_ADMIN]
};

/** Answers `/auth/me` for a staff member whose stored row is `row`. */
const flagFor = async (row: Record<string, unknown>, actor: Record<string, unknown> = STAFF) => {
    mockFindUser.mockResolvedValue(row);
    const context = { get: (key: string) => (key === 'actor' ? actor : undefined) } as never;
    return (await handleAuthMe(context)).passwordChangeRequired;
};

describe('GET /auth/me — passwordChangeRequired (HOS-4431)', () => {
    beforeEach(() => {
        mockFindUser.mockReset();
    });

    it.each([
        ['only the column', { mustChangePassword: true, adminInfo: null }, true],
        [
            'only the old flag',
            { mustChangePassword: false, adminInfo: { passwordChangeRequired: true } },
            true
        ],
        [
            'neither flag',
            { mustChangePassword: false, adminInfo: { passwordChangeRequired: false } },
            false
        ]
    ])('with %s', async (_label, row, expected) => {
        expect(await flagFor(row)).toBe(expected);
    });

    it('stays false for an account without access to the panel', async () => {
        // The web asks these accounts through the 403 of `/protected`.
        const customer = { ...STAFF, roles: ['USER'], permissions: [] };

        expect(await flagFor({ mustChangePassword: true }, customer)).toBe(false);
    });
});
