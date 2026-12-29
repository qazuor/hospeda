/**
 * HOS-3020: whatsapp-spend-alert cron. Each threshold alerts once per month, the
 * unpriced alert covers an empty price table, a failed email is retried, and a
 * new month starts from zero.
 */
import type { SelectWhatsappSpendAlert } from '@repo/db';
import type { WhatsAppSpendAlertSettings } from '@repo/schemas';
import { describe, expect, it, vi } from 'vitest';
import type { CronLockDecision } from '../../src/cron/cron-lock';
import {
    buildSpendAlertPayload,
    createWhatsAppSpendAlertJob,
    type SpendAlertEmailInput,
    type WhatsAppSpendAlertDeps,
    whatsappSpendAlertDeps
} from '../../src/cron/jobs/whatsapp-spend-alert.job';
import type { CronJobContext } from '../../src/cron/types';

const { mockTrySend } = vi.hoisted(() => ({ mockTrySend: vi.fn() }));
vi.mock('../../src/utils/notification-helper', () => ({ trySendNotification: mockTrySend }));

function context({ at = '2026-12-10T12:00:00Z', dryRun = false } = {}) {
    return {
        logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
        startedAt: new Date(at),
        runId: 'run',
        correlationId: 'corr',
        executionMode: 'manual',
        dryRun
    } satisfies CronJobContext;
}

async function acquireLock<T>(args: {
    readonly handler: () => Promise<T>;
}): Promise<CronLockDecision<T>> {
    return { acquired: true, completion: args.handler() };
}

/** Deps over an in-memory alert table; `counts` is per Argentina month. */
function setup({
    settings,
    counts = {}
}: {
    readonly settings?: Partial<WhatsAppSpendAlertSettings> | null;
    readonly counts?: Record<string, { category: string; messages: number }[]>;
} = {}) {
    const rows: SelectWhatsappSpendAlert[] = [];
    const sendAlertEmail = vi.fn(async (_input: SpendAlertEmailInput) => true);
    const deps: WhatsAppSpendAlertDeps = {
        loadSettings: async () =>
            settings === null
                ? null
                : {
                      thresholdsMicroUsd: [5_000_000, 10_000_000, 50_000_000],
                      pricesMicroUsd: { marketing: 1_000_000 },
                      recipients: ['owner@example.com'],
                      ...settings
                  },
        pricing: {
            countBillableByCategory: async ({ from }) =>
                counts[from.toISOString().slice(0, 7)] ?? []
        },
        alerts: {
            claim: async (input) => {
                const taken = rows.some(
                    (r) =>
                        r.month === input.month && r.thresholdMicroUsd === input.thresholdMicroUsd
                );
                if (taken) return false;
                rows.push({
                    id: `a${rows.length}`,
                    month: input.month,
                    thresholdMicroUsd: input.thresholdMicroUsd,
                    spendMicroUsd: input.spendMicroUsd,
                    unpricedMessages: input.unpricedMessages,
                    emailSentAt: null,
                    createdAt: new Date()
                });
                return true;
            },
            listByMonth: async ({ month, unsentOnly }) =>
                rows.filter((r) => r.month === month && (!unsentOnly || r.emailSentAt === null)),
            markEmailSent: async ({ id, sentAt }) => {
                const row = rows.find((r) => r.id === id);
                if (row) row.emailSentAt = sentAt;
            }
        },
        resolveFallbackRecipients: () => ['ops@example.com'],
        sendAlertEmail,
        withCronLock: acquireLock
    };
    const job = createWhatsAppSpendAlertJob({ deps });
    return { rows, sendAlertEmail, run: (ctx = context()) => job.handler(ctx), counts };
}

const marketing = (messages: number) => [{ category: 'marketing', messages }];
const thresholds = (rows: SelectWhatsappSpendAlert[]) => rows.map((r) => r.thresholdMicroUsd);

describe('whatsapp-spend-alert job', () => {
    it('does nothing under the first threshold', async () => {
        const { rows, sendAlertEmail, run } = setup({ counts: { '2026-12': marketing(4) } });

        const result = await run();

        expect(result.success).toBe(true);
        expect(rows).toHaveLength(0);
        expect(sendAlertEmail).not.toHaveBeenCalled();
    });

    it('alerts each threshold once in the month (AC-4)', async () => {
        const counts = { '2026-12': marketing(5) };
        const { rows, sendAlertEmail, run } = setup({ counts });

        await run();
        await run();
        counts['2026-12'] = marketing(12);
        await run();
        await run();

        expect(thresholds(rows)).toEqual([5_000_000, 10_000_000]);
        expect(sendAlertEmail).toHaveBeenCalledTimes(2);
        expect(sendAlertEmail.mock.calls[0]?.[0].recipientEmail).toBe('owner@example.com');
    });

    it('starts again in a new month (AC-5)', async () => {
        const counts = { '2026-12': marketing(6), '2027-01': marketing(6) };
        const { rows, run } = setup({ counts });

        await run();
        await run(context({ at: '2027-01-15T12:00:00Z' }));

        expect(rows.map((r) => r.month)).toEqual(['2026-12', '2027-01']);
    });

    it('still evaluates the previous month on the first days of a month', async () => {
        const { rows, run } = setup({ counts: { '2026-12': marketing(6) } });

        await run(context({ at: '2027-01-01T12:00:00Z' }));

        expect(rows.map((r) => r.month)).toEqual(['2026-12']);
    });

    it('takes the month from Argentina time, not UTC', async () => {
        const { rows, run } = setup({ counts: { '2026-12': marketing(6) } });

        // 01:00 UTC on the 1st is still December 31 in Argentina.
        await run(context({ at: '2027-01-01T01:00:00Z' }));

        expect(rows.map((r) => r.month)).toEqual(['2026-12']);
    });

    it('alerts billable messages with no price once per month (AC-6)', async () => {
        const { rows, sendAlertEmail, run } = setup({
            settings: { pricesMicroUsd: {} },
            counts: { '2026-12': [{ category: 'utility', messages: 3 }] }
        });

        await run();
        await run();

        expect(thresholds(rows)).toEqual([0]);
        expect(rows[0]?.unpricedMessages).toBe(3);
        expect(sendAlertEmail).toHaveBeenCalledTimes(1);
    });

    it('retries a failed email on the next run (AC-7)', async () => {
        const { rows, sendAlertEmail, run } = setup({ counts: { '2026-12': marketing(5) } });
        sendAlertEmail.mockResolvedValueOnce(false);

        const first = await run();
        expect(first.errors).toBe(1);
        expect(rows[0]?.emailSentAt).toBeNull();

        await run();
        await run();

        expect(sendAlertEmail).toHaveBeenCalledTimes(2);
        expect(rows[0]?.emailSentAt).toBeInstanceOf(Date);
    });

    it('falls back to the operations mailboxes when the setting names nobody', async () => {
        const { sendAlertEmail, run } = setup({
            settings: { recipients: [] },
            counts: { '2026-12': marketing(5) }
        });

        await run();

        expect(sendAlertEmail.mock.calls[0]?.[0].recipientEmail).toBe('ops@example.com');
    });

    it('writes and sends nothing on a dry run', async () => {
        const { rows, sendAlertEmail, run } = setup({ counts: { '2026-12': marketing(60) } });

        await run(context({ dryRun: true }));

        expect(rows).toHaveLength(0);
        expect(sendAlertEmail).not.toHaveBeenCalled();
    });

    it('fails loudly when the setting is missing', async () => {
        const { run } = setup({ settings: null });

        const result = await run();

        expect(result.success).toBe(false);
    });

    it('hands the email the run estimate, per category (readable email)', async () => {
        const { sendAlertEmail, run } = setup({
            settings: { pricesMicroUsd: { marketing: 1_000_000 } },
            counts: {
                '2026-12': [
                    { category: 'marketing', messages: 5 },
                    { category: 'utility', messages: 2 }
                ]
            }
        });

        await run();

        // Threshold 5 USD and the unpriced alert both fire.
        const sent = sendAlertEmail.mock.calls.map((call) => call[0]);
        expect(sent.map((input) => input.alert.thresholdMicroUsd)).toEqual([5_000_000, 0]);
        for (const input of sent) {
            expect(input.estimate.estimatedSpendMicroUsd).toBe(5_000_000);
            expect(input.estimate.unpricedMessages).toBe(2);
            expect(input.estimate.categories).toEqual([
                {
                    category: 'marketing',
                    messages: 5,
                    priceMicroUsd: 1_000_000,
                    spendMicroUsd: 5_000_000
                },
                { category: 'utility', messages: 2, priceMicroUsd: null, spendMicroUsd: 0 }
            ]);
        }
    });
});

describe('buildSpendAlertPayload', () => {
    const estimate = {
        categories: [
            {
                category: 'marketing',
                messages: 70,
                priceMicroUsd: 61_800,
                spendMicroUsd: 4_326_000
            },
            { category: 'utility', messages: 3, priceMicroUsd: null, spendMicroUsd: 0 }
        ],
        estimatedSpendMicroUsd: 4_326_000,
        billableMessages: 73,
        unpricedMessages: 3
    };
    const row = (overrides: Partial<SelectWhatsappSpendAlert>): SelectWhatsappSpendAlert => ({
        id: 'a0',
        month: '2026-12',
        thresholdMicroUsd: 1_000_000,
        spendMicroUsd: 1_200_000,
        unpricedMessages: 0,
        emailSentAt: null,
        createdAt: new Date('2026-12-10T12:00:00Z'),
        ...overrides
    });

    it('builds the dedicated threshold payload, with no free text', () => {
        const payload = buildSpendAlertPayload({
            recipientEmail: 'owner@example.com',
            alert: row({}),
            estimate,
            adminBaseUrl: 'https://admin.example.com'
        });

        expect(payload).toEqual({
            type: 'whatsapp_spend_alert',
            recipientEmail: 'owner@example.com',
            recipientName: 'Admin',
            userId: null,
            month: '2026-12',
            thresholdMicroUsd: 1_000_000,
            estimatedSpendMicroUsd: 4_326_000,
            unpricedMessages: 3,
            categories: estimate.categories,
            adminUrl: 'https://admin.example.com/ai/whatsapp-spend'
        });
    });

    it('links the email it really sends to the spend screen of the panel', async () => {
        mockTrySend.mockResolvedValue({ delivered: true });

        await whatsappSpendAlertDeps.sendAlertEmail({
            recipientEmail: 'owner@example.com',
            alert: row({}),
            estimate
        });

        expect(mockTrySend).toHaveBeenCalledTimes(1);
        expect(mockTrySend.mock.calls[0]?.[0]).toMatchObject({
            type: 'whatsapp_spend_alert',
            adminUrl: 'http://localhost:3000/ai/whatsapp-spend'
        });
    });

    it('builds the unpriced payload as threshold 0', () => {
        const payload = buildSpendAlertPayload({
            recipientEmail: 'owner@example.com',
            alert: row({ thresholdMicroUsd: 0, unpricedMessages: 3 }),
            estimate,
            adminBaseUrl: 'https://admin.example.com'
        });

        expect(payload.type).toBe('whatsapp_spend_alert');
        expect(payload.thresholdMicroUsd).toBe(0);
        expect(payload.unpricedMessages).toBe(3);
    });

    it('keeps the fired unpriced count when prices were loaded before a retry', () => {
        const payload = buildSpendAlertPayload({
            recipientEmail: 'owner@example.com',
            alert: row({ thresholdMicroUsd: 0, unpricedMessages: 3 }),
            estimate: { ...estimate, unpricedMessages: 0 },
            adminBaseUrl: 'https://admin.example.com'
        });

        expect(payload.unpricedMessages).toBe(3);
    });

    it('takes the threshold alert unpriced count from the run, not the row', () => {
        const payload = buildSpendAlertPayload({
            recipientEmail: 'owner@example.com',
            alert: row({ unpricedMessages: 9 }),
            estimate: { ...estimate, unpricedMessages: 0 },
            adminBaseUrl: 'https://admin.example.com'
        });

        expect(payload.unpricedMessages).toBe(0);
    });
});
