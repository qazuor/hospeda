import { describe, expect, it, vi } from 'vitest';

const { mockFind, mockOrphaned, mockApply, mockProvider, mockEmit, mockNotice, order } = vi.hoisted(
    () => ({
        mockFind: vi.fn(),
        mockOrphaned: vi.fn(),
        mockApply: vi.fn(),
        mockProvider: vi.fn(),
        mockEmit: vi.fn(),
        mockNotice: vi.fn(),
        order: [] as string[]
    })
);
const tx = { marker: 'tx' };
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
vi.mock('../../../../src/services/billing/addon/addon-orphanhood', () => ({
    findOrphanhoodCandidates: mockFind,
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
const candidate = (id: string) => ({ id, scopeType: 'USER' });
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

function reset() {
    vi.clearAllMocks();
    order.length = 0;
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
        return { results: [] };
    });
}

describe('cancelPacksOnTrialLapse (HOS-3206)', () => {
    it('cancels every orphaned pack, mails the owner once, then runs the after-commit halves', async () => {
        reset();
        mockFind.mockResolvedValue({ candidates: [candidate('a'), candidate('b')] });
        mockOrphaned.mockResolvedValue(true);
        mockApply.mockImplementation(async ({ instanceId }: { instanceId: string }) => ({
            outcome: 'CANCELLED',
            addon: cancelledAddon(instanceId)
        }));

        const result = await cancelPacksOnTrialLapse({ userId: USER, vertical: 'venue' }, ports);

        expect(result).toEqual({ cancelled: 2, kept: 0 });
        expect(mockApply).toHaveBeenCalledTimes(2);
        expect(mockApply).toHaveBeenCalledWith(
            expect.objectContaining({ clause: 'ORPHANED', s21Cause: 'OTHER_CAUSE', now: NOW }),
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

    it('keeps the packs when a plan holds them (the orphanhood predicate says no)', async () => {
        reset();
        mockFind.mockResolvedValue({ candidates: [candidate('a')] });
        mockOrphaned.mockResolvedValue(false);

        const result = await cancelPacksOnTrialLapse({ userId: USER, vertical: 'venue' }, ports);

        expect(result).toEqual({ cancelled: 0, kept: 1 });
        expect(mockApply).not.toHaveBeenCalled();
        expect(mockNotice).not.toHaveBeenCalled();
        expect(mockEmit).not.toHaveBeenCalled();
    });

    it('does nothing and sends no mail when the owner holds no pack', async () => {
        reset();
        mockFind.mockResolvedValue({ candidates: [] });

        const result = await cancelPacksOnTrialLapse({ userId: USER, vertical: 'venue' }, ports);

        expect(result).toEqual({ cancelled: 0, kept: 0 });
        expect(mockNotice).not.toHaveBeenCalled();
        expect(mockProvider).not.toHaveBeenCalled();
    });

    it('never enters the refund flow: it asks A5 for OTHER_CAUSE, never REVOCATION', async () => {
        reset();
        mockFind.mockResolvedValue({ candidates: [candidate('a')] });
        mockOrphaned.mockResolvedValue(true);
        mockApply.mockResolvedValue({ outcome: 'CANCELLED', addon: cancelledAddon('a') });

        await cancelPacksOnTrialLapse({ userId: USER, vertical: 'venue' }, ports);

        expect(mockApply.mock.calls[0]?.[0].s21Cause).toBe('OTHER_CAUSE');
    });

    it('rejects an input that is not a vertical', async () => {
        reset();
        await expect(
            cancelPacksOnTrialLapse({ userId: USER, vertical: 'nope' }, ports)
        ).rejects.toThrow();
    });
});
