import { describe, expect, it, vi } from 'vitest';

const { mockEnqueue, mockLocale } = vi.hoisted(() => ({
    mockEnqueue: vi.fn(),
    mockLocale: vi.fn()
}));
vi.mock('@repo/db', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@repo/db')>()),
    emailOutboxModel: { enqueue: mockEnqueue },
    partnerApplicationModel: { readAccountLocaleByEmail: mockLocale }
}));

import {
    enqueueTrialLapsedPacksNotice,
    TRIAL_LAPSED_PACKS_TEMPLATE
} from '../../../../src/services/billing/addon/trial-lapsed-packs-notice';

const OWNER = '00000000-0000-4000-8000-000000000001';
const A = '00000000-0000-4000-8000-0000000000a1';
const B = '00000000-0000-4000-8000-0000000000b2';

function txReturning(...results: unknown[][]) {
    const queue = [...results];
    const chain = () => {
        const rows = queue.shift() ?? [];
        const node: Promise<unknown[]> & Record<string, unknown> = Object.assign(
            Promise.resolve(rows),
            {} as Record<string, unknown>
        );
        for (const method of ['from', 'innerJoin', 'where', 'limit']) node[method] = () => node;
        return node;
    };
    return { select: () => chain() } as never;
}

describe('enqueueTrialLapsedPacksNotice (HOS-3206)', () => {
    it('enqueues one localized mail naming the cancelled packs', async () => {
        mockEnqueue.mockResolvedValue({ enqueued: true });
        mockLocale.mockResolvedValue('pt');
        const tx = txReturning(
            [{ email: 'owner@example.com' }],
            [
                { addonInstanceId: B, addonSlug: 'extra-events-5', addonName: 'Pack +5 eventos' },
                { addonInstanceId: A, addonSlug: 'boost', addonName: 'Boost' }
            ]
        );

        const result = await enqueueTrialLapsedPacksNotice({
            tx,
            ownerId: OWNER,
            vertical: 'venue',
            instanceIds: [B, A]
        });

        expect(result).toEqual({ outcome: 'ENQUEUED' });
        const [entry] = mockEnqueue.mock.calls[0] ?? [];
        expect(entry).toMatchObject({
            recipientUserId: OWNER,
            recipientEmail: 'owner@example.com',
            template: TRIAL_LAPSED_PACKS_TEMPLATE,
            payload: { locale: 'pt', vertical: 'venue' }
        });
        expect(entry.payload.packs).toHaveLength(2);
        // The key is anchored on the smallest instance id, so a replay converges on one row.
        expect(entry.dedupKey).toContain(A);
    });

    it('sends nothing when no instance was cancelled', async () => {
        const result = await enqueueTrialLapsedPacksNotice({
            tx: txReturning(),
            ownerId: OWNER,
            vertical: 'venue',
            instanceIds: []
        });
        expect(result).toEqual({ outcome: 'NOTHING_TO_REPORT' });
    });

    it('skips, without throwing, an owner with no email', async () => {
        mockEnqueue.mockClear();
        const result = await enqueueTrialLapsedPacksNotice({
            tx: txReturning([{ email: null }]),
            ownerId: OWNER,
            vertical: 'venue',
            instanceIds: [A]
        });
        expect(result).toEqual({ outcome: 'NO_RECIPIENT' });
        expect(mockEnqueue).not.toHaveBeenCalled();
    });
});
