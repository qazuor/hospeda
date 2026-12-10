/**
 * @file auth-session-hooks.test.ts
 * @description Unit tests for the Better Auth `session.create` hooks extracted
 * from `auth.ts` (HOS-2766 T-004). PR 1 is a pure refactor, so the FIFO cap
 * stays blind to the surface: it filters by `userId` only.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

const calls = vi.hoisted(() => ({
    order: [] as string[],
    isUserSoftDeleted: vi.fn(),
    existing: [] as { id: string; createdAt: Date }[],
    deleted: [] as unknown[],
    select: vi.fn(),
    captureServerAnalyticsEvent: vi.fn(),
    roleRows: [] as { role: string }[]
}));

vi.mock('@repo/db', () => {
    return {
        sessions: { id: 'id', userId: 'userId', createdAt: 'createdAt' },
        userRole: { role: 'role', userId: 'userId' },
        eq: (...args: unknown[]) => ({ eq: args }),
        asc: (...args: unknown[]) => ({ asc: args }),
        getDb: () => ({
            select: (...args: unknown[]) => {
                calls.select(...args);
                const isSessionQuery = 'createdAt' in (args[0] as Record<string, unknown>);
                return {
                    from: () => ({
                        where: () =>
                            isSessionQuery
                                ? {
                                      orderBy: async () => {
                                          calls.order.push('select-sessions');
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

    it('stays blind to the surface: the same cap applies whatever surface is configured', async () => {
        // Arrange
        calls.existing = makeSessions(MAX_SESSIONS_PER_USER);

        // Act
        await createSessionCreateBefore({ surface: 'admin' })({ userId: 'u-1' }, null);

        // Assert
        expect(calls.order).toEqual(['deleted-guard', 'select-sessions', 'delete-session']);
    });

    it('writes authMethod and keeps the original session fields', async () => {
        // Arrange
        const hook = createSessionCreateBefore({ surface: 'web' });

        // Act
        const result = await hook({ userId: 'u-1', token: 't' }, { path: '/sign-in/email' });

        // Assert
        expect(result).toEqual({ data: { userId: 'u-1', token: 't', authMethod: 'credential' } });
    });
});

describe('sessionCreateAfter', () => {
    beforeEach(() => {
        calls.captureServerAnalyticsEvent.mockReset();
        calls.roleRows = [{ role: 'HOST' }];
    });

    it('captures sign_in_completed with the staff/owner/tourist user type', async () => {
        // Arrange / Act
        await sessionCreateAfter({ userId: 'u-1' }, { path: '/sign-in/email' });

        // Assert
        expect(calls.captureServerAnalyticsEvent).toHaveBeenCalledTimes(1);
        expect(calls.captureServerAnalyticsEvent.mock.calls[0]?.[0]).toMatchObject({
            distinctId: 'u-1',
            properties: { role: 'HOST', user_type: 'owner' }
        });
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
