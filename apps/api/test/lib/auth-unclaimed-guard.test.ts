/**
 * HOS-354 §6.7, AC-29: an account nobody claimed opens only through its claim link.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({ isUnclaimed: vi.fn(), hasPendingPublication: vi.fn() }));
const services = vi.hoisted(() => ({
    resendClaimLink: vi.fn(),
    resumeClaimPublication: vi.fn()
}));
vi.mock('@repo/db', () => ({ accountClaimModel: db }));
vi.mock('../../src/services/account-claim/client-account.service', () => ({
    resendClaimLink: services.resendClaimLink
}));
vi.mock('../../src/services/account-claim/account-claim-publication', () => ({
    resumeClaimPublication: services.resumeClaimPublication
}));

import {
    accountCreateBefore,
    assertAccountClaimed,
    resumeInterruptedClaim,
    sendClaimLinkInstead
} from '../../src/lib/auth-unclaimed-guard';

const USER = { userId: 'u-1' };

beforeEach(() => {
    vi.clearAllMocks();
    db.isUnclaimed.mockResolvedValue(false);
    db.hasPendingPublication.mockResolvedValue(false);
    services.resendClaimLink.mockResolvedValue(true);
});

describe('an ordinary account', () => {
    it('signs in, stores credentials and receives its own mails', async () => {
        await expect(assertAccountClaimed(USER)).resolves.toBeUndefined();
        await expect(accountCreateBefore(USER)).resolves.toBeUndefined();
        await expect(sendClaimLinkInstead(USER)).resolves.toBe(false);
        expect(services.resendClaimLink).not.toHaveBeenCalled();
    });
});

describe('an account nobody claimed', () => {
    beforeEach(() => {
        db.isUnclaimed.mockResolvedValue(true);
    });

    it('opens no session', async () => {
        await expect(assertAccountClaimed(USER)).rejects.toMatchObject({
            body: { code: 'ACCOUNT_UNCLAIMED' }
        });
    });

    it('stores no password nor provider, and sends the claim link', async () => {
        await expect(accountCreateBefore(USER)).rejects.toMatchObject({
            body: { code: 'ACCOUNT_UNCLAIMED' }
        });
        expect(services.resendClaimLink).toHaveBeenCalledExactlyOnceWith(USER);
    });

    it('stays closed when its state cannot be read', async () => {
        db.isUnclaimed.mockRejectedValue(new Error('connection reset'));

        await expect(assertAccountClaimed(USER)).rejects.toThrow('connection reset');
        await expect(accountCreateBefore(USER)).rejects.toThrow('connection reset');
    });
});

describe('a claim interrupted before publishing', () => {
    it('is completed on the next sign-in, and only when something is pending', async () => {
        await resumeInterruptedClaim(USER);
        expect(services.resumeClaimPublication).not.toHaveBeenCalled();

        db.hasPendingPublication.mockResolvedValue(true);
        await resumeInterruptedClaim(USER);
        expect(services.resumeClaimPublication).toHaveBeenCalledExactlyOnceWith(USER);
    });

    it('never stops a sign-in', async () => {
        db.hasPendingPublication.mockRejectedValue(new Error('connection reset'));

        await expect(resumeInterruptedClaim(USER)).resolves.toBeUndefined();
    });
});
