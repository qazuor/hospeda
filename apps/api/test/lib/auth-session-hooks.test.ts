/**
 * @file auth-session-hooks.test.ts
 * @description Unit tests for the Better Auth `session.create` hooks extracted
 * from `auth.ts` (HOS-2766 T-004). Since T-023 the FIFO cap counts only the
 * sessions of the hook's own surface, and the hook writes `surface` on the row.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

const calls = vi.hoisted(() => ({
    order: [] as string[],
    isUserSoftDeleted: vi.fn(),
    existing: [] as { id: string; createdAt: Date }[],
    deleted: [] as unknown[],
    sessionWhere: [] as unknown[],
    assertAccountClaimed: vi.fn(),
    resumeInterruptedClaim: vi.fn(),
    select: vi.fn(),
    captureServerAnalyticsEvent: vi.fn(),
    roleRows: [] as { role: string }[]
}));

vi.mock('@repo/db', () => {
    return {
        sessions: {
            id: 'id',
            userId: 'userId',
            createdAt: 'createdAt',
            surface: 'surface',
            impersonatedBy: 'by'
        },
        userRole: { role: 'role', userId: 'userId' },
        eq: (...args: unknown[]) => ({ eq: args }),
        and: (...args: unknown[]) => ({ and: args }),
        isNull: (...args: unknown[]) => ({ isNull: args }),
        asc: (...args: unknown[]) => ({ asc: args }),
        getDb: () => ({
            select: (...args: unknown[]) => {
                calls.select(...args);
                const isSessionQuery = 'createdAt' in (args[0] as Record<string, unknown>);
                return {
                    from: () => ({
                        where: (condition: unknown) =>
                            isSessionQuery
                                ? {
                                      orderBy: async () => {
                                          calls.order.push('select-sessions');
                                          calls.sessionWhere.push(condition);
                                          return calls.existing;
                                      }
                                  }
                                : Promise.resolve(calls.roleRows)
                    })
                };
            },
            delete: () => ({
                where: async (condition: unknown) => {
                    calls.order.push('delete-session');
                    calls.deleted.push(condition);
                }
            })
        })
    };
});
vi.mock('../../src/lib/auth-deleted-user-guard', () => ({
    isUserSoftDeleted: (...args: unknown[]) => {
        calls.order.push('deleted-guard');
        return calls.isUserSoftDeleted(...args);
    }
}));
vi.mock('../../src/lib/auth-unclaimed-guard', () => ({
    assertAccountClaimed: (...args: unknown[]) => calls.assertAccountClaimed(...args),
    resumeInterruptedClaim: (...args: unknown[]) => calls.resumeInterruptedClaim(...args)
}));
vi.mock('../../src/lib/analytics-client', () => ({
    captureServerAnalyticsEvent: (...args: unknown[]) => calls.captureServerAnalyticsEvent(...args)
}));

import {
    createSessionCreateBefore,
    MAX_SESSIONS_PER_USER,
    sessionCreateAfter
} from '../../src/lib/auth-session-hooks';

const makeSessions = (count: number) =>
    Array.from({ length: count }, (_, index) => ({
        id: `s-${index}`,
        createdAt: new Date(2026, 0, index + 1)
    }));

describe('createSessionCreateBefore', () => {
    beforeEach(() => {
        calls.order.length = 0;
        calls.deleted.length = 0;
        calls.sessionWhere.length = 0;
        calls.existing = [];
        calls.isUserSoftDeleted.mockReset().mockResolvedValue(false);
    });

    it('refuses a deleted account before touching any session', async () => {
        // Arrange
        calls.isUserSoftDeleted.mockResolvedValue(true);
        calls.existing = makeSessions(MAX_SESSIONS_PER_USER);
        const hook = createSessionCreateBefore({ surface: 'web' });

        // Act
        const result = hook({ userId: 'u-1' }, { path: '/sign-in/email' });

        // Assert
        await expect(result).rejects.toMatchObject({ body: { code: 'ACCOUNT_DELETED' } });
        expect(calls.order).toEqual(['deleted-guard']);
    });

    it('HOS-354 AC-29: refuses an account nobody claimed before touching any session', async () => {
        calls.existing = makeSessions(MAX_SESSIONS_PER_USER);
        calls.assertAccountClaimed.mockRejectedValueOnce(new Error('ACCOUNT_UNCLAIMED'));

        const result = createSessionCreateBefore({ surface: 'web' })({ userId: 'u-1' }, null);

        await expect(result).rejects.toThrow('ACCOUNT_UNCLAIMED');
        expect(calls.assertAccountClaimed).toHaveBeenCalledWith({ userId: 'u-1' });
        expect(calls.order).toEqual(['deleted-guard']);
    });

    it('evicts the oldest session when the user is at the cap', async () => {
        // Arrange
        calls.existing = makeSessions(MAX_SESSIONS_PER_USER);
        const hook = createSessionCreateBefore({ surface: 'web' });

        // Act
        await hook({ userId: 'u-1' }, { path: '/sign-in/email' });

        // Assert
        expect(calls.order).toEqual(['deleted-guard', 'select-sessions', 'delete-session']);
        expect(calls.deleted).toHaveLength(1);
    });

    it('does not evict below the cap', async () => {
        // Arrange
        calls.existing = makeSessions(MAX_SESSIONS_PER_USER - 1);
        const hook = createSessionCreateBefore({ surface: 'web' });

        // Act
        await hook({ userId: 'u-1' }, { path: '/sign-in/email' });

        // Assert
        expect(calls.order).not.toContain('delete-session');
    });

    it.each([
        'web',
        'admin'
    ] as const)('counts only the %s sessions of the user toward the cap (AC-5)', async (surface) => {
        // Arrange
        calls.existing = makeSessions(MAX_SESSIONS_PER_USER);

        // Act
        await createSessionCreateBefore({ surface })({ userId: 'u-1' }, null);

        // Assert
        expect(calls.order).toEqual(['deleted-guard', 'select-sessions', 'delete-session']);
        expect(calls.sessionWhere).toEqual([
            {
                and: [{ eq: ['userId', 'u-1'] }, { eq: ['surface', surface] }, { isNull: ['by'] }]
            }
        ]);
    });

    it('HOS-354: an operator entering the account evicts no session', async () => {
        calls.existing = makeSessions(MAX_SESSIONS_PER_USER);

        await createSessionCreateBefore({ surface: 'web' })(
            { userId: 'u-1', impersonatedBy: 'operator' },
            null
        );

        expect(calls.order).toEqual(['deleted-guard']);
    });

    it('writes authMethod and surface and keeps the original session fields', async () => {
        // Arrange
        const hook = createSessionCreateBefore({ surface: 'web' });

        // Act
        const result = await hook({ userId: 'u-1', token: 't' }, { path: '/sign-in/email' });

        // Assert
        expect(result).toEqual({
            data: { userId: 'u-1', token: 't', authMethod: 'credential', surface: 'web' }
        });
    });

    it('writes the admin surface on a session minted by the admin instance', async () => {
        // Arrange
        const hook = createSessionCreateBefore({ surface: 'admin' });

        // Act
        const result = await hook({ userId: 'u-1' }, { path: '/sign-in/email' });

        // Assert
        expect(result.data.surface).toBe('admin');
    });

    it.each([
        { case: 'shortens an expiry past the limit', hours: 24, expected: 12 },
        { case: 'keeps an expiry inside the limit', hours: 1, expected: 1 }
    ])('HOS-4417: $case', async ({ hours, expected }) => {
        // Arrange
        const hook = createSessionCreateBefore({ surface: 'admin', maxLifetimeSeconds: 43_200 });
        const hour = 60 * 60 * 1000;

        // Act
        const result = await hook(
            { userId: 'u-1', expiresAt: new Date(Date.now() + hours * hour) },
            null
        );

        // Assert
        const left = (result.data.expiresAt.getTime() - Date.now()) / hour;
        expect(left).toBeCloseTo(expected, 2);
    });

    it('overrides a surface already present on the incoming data', async () => {
        // Arrange
        const hook = createSessionCreateBefore({ surface: 'admin' });

        // Act
        const result = await hook({ userId: 'u-1', surface: 'web' }, null);

        // Assert
        expect(result.data.surface).toBe('admin');
    });
});

describe('sessionCreateAfter', () => {
    beforeEach(() => {
        calls.resumeInterruptedClaim.mockClear();
        calls.captureServerAnalyticsEvent.mockReset();
        calls.roleRows = [{ role: 'HOST' }];
    });

    it('captures sign_in_completed with the staff/owner/tourist user type', async () => {
        // Arrange / Act
        await sessionCreateAfter({ userId: 'u-1' }, { path: '/sign-in/email' });

        // Assert
        expect(calls.resumeInterruptedClaim).toHaveBeenCalledExactlyOnceWith({ userId: 'u-1' });
        expect(calls.captureServerAnalyticsEvent).toHaveBeenCalledTimes(1);
        expect(calls.captureServerAnalyticsEvent.mock.calls[0]?.[0]).toMatchObject({
            distinctId: 'u-1',
            properties: { role: 'HOST', user_type: 'owner' }
        });
    });

    it('HOS-354: an operator entering the account is not a sign-in of its owner', async () => {
        await sessionCreateAfter(
            { userId: 'u-1', impersonatedBy: 'operator' },
            { path: '/sign-in/email' }
        );

        expect(calls.captureServerAnalyticsEvent).not.toHaveBeenCalled();
        expect(calls.resumeInterruptedClaim).not.toHaveBeenCalled();
    });

    it('never throws when analytics fails', async () => {
        // Arrange
        calls.captureServerAnalyticsEvent.mockImplementation(() => {
            throw new Error('boom');
        });

        // Act / Assert
        await expect(sessionCreateAfter({ userId: 'u-1' }, null)).resolves.toBeUndefined();
    });
});
