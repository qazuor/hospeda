import { describe, expect, it, vi } from 'vitest';

const { mockFind, mockCover, mockOrphaned, mockApply, mockProvider, mockEmit, mockNotice, order } =
    vi.hoisted(() => ({
        mockFind: vi.fn(),
        mockCover: vi.fn(),
        mockOrphaned: vi.fn(),
        mockApply: vi.fn(),
        mockProvider: vi.fn(),
        mockEmit: vi.fn(),
        mockNotice: vi.fn(),
        order: [] as string[]
    }));
const savepoint = { marker: 'savepoint' };
const tx = {
    marker: 'tx',
    transaction: async (work: (client: typeof savepoint) => Promise<unknown>) => work(savepoint)
};
vi.mock('@repo/db', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@repo/db')>()),
    getDb: () => ({
        transaction: async (work: (client: typeof tx) => Promise<unknown>) => {
            const result = await work(tx);
            order.push('commit');
            return result;
        }
    })
}));
vi.mock('../../../../src/services/billing/addon/trial-lapse-pack-candidates', () => ({
    findTrialLapseCandidates: mockFind,
    findTrialLapseCover: mockCover
}));
vi.mock('../../../../src/services/billing/addon/addon-orphanhood', () => ({
    isAddonInstanceOrphaned: mockOrphaned
}));
vi.mock('../../../../src/services/billing/addon/addon-instance-a5', () => ({
    applyA5: mockApply,
    cancelAddonComplementsAtProvider: mockProvider,
    emitAddonCoverageRemoved: mockEmit
}));
vi.mock('../../../../src/services/billing/addon/trial-lapsed-packs-notice', () => ({
    enqueueTrialLapsedPacksNotice: mockNotice
}));

import { cancelPacksOnTrialLapse } from '../../../../src/services/billing/addon/cancel-packs-on-trial-lapse.service';

const USER = '00000000-0000-4000-8000-000000000001';
const NOW = new Date('2026-12-22T12:00:00.000Z');
const candidate = (id: string) => ({ id, scopeType: 'USER', coverVerticals: ['venue'] });
const cancelledAddon = (instanceId: string) => ({
    instanceId,
    ownerId: USER,
    clause: 'ORPHANED',
    coverageVerticals: ['venue'],
    complementSubscriptionId: null,
    providerCancellation: null,
    ending: {}
});
const ports = {
    orphanhood: { addonPolicy: vi.fn(), listing: vi.fn() },
    coverageNotices: { emitCoverageChanged: vi.fn() },
    provider: {},
    clock: { now: () => NOW },
    beforeCancelNotice: { beforeCancel: vi.fn() }
} as never;
const run = () => cancelPacksOnTrialLapse({ userId: USER, vertical: 'venue' }, ports);

function reset() {
    vi.clearAllMocks();
    order.length = 0;
    mockCover.mockResolvedValue(null);
    mockOrphaned.mockResolvedValue(true);
    mockNotice.mockImplementation(async () => {
        order.push('notice');
        return { outcome: 'ENQUEUED' };
    });
    mockEmit.mockImplementation(async (args: { beforeFacts?: () => Promise<void> }) => {
        order.push('coverage');
        await args.beforeFacts?.();
    });
    mockProvider.mockImplementation(async () => {
        order.push('provider');
        return { results: [{ cancelCall: 'SENT' }, { cancelCall: 'FAILED' }] };
    });
    mockApply.mockImplementation(async ({ instanceId }: { instanceId: string }) => ({
        outcome: 'CANCELLED',
        addon: cancelledAddon(instanceId)
    }));
}

describe('cancelPacksOnTrialLapse (HOS-3206)', () => {
    it('cancels every orphaned pack, mails the owner once, then runs the after-commit halves', async () => {
        reset();
        mockFind.mockResolvedValue({ candidates: [candidate('a'), candidate('b')], skipped: 0 });

        const result = await run();

        expect(result).toEqual({
            cancelled: 2,
            kept: 0,
            skipped: 0,
            failed: 0,
            providerFailures: 1
        });
        expect(mockApply).toHaveBeenCalledWith(
            expect.objectContaining({
                clause: 'ORPHANED',
                s21Cause: 'OTHER_CAUSE',
                now: NOW,
                tx: savepoint
            }),
            expect.anything()
        );
        expect(mockNotice).toHaveBeenCalledTimes(1);
        expect(mockNotice).toHaveBeenCalledWith({
            tx,
            ownerId: USER,
            vertical: 'venue',
            instanceIds: ['a', 'b']
        });
        expect(order).toEqual(['notice', 'commit', 'coverage', 'provider']);
    });

    it.each([
        'LIVE_PRINCIPAL',
        'ACTIVE_TRIAL'
    ])('keeps a pack while %s holds it (S1, S2, AC-4) and sends nothing', async (cover) => {
        reset();
        mockFind.mockResolvedValue({ candidates: [candidate('a')], skipped: 0 });
        mockCover.mockResolvedValue(cover);

        const result = await run();

        expect(result).toMatchObject({ cancelled: 0, kept: 1 });
        expect(mockOrphaned).not.toHaveBeenCalled();
        expect(mockApply).not.toHaveBeenCalled();
        expect(mockNotice).not.toHaveBeenCalled();
        expect(mockEmit).not.toHaveBeenCalled();
    });

    it('keeps a pack the orphanhood predicate says is held (a live grant)', async () => {
        reset();
        mockFind.mockResolvedValue({ candidates: [candidate('a')], skipped: 0 });
        mockOrphaned.mockResolvedValue(false);

        expect(await run()).toMatchObject({ cancelled: 0, kept: 1 });
        expect(mockApply).not.toHaveBeenCalled();
    });

    it('a pack that fails rolls back alone: the others are cancelled and the failure is counted', async () => {
        reset();
        mockFind.mockResolvedValue({
            candidates: [candidate('a'), candidate('bad'), candidate('c')],
            skipped: 0
        });
        mockApply.mockImplementation(async ({ instanceId }: { instanceId: string }) => {
            if (instanceId === 'bad') throw new Error('boom');
            return { outcome: 'CANCELLED', addon: cancelledAddon(instanceId) };
        });

        const result = await run();

        expect(result).toMatchObject({ cancelled: 2, failed: 1 });
        expect(mockNotice).toHaveBeenCalledWith(
            expect.objectContaining({ instanceIds: ['a', 'c'] })
        );
    });

    it('skips, counts and logs a pack whose listing was deleted, without failing the rest', async () => {
        reset();
        mockFind.mockResolvedValue({ candidates: [candidate('a'), candidate('gone')], skipped: 1 });
        mockOrphaned.mockImplementation(async ({ instance }: { instance: { id: string } }) => {
            if (instance.id === 'gone') {
                const error = new Error('listing gone');
                error.name = 'ListingNotFoundError';
                throw error;
            }
            return true;
        });

        const result = await run();

        expect(result).toMatchObject({ cancelled: 1, skipped: 2, failed: 0 });
    });

    it('does nothing and sends no mail when the owner holds no pack', async () => {
        reset();
        mockFind.mockResolvedValue({ candidates: [], skipped: 0 });

        expect(await run()).toEqual({
            cancelled: 0,
            kept: 0,
            skipped: 0,
            failed: 0,
            providerFailures: 0
        });
        expect(mockNotice).not.toHaveBeenCalled();
        expect(mockProvider).not.toHaveBeenCalled();
    });

    it('never enters the refund flow: it asks A5 for OTHER_CAUSE, never REVOCATION', async () => {
        reset();
        mockFind.mockResolvedValue({ candidates: [candidate('a')], skipped: 0 });

        await run();

        expect(mockApply.mock.calls[0]?.[0].s21Cause).toBe('OTHER_CAUSE');
    });

    it('rejects an input that is not a vertical', async () => {
        reset();
        await expect(
            cancelPacksOnTrialLapse({ userId: USER, vertical: 'nope' }, ports)
        ).rejects.toThrow();
    });
});
