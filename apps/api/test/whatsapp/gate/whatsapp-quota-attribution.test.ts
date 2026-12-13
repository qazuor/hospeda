/**
 * HOS-2783 spec 6.6: attributing an answered interaction with a fake
 * consumption port (the real lock is covered in packages/db integration).
 */
import { describe, expect, it, vi } from 'vitest';
import { attributeWhatsAppInteraction } from '../../../src/whatsapp/gate/whatsapp-quota-attribution';
import type { WhatsAppQuotaTerm } from '../../../src/whatsapp/gate/whatsapp-quota-terms';

const TRIAL: WhatsAppQuotaTerm = {
    id: 'trial:accommodation',
    kind: 'trial',
    vertical: 'accommodation' as WhatsAppQuotaTerm['vertical'],
    limit: 50,
    used: 49,
    remaining: 1,
    window: {
        from: new Date('2026-11-10T03:00:00.000Z'),
        to: new Date('2026-12-10T03:00:00.000Z')
    }
};
const MONTHLY: WhatsAppQuotaTerm = {
    id: 'monthly',
    kind: 'monthly',
    vertical: null,
    limit: 300,
    used: 0,
    remaining: 300,
    window: {
        from: new Date('2026-12-01T03:00:00.000Z'),
        to: new Date('2027-01-01T03:00:00.000Z')
    }
};
const NOW = new Date('2026-12-02T12:00:00.000Z');

function makePort(args: { trialUsed: number; monthlyUsed: number; inserted?: boolean }) {
    const tx = { tx: true } as never;
    const port = {
        countTrialAttributed: vi.fn(async () => args.trialUsed),
        countMonthlyAttributed: vi.fn(async () => args.monthlyUsed),
        insertAttribution: vi.fn(async () => args.inserted ?? true),
        withUserQuotaLock: vi.fn(
            async ({ work }: { userId: string; work: (t: never) => Promise<unknown> }) => work(tx)
        )
    };
    return {
        port: port as never as Parameters<typeof attributeWhatsAppInteraction>[0]['consumption'],
        raw: port,
        tx
    };
}

const base = {
    userId: 'u1',
    aiUsageId: 'usage-1',
    inboundMessageId: 'in-1',
    now: NOW
};

describe('attributeWhatsAppInteraction', () => {
    it('recounts under the lock and attributes to the trial when it still has room', async () => {
        // Arrange
        const { port, raw, tx } = makePort({ trialUsed: 49, monthlyUsed: 0 });

        // Act
        const result = await attributeWhatsAppInteraction({
            ...base,
            terms: [TRIAL, MONTHLY],
            consumption: port
        });

        // Assert
        expect(result).toEqual({ status: 'attributed', termId: 'trial:accommodation' });
        expect(raw.withUserQuotaLock).toHaveBeenCalledWith(
            expect.objectContaining({ userId: 'u1' })
        );
        expect(raw.countMonthlyAttributed).toHaveBeenCalledWith({
            userId: 'u1',
            from: MONTHLY.window.from,
            to: MONTHLY.window.to,
            excludeAiUsageId: 'usage-1',
            tx
        });
        expect(raw.insertAttribution).toHaveBeenCalledWith({
            userId: 'u1',
            aiUsageId: 'usage-1',
            inboundMessageId: 'in-1',
            termKind: 'trial',
            vertical: 'accommodation',
            windowStart: TRIAL.window.from,
            windowEnd: TRIAL.window.to,
            createdAt: NOW,
            tx
        });
    });

    it('AC-21: when a concurrent message took the last trial slot, goes to the monthly term', async () => {
        // Arrange
        const { port } = makePort({ trialUsed: 50, monthlyUsed: 0 });

        // Act
        const result = await attributeWhatsAppInteraction({
            ...base,
            terms: [TRIAL, MONTHLY],
            consumption: port
        });

        // Assert
        expect(result).toEqual({ status: 'attributed', termId: 'monthly' });
    });

    it('AC-21: with a total balance of 1 taken concurrently, goes to the same term (overdraw by 1)', async () => {
        // Arrange: snapshot trial 1 left, monthly 0 limit; recount finds trial full
        const monthlyZero: WhatsAppQuotaTerm = { ...MONTHLY, limit: 0, remaining: 0 };
        const { port } = makePort({ trialUsed: 50, monthlyUsed: 0 });

        // Act
        const result = await attributeWhatsAppInteraction({
            ...base,
            terms: [TRIAL, monthlyZero],
            consumption: port
        });

        // Assert
        expect(result).toEqual({ status: 'attributed', termId: 'trial:accommodation' });
    });

    it('AC-19: reports a duplicate when the inbound message was already attributed', async () => {
        // Arrange
        const { port } = makePort({ trialUsed: 10, monthlyUsed: 0, inserted: false });

        // Act
        const result = await attributeWhatsAppInteraction({
            ...base,
            terms: [TRIAL, MONTHLY],
            consumption: port
        });

        // Assert
        expect(result.status).toBe('duplicate');
    });

    it('AC-20: never throws; logs an error with the inbound id', async () => {
        // Arrange
        const { port, raw } = makePort({ trialUsed: 10, monthlyUsed: 0 });
        raw.insertAttribution.mockRejectedValueOnce(new Error('insert failed'));
        const error = vi.fn();

        // Act
        const result = await attributeWhatsAppInteraction({
            ...base,
            terms: [TRIAL, MONTHLY],
            consumption: port,
            logger: { error } as never
        });

        // Assert
        expect(result).toEqual({ status: 'failed' });
        expect(error).toHaveBeenCalledWith(expect.objectContaining({ inboundId: 'in-1' }));
    });

    it('skips without touching the database when the gate handed no terms', async () => {
        // Arrange
        const { port, raw } = makePort({ trialUsed: 0, monthlyUsed: 0 });

        // Act
        const result = await attributeWhatsAppInteraction({
            ...base,
            terms: [],
            consumption: port
        });

        // Assert
        expect(result).toEqual({ status: 'skipped' });
        expect(raw.withUserQuotaLock).not.toHaveBeenCalled();
    });
});
