import type { EnqueueEmailInput, EnqueueEmailResult } from '@repo/db';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// The app's setup mocks @repo/db wholesale; the key builder and model are pure/injected here.
vi.mock('@repo/db', async () => vi.importActual('@repo/db'));

const { warn, info } = vi.hoisted(() => ({ warn: vi.fn(), info: vi.fn() }));
vi.mock('../../../src/utils/logger.js', () => ({
    apiLogger: { warn, info, error: vi.fn(), debug: vi.fn() }
}));

import { enqueueOwnerAiQuotaThresholdNotice } from '../../../src/services/ai-quota-threshold/ai-quota-threshold-notice.js';

const OWNER = '11111111-1111-4111-8111-111111111111';
const NOW = new Date('2026-11-15T15:00:00.000Z');

/** An outbox double that honours the unique dedup key like the real table. */
function fakeOutbox() {
    const rows = new Map<string, EnqueueEmailInput>();
    return {
        rows,
        enqueue: vi.fn(async (mail: EnqueueEmailInput): Promise<EnqueueEmailResult> => {
            if (rows.has(mail.dedupKey)) return { enqueued: false, row: null };
            rows.set(mail.dedupKey, mail);
            return { enqueued: true, row: {} as never };
        })
    };
}

function run(
    over: {
        used?: number;
        limit?: number;
        vertical?: 'accommodation' | 'venue' | 'experience';
        now?: Date;
        email?: string | null;
    },
    outbox: ReturnType<typeof fakeOutbox>
) {
    return enqueueOwnerAiQuotaThresholdNotice(
        {
            ownerId: OWNER,
            vertical: over.vertical ?? 'accommodation',
            feature: 'chat',
            limit: over.limit ?? 50,
            now: over.now ?? NOW
        },
        {
            count: async () => over.used ?? 0,
            recipient: async () => (over.email === undefined ? 'owner@example.com' : over.email),
            enqueue: outbox.enqueue
        }
    );
}

describe('enqueueOwnerAiQuotaThresholdNotice', () => {
    beforeEach(() => vi.clearAllMocks());

    it('enqueues one 80 row with the exact payload at 40/50 (AC-6.1)', async () => {
        const outbox = fakeOutbox();
        const result = await run({ used: 40 }, outbox);
        expect(result).toEqual({ status: 'ENQUEUED' });
        expect(outbox.enqueue).toHaveBeenCalledTimes(1);
        const mail = outbox.enqueue.mock.calls[0]![0];
        expect(mail).toMatchObject({
            recipientUserId: OWNER,
            recipientEmail: 'owner@example.com',
            template: 'ai_chat_quota_threshold',
            payload: {
                vertical: 'accommodation',
                threshold: 80,
                used: 40,
                limit: 50,
                resetsAt: '2026-12-01T03:00:00.000Z',
                monthLabel: '2026-11-01'
            },
            dedupKey: `${OWNER}|ai_chat_quota_threshold|aiquota:accommodation:80-50:2026-11-01`
        });
    });

    it('enqueues the 100 row at 50/50 (AC-6.3)', async () => {
        const outbox = fakeOutbox();
        await run({ used: 50 }, outbox);
        expect(outbox.enqueue.mock.calls[0]![0].payload).toMatchObject({
            threshold: 100,
            used: 50
        });
    });

    it('does nothing below 80% (NONE)', async () => {
        const outbox = fakeOutbox();
        expect(await run({ used: 39 }, outbox)).toEqual({ status: 'NONE' });
        expect(outbox.enqueue).not.toHaveBeenCalled();
    });

    it('jumping from 39 straight to 50 enqueues only the 100 row (AC-6.3)', async () => {
        const outbox = fakeOutbox();
        await run({ used: 39 }, outbox);
        await run({ used: 50 }, outbox);
        expect(
            [...outbox.rows.values()].map((m) => (m.payload as { threshold: number }).threshold)
        ).toEqual([100]);
    });

    it.each([
        ['an unlimited limit', 2147483647],
        ['a limit of 0', 0]
    ])('never enqueues for %s (AC-6.6)', async (_name, limit) => {
        const outbox = fakeOutbox();
        expect(await run({ used: 1000, limit }, outbox)).toEqual({ status: 'NONE' });
        expect(outbox.enqueue).not.toHaveBeenCalled();
    });

    it('a second call at the same count is DUPLICATE (AC-6.2)', async () => {
        const outbox = fakeOutbox();
        await run({ used: 40 }, outbox);
        expect(await run({ used: 42 }, outbox)).toEqual({ status: 'DUPLICATE' });
        expect(outbox.rows.size).toBe(1);
        expect(info).toHaveBeenCalledWith(expect.anything(), 'ai-quota-threshold: duplicate');
    });

    it('a new month re-enqueues the 80 row (AC-6.4)', async () => {
        const outbox = fakeOutbox();
        await run({ used: 40 }, outbox);
        const next = await run({ used: 40, now: new Date('2026-12-02T15:00:00.000Z') }, outbox);
        expect(next).toEqual({ status: 'ENQUEUED' });
        expect(outbox.rows.size).toBe(2);
    });

    it('uses the Argentina month: 02:30Z on 1 December is still November', async () => {
        const outbox = fakeOutbox();
        await run({ used: 40, now: new Date('2026-12-01T02:30:00.000Z') }, outbox);
        expect(outbox.enqueue.mock.calls[0]![0].payload).toMatchObject({
            monthLabel: '2026-11-01'
        });
    });

    it('a limit change re-arms, and returning to the old limit does not resend (AC-6.4b)', async () => {
        const outbox = fakeOutbox();
        expect(await run({ used: 160, limit: 200 }, outbox)).toEqual({ status: 'ENQUEUED' });
        expect(await run({ used: 400, limit: 500 }, outbox)).toEqual({ status: 'ENQUEUED' });
        expect(await run({ used: 165, limit: 200 }, outbox)).toEqual({ status: 'DUPLICATE' });
        expect(outbox.rows.size).toBe(2);
    });

    it('sends one email per vertical (AC-6.5)', async () => {
        const outbox = fakeOutbox();
        await run({ used: 40, vertical: 'accommodation' }, outbox);
        await run({ used: 40, vertical: 'venue' }, outbox);
        expect(outbox.rows.size).toBe(2);
    });

    it('reports NO_RECIPIENT and logs when the owner has no email', async () => {
        const outbox = fakeOutbox();
        expect(await run({ used: 40, email: null }, outbox)).toEqual({ status: 'NO_RECIPIENT' });
        expect(outbox.enqueue).not.toHaveBeenCalled();
        expect(warn).toHaveBeenCalled();
    });

    it('swallows an enqueue failure and reports FAILED (AC-6.8)', async () => {
        const outbox = fakeOutbox();
        outbox.enqueue.mockRejectedValueOnce(new Error('db down'));
        await expect(run({ used: 40 }, outbox)).resolves.toEqual({ status: 'FAILED' });
        expect(warn).toHaveBeenCalledWith(
            expect.objectContaining({ error: 'db down' }),
            'ai-quota-threshold: failed'
        );
    });

    it('swallows a count failure too', async () => {
        const result = await enqueueOwnerAiQuotaThresholdNotice(
            { ownerId: OWNER, vertical: 'venue', feature: 'chat_venue', limit: 50, now: NOW },
            {
                count: async () => {
                    throw new Error('boom');
                }
            }
        );
        expect(result).toEqual({ status: 'FAILED' });
    });
});
