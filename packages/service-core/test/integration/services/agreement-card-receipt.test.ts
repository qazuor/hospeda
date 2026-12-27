// HOS-3558 (A2.25): the receipt of an agreement's card payment names the agreement and its lines.
import {
    addons,
    addonVersions,
    agreementVersionLines,
    and,
    type DrizzleClient,
    eq,
    payments,
    plans,
    planVersions,
    privatePlanComplements,
    receipts
} from '@repo/db';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { creditPayment } from '../../../src/services/billing/payment/credit-payment.service.js';
import { creditedPaymentsFromLedger } from '../../../src/services/billing/payment/payment-ledger.js';
import { recordChargeFact } from '../../../src/services/billing/payment/record-charge-fact.service.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import {
    creditedCharge,
    linkedAgreement,
    recordingPorts,
    retireAgreements,
    threeLines
} from './support/agreement-lifecycle-fixtures.js';
import { seedDecrease } from './support/agreement-version-fixtures.js';
import { paymentFixture } from './support/payment-fixtures.js';

afterEach(retireAgreements);
afterAll(closeServiceTestPool);

const DAY_MS = 86_400_000;
const INITIAL = 9_000;
const DECREASED = 6_000;

/** The frozen data of every receipt of a payer, oldest first. */
async function snapshotsOf(subscriptionId: string) {
    const rows = await getServiceTestDb()
        .select({ snapshot: receipts.dataSnapshot })
        .from(receipts)
        .innerJoin(payments, eq(payments.id, receipts.paymentId))
        .where(eq(payments.subscriptionId, subscriptionId))
        .orderBy(receipts.receiptNumber);
    return rows.map((row) => row.snapshot);
}

/** Gives the venue line of the agreement two units of an add-on. */
async function addVenueComplement(input: {
    readonly tx: DrizzleClient;
    readonly versionId: string;
    readonly addonId: string;
}) {
    const { tx, versionId, addonId } = input;
    const [line] = await tx
        .select()
        .from(agreementVersionLines)
        .where(
            and(
                eq(agreementVersionLines.agreementVersionId, versionId),
                eq(agreementVersionLines.vertical, 'venue')
            )
        );
    if (!line) throw new Error('Missing venue line');
    const addonVersionId = crypto.randomUUID();
    await tx.insert(addons).values({ id: addonId, slug: addonId, name: 'Extra photos' });
    await tx.insert(addonVersions).values({
        id: addonVersionId,
        addonId,
        validity: 'WHILE_SUBSCRIPTION_ALIVE',
        scopeType: 'VERTICAL_SUBSCRIPTION'
    });
    await tx
        .insert(privatePlanComplements)
        .values({ planVersionId: line.planVersionId, addonVersionId, quantity: 2 });
}

const amountsOf = (amountMinor: number) => ({
    currency: 'ARS',
    subtotalMinor: amountMinor,
    discounts: [],
    totalMinor: amountMinor,
    totalSource: 'CHARGED'
});

describe('the receipt of an agreement paid by card', () => {
    it.each([
        ['monthly', '2027-01-26T12:00:00.000Z'],
        ['annual', '2027-12-26T12:00:00.000Z']
    ] as const)('%s: trade name, lines, period and the amount of the version', async (cycle, end) => {
        // Arrange
        const addonId = crypto.randomUUID();
        const f = await linkedAgreement({
            lines: threeLines,
            cycle,
            amountMinor: INITIAL,
            alsoSeed: (seeded) => addVenueComplement({ ...seeded, addonId })
        });
        const complement = { slug: addonId, name: 'Extra photos', quantity: 2 };

        // Act
        await creditedCharge(f, recordingPorts(f).ports);

        // Assert
        expect(await snapshotsOf(f.payerId)).toEqual([
            {
                schemaVersion: 1,
                amounts: amountsOf(INITIAL),
                plan: null,
                vertical: null,
                cycle,
                period: { start: '2026-12-26T12:00:00.000Z', end },
                agreement: {
                    tradeName: 'Integration agreement',
                    lines: [
                        {
                            vertical: 'accommodation',
                            planName: 'Private plan',
                            complements: []
                        },
                        { vertical: 'partner', planName: 'Private plan', complements: [] },
                        {
                            vertical: 'venue',
                            planName: 'Private plan',
                            complements: [complement]
                        }
                    ]
                }
            }
        ]);
    });

    it('a duplicated charge covers nothing, so its receipt prints no period', async () => {
        // Arrange
        const f = await linkedAgreement({ lines: threeLines, amountMinor: INITIAL });
        const { ports } = recordingPorts(f);
        await creditedCharge(f, ports);

        // Act: a second charge of the same cycle
        const { recorded } = await creditedCharge(f, ports);

        // Assert
        expect(recorded).toMatchObject({ credit: { coverage: 'DUPLICATE_MARKED' } });
        const [first, duplicate, ...others] = await snapshotsOf(f.payerId);
        expect(others).toEqual([]);
        expect(first?.period).not.toBeNull();
        expect(duplicate).toEqual({ ...first, period: null });
    });

    it('a decrease changes the next receipt and never the one already issued', async () => {
        // Arrange
        const f = await linkedAgreement({ amountMinor: INITIAL });
        const { ports } = recordingPorts(f);
        await creditedCharge(f, ports);
        const [issued] = await snapshotsOf(f.payerId);
        f.clock.advance({ ms: 10 * DAY_MS });
        await seedDecrease({
            agreement: f,
            amountMinor: DECREASED,
            status: 'ACTIVE',
            createdAt: f.clock.now()
        });
        const amount = { amountMinor: DECREASED, currency: 'ARS' as const };
        await f.provider.changeAmount({ authorizationId: f.authorizationId, amount });
        f.clock.advance({ ms: 21 * DAY_MS });

        // Act
        await creditedCharge({ ...f, amount }, ports);

        // Assert
        const [first, second, ...others] = await snapshotsOf(f.payerId);
        expect(others).toEqual([]);
        expect(issued?.amounts).toEqual(amountsOf(INITIAL));
        expect(first).toEqual(issued);
        expect(second?.amounts).toEqual(amountsOf(DECREASED));
        expect(second?.agreement?.lines).toHaveLength(1);
    });

    it('a charge made before a decrease and credited after it shows what was charged', async () => {
        // Arrange
        const f = await linkedAgreement({ amountMinor: INITIAL });
        const { chargeId } = await f.provider.charge({
            authorizationId: f.authorizationId,
            amount: f.amount,
            reference: f.payerId
        });
        f.clock.advance({ ms: DAY_MS });
        await seedDecrease({
            agreement: f,
            amountMinor: DECREASED,
            status: 'ACTIVE',
            createdAt: f.clock.now()
        });

        // Act
        await recordChargeFact(
            { chargeId },
            { ...recordingPorts(f).ports, payments: creditedPaymentsFromLedger }
        );

        // Assert
        const [snapshot] = await snapshotsOf(f.payerId);
        expect(snapshot?.amounts).toEqual(amountsOf(INITIAL));
    });

    it('a charge the version does not explain keeps the names and leaves the breakdown out', async () => {
        const f = await linkedAgreement({ amountMinor: INITIAL });
        await seedDecrease({
            agreement: f,
            amountMinor: DECREASED,
            status: 'APPLYING',
            createdAt: f.clock.now()
        });
        await creditedCharge(f, recordingPorts(f).ports);
        const [snapshot] = await snapshotsOf(f.payerId);
        expect(snapshot).toMatchObject({
            amounts: null,
            agreement: { tradeName: 'Integration agreement' }
        });
    });
});

describe('the receipt of an ordinary subscription', () => {
    it('keeps its plan and vertical, and names no agreement', async () => {
        // Arrange
        const fixture = await paymentFixture();
        const db = getServiceTestDb();
        const [payment] = await db
            .insert(payments)
            .values({
                subscriptionId: fixture.started.subscriptionId,
                amount: 250_000,
                currency: 'ARS',
                status: 'PENDING',
                provider: fixture.link.provider,
                providerFactId: `card-receipt-${crypto.randomUUID()}`,
                factAt: fixture.clock.now()
            })
            .returning();
        if (!payment) throw new Error('Payment missing');

        // Act
        await creditPayment(
            { paymentId: payment.id, chargeCreatedAt: fixture.clock.now() },
            { clock: fixture.clock }
        );

        // Assert
        const [snapshot] = await snapshotsOf(fixture.started.subscriptionId);
        const [plan] = await db
            .select({ slug: plans.slug })
            .from(planVersions)
            .innerJoin(plans, eq(plans.id, planVersions.planId))
            .where(eq(planVersions.id, snapshot?.plan?.planVersionId ?? ''));
        expect(snapshot).toMatchObject({
            amounts: amountsOf(250_000),
            plan: { slug: plan?.slug },
            vertical: 'accommodation',
            cycle: 'monthly'
        });
        expect(Object.keys(snapshot ?? {})).not.toContain('agreement');
    });
});
