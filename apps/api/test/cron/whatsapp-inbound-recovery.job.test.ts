/**
 * whatsapp-inbound-recovery cron (HOS-2185 T-026, spec 6.3, AC-4, R-6):
 * manifest entry and file name, recovery of pending rows and expired leases,
 * the attempt cap with exactly one apology, the closed window, the flag-off
 * no-op and the run budget. The model is an in-memory fake that mirrors the
 * real conditional transitions; the SQL itself runs against a real database in
 * `packages/db/test/integration/whatsapp-*.integration.test.ts`.
 */

import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
    MAX_INBOUND_ATTEMPTS,
    PENDING_GRACE_MS,
    recoverWhatsAppInbound,
    type WhatsAppRecoveryDeps,
    whatsappInboundRecoveryJob
} from '../../src/cron/jobs/whatsapp-inbound-recovery.job';
import { cronJobs } from '../../src/cron/registry';
import { CRON_SCHEDULES } from '../../src/cron/schedules.manifest';
import type { CronJobContext } from '../../src/cron/types';
import { env } from '../../src/utils/env';

const NOW = new Date('2026-12-05T12:00:00.000Z');
const MINUTE = 60_000;

interface FakeRow {
    id: string;
    status: 'pending' | 'processing' | 'done' | 'failed' | 'ignored';
    attempts: number;
    leaseUntil: Date | null;
    createdAt: Date;
    fromPhone: string;
    userId: string | null;
}

const row = (overrides: Partial<FakeRow> & { id: string }): FakeRow => ({
    status: 'pending',
    attempts: 0,
    leaseUntil: null,
    createdAt: new Date(NOW.getTime() - 5 * MINUTE),
    fromPhone: '+5493442123456',
    userId: null,
    ...overrides
});

const isOpen = (r: FakeRow, now: Date): boolean =>
    r.status === 'pending' ||
    (r.status === 'processing' && (r.leaseUntil === null || r.leaseUntil <= now));

const setup = (
    rows: FakeRow[],
    options: {
        process?: WhatsAppRecoveryDeps['processInbound'];
        sendApology?: WhatsAppRecoveryDeps['sendApology'];
    } = {}
) => {
    const processed: string[] = [];
    const apologies: string[] = [];
    const deps: WhatsAppRecoveryDeps = {
        inbound: {
            async findRecoverable({ now, maxAttempts, limit }) {
                return rows
                    .filter((r) => isOpen(r, now) && r.attempts < maxAttempts)
                    .slice(0, limit) as never;
            },
            async findExhausted({ now, maxAttempts, limit }) {
                return rows
                    .filter((r) => isOpen(r, now) && r.attempts >= maxAttempts)
                    .slice(0, limit) as never;
            },
            async markFailed({ id }) {
                const found = rows.find((r) => r.id === id);
                if (!found || (found.status !== 'pending' && found.status !== 'processing')) {
                    return false;
                }
                found.status = 'failed';
                found.leaseUntil = null;
                return true;
            }
        },
        processInbound:
            options.process ??
            (async ({ inboundId }) => {
                processed.push(inboundId);
                const found = rows.find((r) => r.id === inboundId);
                if (found) found.status = 'done';
                return { outcome: 'done' };
            }),
        sendApology:
            options.sendApology ??
            (async ({ row: target }) => {
                apologies.push(target.id);
                return { ok: true };
            })
    };
    return { deps, processed, apologies };
};

const makeContext = (overrides: Partial<CronJobContext> = {}): CronJobContext => ({
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
    startedAt: NOW,
    runId: 'run-test',
    correlationId: '00000000-0000-4000-8000-00000000c0de',
    dryRun: false,
    ...overrides
});

describe('whatsappInboundRecoveryJob', () => {
    it('is in the manifest and the registry every minute, in a file named after it', () => {
        const entry = CRON_SCHEDULES.find((job) => job.name === 'whatsapp-inbound-recovery');

        expect(whatsappInboundRecoveryJob.name).toBe('whatsapp-inbound-recovery');
        expect(entry?.schedule).toBe('* * * * *');
        expect(entry?.schedule).toBe(whatsappInboundRecoveryJob.schedule);
        expect(entry?.category).toBe('system');
        expect(cronJobs).toContain(whatsappInboundRecoveryJob);
        expect(whatsappInboundRecoveryJob.enabled).toBe(true);
        // `exclusive` is reserved for Mercado Pago callers (mp-cron-stagger guard); rows are leased per claim.
        expect(whatsappInboundRecoveryJob.exclusive).not.toBe(true);
        expect(
            existsSync(resolve(__dirname, '../../src/cron/jobs/whatsapp-inbound-recovery.job.ts'))
        ).toBe(true);
    });
});

describe('recoverWhatsAppInbound', () => {
    it('processes a pending row left behind by a crash (AC-4)', async () => {
        // Arrange
        const { deps, processed } = setup([row({ id: 'in-1' })]);

        // Act
        const result = await recoverWhatsAppInbound({ now: NOW, deps });

        // Assert
        expect(processed).toEqual(['in-1']);
        expect(result).toMatchObject({ recovered: 1, failed: 0, apologiesSent: 0, errors: 0 });
    });

    it('reclaims a processing row whose lease expired and skips one still leased', async () => {
        // Arrange
        const { deps, processed } = setup([
            row({
                id: 'expired',
                status: 'processing',
                attempts: 1,
                leaseUntil: new Date(NOW.getTime() - MINUTE)
            }),
            row({
                id: 'leased',
                status: 'processing',
                attempts: 1,
                leaseUntil: new Date(NOW.getTime() + MINUTE)
            })
        ]);

        // Act
        await recoverWhatsAppInbound({ now: NOW, deps });

        // Assert
        expect(processed).toEqual(['expired']);
    });

    it('leaves a row younger than the grace to the in-process path', async () => {
        // Arrange
        const { deps, processed } = setup([
            row({ id: 'fresh', createdAt: new Date(NOW.getTime() - (PENDING_GRACE_MS - 1000)) }),
            row({ id: 'settled', createdAt: new Date(NOW.getTime() - PENDING_GRACE_MS - 1000) })
        ]);

        // Act
        await recoverWhatsAppInbound({ now: NOW, deps });

        // Assert
        expect(processed).toEqual(['settled']);
    });

    it('marks a row at the cap failed and sends exactly one apology', async () => {
        // Arrange
        const rows = [
            row({
                id: 'capped',
                status: 'processing',
                attempts: MAX_INBOUND_ATTEMPTS,
                leaseUntil: new Date(NOW.getTime() - MINUTE)
            })
        ];
        const { deps, processed, apologies } = setup(rows);

        // Act
        const first = await recoverWhatsAppInbound({ now: NOW, deps });
        const second = await recoverWhatsAppInbound({ now: NOW, deps });

        // Assert
        expect(rows[0]?.status).toBe('failed');
        expect(processed).toEqual([]);
        expect(apologies).toEqual(['capped']);
        expect(first).toMatchObject({ failed: 1, apologiesSent: 1 });
        expect(second).toMatchObject({ failed: 0, apologiesSent: 0 });
    });

    it('marks a capped row failed without sending when the window is closed', async () => {
        // Arrange
        const rows = [row({ id: 'old', status: 'pending', attempts: MAX_INBOUND_ATTEMPTS })];
        const sendApology = vi.fn(async () => ({
            ok: false as const,
            code: 'window_closed' as const
        }));
        const { deps } = setup(rows, { sendApology });

        // Act
        const result = await recoverWhatsAppInbound({ now: NOW, deps });

        // Assert
        expect(rows[0]?.status).toBe('failed');
        expect(result).toMatchObject({ failed: 1, apologiesSent: 0, apologiesSkipped: 1 });
    });

    it('sends no apology when another worker already finished the row', async () => {
        // Arrange
        const rows = [row({ id: 'raced', attempts: MAX_INBOUND_ATTEMPTS })];
        const { deps, apologies } = setup(rows);
        const markFailed = vi.spyOn(deps.inbound, 'markFailed').mockResolvedValue(false);

        // Act
        const result = await recoverWhatsAppInbound({ now: NOW, deps });

        // Assert
        expect(markFailed).toHaveBeenCalledTimes(1);
        expect(apologies).toEqual([]);
        expect(result).toMatchObject({ failed: 0, apologiesSent: 0 });
    });

    it('keeps the row failed and counts an error when the apology throws', async () => {
        // Arrange
        const rows = [row({ id: 'boom', attempts: MAX_INBOUND_ATTEMPTS })];
        const { deps } = setup(rows, {
            sendApology: async () => {
                throw new Error('graph down');
            }
        });

        // Act
        const result = await recoverWhatsAppInbound({ now: NOW, deps });

        // Assert
        expect(rows[0]?.status).toBe('failed');
        expect(result).toMatchObject({ failed: 1, apologiesSent: 0, errors: 1 });
    });

    it('counts a lost claim and a processing error without stopping the batch', async () => {
        // Arrange
        const outcomes = { 'in-1': 'lost_claim', 'in-2': 'error', 'in-3': 'done' } as const;
        const { deps } = setup([row({ id: 'in-1' }), row({ id: 'in-2' }), row({ id: 'in-3' })], {
            process: async ({ inboundId }) => ({
                outcome: outcomes[inboundId as keyof typeof outcomes]
            })
        });

        // Act
        const result = await recoverWhatsAppInbound({ now: NOW, deps });

        // Assert
        expect(result).toMatchObject({ recovered: 1, lostClaims: 1, errors: 1 });
    });

    it('does not count an ignored row (flag turned off meanwhile) as an error', async () => {
        // Arrange
        const { deps } = setup([row({ id: 'in-1' })], {
            process: async () => ({ outcome: 'ignored' })
        });

        // Act
        const result = await recoverWhatsAppInbound({ now: NOW, deps });

        // Assert
        expect(result).toMatchObject({ recovered: 0, lostClaims: 0, errors: 0 });
    });

    it('stops starting new rows once the run is aborted', async () => {
        // Arrange
        const controller = new AbortController();
        const processed: string[] = [];
        const { deps } = setup([row({ id: 'in-1' }), row({ id: 'in-2' })], {
            process: async ({ inboundId }) => {
                processed.push(inboundId);
                controller.abort();
                return { outcome: 'done' };
            }
        });

        // Act
        const result = await recoverWhatsAppInbound({ now: NOW, deps, signal: controller.signal });

        // Assert
        expect(processed).toEqual(['in-1']);
        expect(result.recovered).toBe(1);
    });
});

describe('whatsappInboundRecoveryJob handler', () => {
    // `env` is populated by the global beforeAll, so it is read lazily.
    const mutableEnv = new Proxy({} as Record<string, unknown>, {
        set: (_target, key, value) => {
            (env as unknown as Record<string | symbol, unknown>)[key] = value;
            return true;
        }
    });

    beforeEach(() => {
        mutableEnv.HOSPEDA_WHATSAPP_ASSISTANT_ENABLED = false;
    });

    it('does nothing with the flag off', async () => {
        // Arrange
        const ctx = makeContext();

        // Act
        const result = await whatsappInboundRecoveryJob.handler(ctx);

        // Assert
        expect(result).toMatchObject({ success: true, processed: 0, errors: 0 });
        expect(result.details).toMatchObject({ skipped: 'flag_off' });
    });

    it('reports a dry run without touching any row', async () => {
        // Arrange
        mutableEnv.HOSPEDA_WHATSAPP_ASSISTANT_ENABLED = true;
        const ctx = makeContext({ dryRun: true });

        // Act
        const result = await whatsappInboundRecoveryJob.handler(ctx);

        // Assert
        expect(result).toMatchObject({ success: true, processed: 0 });
        expect(result.details).toMatchObject({ dryRun: true });
    });
});
