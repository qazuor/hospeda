import { randomUUID } from 'node:crypto';
import { and, billingDeadlineVersions, emailOutbox, eq, getDb, sql } from '@repo/db';
import { MercadoPagoPaymentProvider } from '@repo/payments';
import { FakePaymentProvider } from '@repo/payments/fake';
import { startFakeProviderServer } from '@repo/payments/fake-server';
import { createAdjustableClock } from '@repo/test-clock';
import { initApp } from '../../../src/app';
import { billingReconciliationSweepJob } from '../../../src/cron/jobs/billing-reconciliation-sweep.job';
import type { CronJobContext } from '../../../src/cron/types';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import { snapshotBillingDeadlineVersions } from '../helpers/billing-deadline-version';
import {
    createLifter,
    createSignupOption,
    createSubjects,
    SIGNING_KEY
} from './mercadopago-delegates-fixtures';

const START = new Date('2026-10-12T12:00:00.000Z');

/** Shared API, database and HTTP-provider setup for the period charge proofs. */
export async function startPeriodChargesFixture() {
    process.env.HOSPEDA_ALLOW_MOCK_ACTOR = 'true';
    process.env.HOSPEDA_MERCADO_PAGO_WEBHOOK_SECRET = SIGNING_KEY;
    await testDb.setup();
    // Start from an empty database (HOS-2799 T-5.5). The reconciliation sweep these
    // files run reads EVERY subscription, and files that ran earlier on this worker's
    // database leave theirs behind: their provider ids answer 404 here, so the sweep
    // grew with whatever preceded it and TEST:1669:4 hit the 30 s timeout in the flake
    // hunt. `billing_deadline_version` survives clean(), and mercadopago-read-scope
    // publishes a newer version, so it is reset to exactly version 1 below.
    await testDb.clean();
    // Put back on stop(): the next file on this worker needs the migrated versions (PLAZO:21).
    const deadlineVersions = await snapshotBillingDeadlineVersions();
    await getDb().execute(sql`TRUNCATE TABLE billing_deadline_version CASCADE`);
    validateApiEnv();
    const clock = createAdjustableClock({ start: START });
    const fake = new FakePaymentProvider({
        clock,
        idNamespace: randomUUID(),
        honestAbout: [
            {
                lie: 'M15',
                why: 'this adapter has no reference lookup; HOS-2748 is defended in service-core and e2e'
            }
        ]
    });
    const subjects = createSubjects();
    const server = await startFakeProviderServer({ provider: fake, clock });
    const app = initApp({
        clock,
        paymentProvider: new MercadoPagoPaymentProvider({
            clock,
            baseUrl: server.url,
            accessToken: 'test-token'
        })
    });
    await getDb()
        .insert(billingDeadlineVersions)
        .values({
            version: 1,
            values: {
                '10': { cardHours: 72, manualDays: 7 },
                '11': { noticeDays: 60, contactDays: [30, 7] },
                '12': { noticeDays: 60, contactDays: [30, 7] },
                '13': { daysBefore: [5, 1] },
                '14': { daysBefore: 7 },
                '15': { hoursRemaining: 24 },
                '16': { days: 7 },
                '17': { days: 7 },
                '18': { days: 180 },
                '19': { minutes: 60 }
            }
        });
    const billingOptionId = await createSignupOption();
    const lifterId = await createLifter();

    return {
        app,
        billingOptionId,
        clock,
        fake,
        lifterId,
        server,
        subjects,
        async runSweep() {
            const ctx: CronJobContext = {
                logger: { info() {}, warn() {}, error() {}, debug() {} },
                startedAt: clock.now(),
                runId: randomUUID(),
                correlationId: randomUUID(),
                dryRun: false,
                // Each call sweeps once per scenario step, so it opens its own cycle.
                newCycle: true
            };
            return billingReconciliationSweepJob.handler(ctx);
        },
        async markOutboxSent(input: { readonly userId: string; readonly template: string }) {
            return getDb()
                .update(emailOutbox)
                .set({ status: 'sent' })
                .where(
                    and(
                        eq(emailOutbox.recipientUserId, input.userId),
                        eq(emailOutbox.template, input.template)
                    )
                );
        },
        async stop() {
            await server.close();
            await deadlineVersions.restore();
            await testDb.teardown();
        }
    };
}
