// HOS-3581 (A2.43): the reconciliation sweep also checks the payer of an agreement.
import { eq, getDb, inArray, reconciliationInventoryModel, subscriptions } from '@repo/db';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { recordChargeFact } from '../../../src/services/billing/payment/record-charge-fact.service.js';
import { createStateComparison } from '../../../src/services/billing/reconciliation/sweep/comparisons/state-comparison.js';
import { createGraceExpiryCheck } from '../../../src/services/billing/reconciliation/sweep/grace-expiry-check.js';
import { createLostFirstRejectionCheck } from '../../../src/services/billing/reconciliation/sweep/lost-rejection-check.js';
import { createNextChargeSync } from '../../../src/services/billing/reconciliation/sweep/next-charge-sync.js';
import { createPendingFirstChargeDeclineCheck } from '../../../src/services/billing/reconciliation/sweep/pending-first-charge-check.js';
import { createProviderPauseCheck } from '../../../src/services/billing/reconciliation/sweep/provider-pause-check.js';
import { runReconciliationSweep } from '../../../src/services/billing/reconciliation/sweep/reconciliation-sweep.service.js';
import { seedAgreement } from './agreement-fixtures.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import { lineVerticals, statusesOf } from './support/agreement-cancel-fixtures.js';
import {
    agreementState,
    creditedCharge,
    linkedAgreement,
    recordingPorts,
    rejectedCycle,
    retireAgreements,
    threeLines
} from './support/agreement-lifecycle-fixtures.js';
import { outboxBeforeCancelNotice } from './support/outbox-before-cancel-notice.js';

afterEach(async () => {
    vi.restoreAllMocks();
    await retireAgreements();
});
afterAll(closeServiceTestPool);

const DAY_MS = 86_400_000;
const four = (status: string) => Array.from({ length: 4 }, () => status);

/** The rows of a customer the sweep reads, from the real inventory query. */
async function inventoryOf(userId: string) {
    const rows = await reconciliationInventoryModel.listSweepInventoryPage({ limit: 10_000 });
    return rows.filter(({ subscription }) => subscription.userId === userId);
}

/** One pass of the sweep over one customer, with the row checks in the order of the job. */
async function sweep(input: {
    readonly f: Awaited<ReturnType<typeof linkedAgreement>>;
    readonly ports: Omit<Parameters<typeof createProviderPauseCheck>[0], 'complements'>;
}) {
    const { f } = input;
    const ports = { ...input.ports, complements: {} as never };
    const page = reconciliationInventoryModel.listSweepInventoryPage.bind(
        reconciliationInventoryModel
    );
    let read = false;
    vi.spyOn(reconciliationInventoryModel, 'listSweepInventoryPage').mockImplementation(
        async (query) => {
            if (read) return [];
            read = true;
            return (await page({ ...query, limit: 10_000 })).filter(
                ({ subscription }) => subscription.userId === f.userId
            );
        }
    );
    return runReconciliationSweep(
        { mode: 'single' },
        {
            provider: f.provider,
            clock: f.clock,
            comparisons: [createStateComparison()],
            rowChecks: [
                createProviderPauseCheck(ports),
                createLostFirstRejectionCheck(ports),
                createPendingFirstChargeDeclineCheck(ports),
                createGraceExpiryCheck(ports),
                createNextChargeSync()
            ]
        }
    );
}

const delivered = () => outboxBeforeCancelNotice({ deliver: true });

describe('the sweep over an agreement whose notices were lost', () => {
    it('a rejected charge nobody announced starts the grace of payer and children', async () => {
        // Arrange
        const a = await rejectedCycle();

        // Act
        const summary = await sweep(a);

        // Assert
        expect(summary).toMatchObject({ rowsRead: 1, rowsFailed: 0, divergences: 0 });
        const state = await agreementState(a.f);
        expect((await statusesOf(a.f)).slice(0, 4)).toEqual(four('GRACE_PERIOD'));
        for (const child of state.children)
            expect(child.graceEndsAt).toEqual(state.payer.graceEndsAt);
        expect(state.marks).toEqual([]);
    });

    it('an expired grace suspends payer and children, one event per vertical', async () => {
        // Arrange
        const a = await rejectedCycle({ beforeCancelNotice: delivered() });
        await a.notice();
        a.f.clock.advance({ ms: 10 * DAY_MS });

        // Act
        const summary = await sweep(a);

        // Assert
        expect(summary).toMatchObject({ rowsRead: 1, rowsFailed: 0 });
        expect((await statusesOf(a.f)).slice(0, 4)).toEqual(four('SUSPENDED'));
        expect(a.coverage.map((event) => event.vertical).sort()).toEqual(lineVerticals);
        expect(a.facts).toContainEqual(
            expect.objectContaining({ kind: 'SUSPENDED_FOR_ARREARS', trigger: 'GRACE_EXPIRED' })
        );
    });

    it('a grace still running is left alone', async () => {
        const a = await rejectedCycle({ beforeCancelNotice: delivered() });
        await a.notice();
        a.f.clock.advance({ ms: DAY_MS });
        await sweep(a);
        expect((await statusesOf(a.f)).slice(0, 4)).toEqual(four('GRACE_PERIOD'));
    });

    it('a pause nobody announced suspends the agreement as arrears', async () => {
        // Arrange
        const a = await rejectedCycle({ beforeCancelNotice: delivered() });
        await a.f.provider.pause({ authorizationId: a.f.authorizationId });

        // Act
        await sweep(a);

        // Assert
        expect((await statusesOf(a.f)).slice(0, 4)).toEqual(four('SUSPENDED'));
        expect(a.facts).toContainEqual(
            expect.objectContaining({
                kind: 'SUSPENDED_FOR_ARREARS',
                trigger: 'PROVIDER_PAUSE_OBSERVED'
            })
        );
    });

    it('a rejected first charge closes the pending attempt and keeps the offer', async () => {
        // Arrange
        const f = await linkedAgreement({ state: 'PENDING', lines: threeLines });
        const { ports } = recordingPorts(f);
        const { chargeId } = await f.provider.declineCharge({
            authorizationId: f.authorizationId,
            declineReason: 'cc_rejected_insufficient_amount'
        });
        await recordChargeFact({ chargeId }, ports);
        await f.provider.cancel({ authorizationId: f.authorizationId });

        // Act
        await sweep({ f, ports });

        // Assert
        expect(await statusesOf(f)).toEqual([...four('CHARGE_DECLINED'), 'OFFERED', 'OFFERED']);
    });

    it('copies the provider next charge date to the payer only, with no divergence', async () => {
        // Arrange
        const f = await linkedAgreement({ lines: threeLines });
        const { ports } = recordingPorts(f);
        await creditedCharge(f, ports);
        const at = new Date('2027-02-03T15:00:00.000Z');
        f.provider.moveNextCharge({ authorizationId: f.authorizationId, at });

        // Act
        const summary = await sweep({ f, ports });

        // Assert
        expect(summary).toMatchObject({ rowsRead: 1, rowsFailed: 0, divergences: 0 });
        const state = await agreementState(f);
        expect(state.payer.nextChargeAt).toEqual(at);
        expect(state.children.map((child) => child.nextChargeAt)).toEqual([null, null, null]);
        expect((await statusesOf(f)).slice(0, 4)).toEqual(four('ACTIVE'));
    });
});

describe('what the sweep reads of an agreement', () => {
    it('its CARD payer and never a child', async () => {
        const f = await linkedAgreement({ lines: threeLines });
        expect((await inventoryOf(f.userId)).map((row) => row.subscription.id)).toEqual([
            f.payerId
        ]);
    });

    it('a MANUAL payer never appears: it has no preapproval to read', async () => {
        const f = await getServiceTestDb().transaction((tx) =>
            seedAgreement({ tx, paymentMethod: 'MANUAL' })
        );
        expect(await inventoryOf(f.userId)).toEqual([]);
        await getDb()
            .update(subscriptions)
            .set({ status: 'CANCELLED' })
            .where(inArray(subscriptions.id, [f.payerId, ...f.childIds]));
    });

    it('a closed agreement leaves the inventory', async () => {
        const f = await linkedAgreement({ lines: threeLines });
        await getServiceTestDb()
            .update(subscriptions)
            .set({ status: 'CANCELLED' })
            .where(eq(subscriptions.userId, f.userId));
        expect(await inventoryOf(f.userId)).toEqual([]);
    });
});
