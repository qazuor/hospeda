/**
 * HOS-3206 S3: for an `ADDON_CANCELLED` notice whose complement belongs to a pack cancelled by a
 * lapsed trial, the localized trial-lapse mail stands in for the generic one: the adapter answers
 * its delivery state, enqueues nothing and never reads the database itself.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockReplacement, mockGetDb, mockEnqueue } = vi.hoisted(() => ({
    mockReplacement: vi.fn(),
    mockGetDb: vi.fn(),
    mockEnqueue: vi.fn()
}));
vi.mock('@repo/db', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@repo/db')>()),
    getDb: mockGetDb,
    emailOutboxModel: { enqueue: mockEnqueue }
}));
vi.mock('@repo/service-core', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@repo/service-core')>()),
    readTrialLapseNoticeForComplement: mockReplacement
}));

import {
    beforeCancelNotice,
    beforeCancelNoticeStatus
} from '../../../src/routes/billing-subscription/before-cancel-notice';

const input = {
    subscriptionId: '00000000-0000-4000-8000-0000000000c1',
    userId: '00000000-0000-4000-8000-0000000000a1',
    kind: 'ADDON_CANCELLED' as const
};

beforeEach(() => {
    vi.clearAllMocks();
    mockGetDb.mockImplementation(() => {
        throw new Error('the database must not be read for a replaced notice');
    });
});

describe('before-cancel notice for a pack cancelled by a lapsed trial (HOS-3206 S3)', () => {
    it.each([
        'SENT',
        'NOT_YET_SENT',
        'DELIVERY_EXHAUSTED',
        'NO_RECIPIENT'
    ] as const)('answers %s from the trial-lapse mail and enqueues no generic notice', async (status) => {
        mockReplacement.mockResolvedValue({ status, settledAgeMs: 10 });

        await expect(beforeCancelNotice.beforeCancel(input)).resolves.toBe(status);

        expect(mockEnqueue).not.toHaveBeenCalled();
        expect(mockReplacement).toHaveBeenCalledWith({
            complementSubscriptionId: input.subscriptionId
        });
    });

    it('maps the trial-lapse mail onto the sweep status reader', async () => {
        mockReplacement.mockResolvedValue({ status: 'NOT_YET_SENT', settledAgeMs: 5 });
        await expect(beforeCancelNoticeStatus.read(input)).resolves.toEqual({
            state: 'PENDING',
            settledAgeMs: 5
        });
        mockReplacement.mockResolvedValue({ status: 'SENT', settledAgeMs: 7 });
        await expect(beforeCancelNoticeStatus.read(input)).resolves.toEqual({
            state: 'SENT',
            settledAgeMs: 7
        });
        mockReplacement.mockResolvedValue({ status: 'DELIVERY_EXHAUSTED', settledAgeMs: 9 });
        await expect(beforeCancelNoticeStatus.read(input)).resolves.toEqual({
            state: 'UNDELIVERABLE',
            settledAgeMs: 9
        });
    });

    it('does not ask about the replacement for any other kind of notice', async () => {
        mockGetDb.mockImplementation(() => {
            throw new Error('stop');
        });
        await expect(
            beforeCancelNotice.beforeCancel({ ...input, kind: 'REVOCATION' })
        ).rejects.toThrow('stop');
        expect(mockReplacement).not.toHaveBeenCalled();
    });
});
