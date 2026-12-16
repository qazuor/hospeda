/**
 * @file auth-user-hooks-referral.test.ts
 * @description HOS-3056: `userCreateAfter`, the hook every Better Auth instance
 * shares, hands the new user id and the endpoint context to the referral
 * attribution.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockAttribute, mockGrant, mockCapture, mockSyncNewsletter } = vi.hoisted(() => ({
    mockAttribute: vi.fn(),
    mockGrant: vi.fn(),
    mockCapture: vi.fn(),
    mockSyncNewsletter: vi.fn()
}));

vi.mock('../../src/lib/auth-signup-referral', () => ({ attributeSignupReferral: mockAttribute }));
vi.mock('../../src/lib/auth-signup-baseline-role', () => ({ grantBaselineUserRole: mockGrant }));
vi.mock('../../src/lib/auth-signup-analytics', () => ({ captureSignupCompleted: mockCapture }));
vi.mock('../../src/lib/auth-newsletter', () => ({
    isPartnerSignup: () => true,
    readSignupNewsletter: vi.fn(),
    syncSignupNewsletter: mockSyncNewsletter
}));
vi.mock('@repo/logger', () => ({
    createLogger: () => ({ warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() })
}));
vi.mock('@repo/db', () => {
    const where = vi.fn().mockResolvedValue([]);
    const from = vi.fn().mockReturnValue({ where });
    const select = vi.fn().mockReturnValue({ from });
    return {
        getDb: () => ({ select }),
        conversations: {},
        and: vi.fn(),
        eq: vi.fn(),
        isNull: vi.fn()
    };
});

import { userCreateAfter } from '../../src/lib/auth-user-hooks';

describe('userCreateAfter referral wiring', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockAttribute.mockResolvedValue({ outcome: 'ATTRIBUTED', skipped: null });
    });

    it('calls attributeSignupReferral with the user id and the hook context', async () => {
        const context = {
            path: '/sign-up/email',
            headers: new Headers({ cookie: 'hospeda_ref=AB3K9X2Q' })
        };
        const user = {
            id: '22222222-2222-4222-8222-222222222222',
            email: 'referee@example.test'
        };

        await userCreateAfter(user as never, context as never);

        expect(mockAttribute).toHaveBeenCalledTimes(1);
        expect(mockAttribute).toHaveBeenCalledWith({ userId: user.id, context });
        expect(mockGrant).toHaveBeenCalled();
    });

    it('also passes a null context through (no request)', async () => {
        await userCreateAfter({ id: 'u1', email: 'x@example.test' } as never, null);

        expect(mockAttribute).toHaveBeenCalledWith({ userId: 'u1', context: null });
    });
});
