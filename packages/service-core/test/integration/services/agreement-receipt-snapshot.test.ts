// HOS-3411 (A4b.17): the receipt of an agreement, by card and by hand, and its fallback read.
import {
    addons,
    addonVersions,
    agreementVersionLines,
    and,
    type DrizzleClient,
    eq,
    inArray,
    plans,
    planVersions,
    privatePlanComplements,
    subscriptions
} from '@repo/db';
import { ReceiptSnapshotSchema } from '@repo/schemas';
import { afterAll, describe, expect, it } from 'vitest';
import { readAgreementReceiptLinesAt } from '../../../src/services/billing/agreement/read-agreement-receipt-lines.js';
import {
    buildChargedReceiptSnapshot,
    buildManualReceiptSnapshot
} from '../../../src/services/billing/payment/receipt-snapshot.js';
import { agreementFixtureNow, seedAgreement } from './agreement-fixtures.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import { threeLines } from './support/agreement-lifecycle-fixtures.js';
import { seedDecrease } from './support/agreement-version-fixtures.js';

const seeded: string[] = [];
afterAll(async () => {
    if (seeded.length > 0)
        await getServiceTestDb()
            .update(subscriptions)
            .set({ status: 'CANCELLED' })
            .where(inArray(subscriptions.userId, seeded));
    await closeServiceTestPool();
});

const DAY_MS = 86_400_000;
const later = (days: number) => new Date(agreementFixtureNow.getTime() + days * DAY_MS);

/** Gives the venue line two units of an add-on. */
async function addVenueComplement(tx: DrizzleClient, versionId: string) {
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
    const [addonId, addonVersionId] = [crypto.randomUUID(), crypto.randomUUID()];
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
    return { slug: addonId, name: 'Extra photos', quantity: 2 };
}

/** Adds a line to one version only. */
async function addExperienceLine(agreementVersionId: string) {
    const [originPlanId, planId, planVersionId] = [
        crypto.randomUUID(),
        crypto.randomUUID(),
        crypto.randomUUID()
    ];
    const plan = { vertical: 'experience' as const, name: 'Private plan' };
    await getServiceTestDb().transaction(async (tx) => {
        await tx.insert(plans).values({ ...plan, id: originPlanId, slug: originPlanId });
        await tx
            .insert(plans)
            .values({ ...plan, id: planId, slug: planId, visibility: 'PRIVATE', originPlanId });
        await tx.insert(planVersions).values({
            id: planVersionId,
            planId,
            vertical: 'experience',
            visibility: 'PRIVATE',
            rank: 0,
            current: false,
            sellable: false,
            trialDays: 0,
            allowsPause: false
        });
        await tx
            .insert(agreementVersionLines)
            .values({ agreementVersionId, vertical: 'experience', planVersionId });
    });
}

/** A committed agreement of three lines, one of them with a complement. */
async function paidAgreement(
    paymentMethod: 'CARD' | 'MANUAL',
    cycle: 'monthly' | 'annual' = 'monthly'
) {
    const db = getServiceTestDb();
    const { agreement, complement } = await db.transaction(async (tx) => {
        const agreement = await seedAgreement({
            tx,
            paymentMethod,
            cycle,
            amountMinor: 9_000,
            lines: threeLines
        });
        return { agreement, complement: await addVenueComplement(tx, agreement.versionId) };
    });
    seeded.push(agreement.userId);
    const payer = async () => {
        const [row] = await db
            .select()
            .from(subscriptions)
            .where(eq(subscriptions.id, agreement.payerId));
        if (!row) throw new Error('Payer missing');
        return row;
    };
    const manualReceipt = async (at: Date, periodStart = at) =>
        buildManualReceiptSnapshot({
            tx: db,
            subscription: await payer(),
            priceAt: at,
            periodStart
        });
    const cardReceipt = async (at: Date, amount: number) =>
        buildChargedReceiptSnapshot({
            tx: db,
            payment: { id: crypto.randomUUID(), amount, currency: 'ARS', addonInstanceId: null },
            subscription: await payer(),
            chargeCreatedAt: at,
            coverageWritten: true
        });
    const named = {
        tradeName: 'Integration agreement',
        lines: [
            { vertical: 'accommodation', planName: 'Private plan', complements: [] },
            { vertical: 'partner', planName: 'Private plan', complements: [] },
            { vertical: 'venue', planName: 'Private plan', complements: [complement] }
        ]
    };
    return { agreement, manualReceipt, cardReceipt, named };
}

const amountsOf = (amountMinor: number, totalSource: string) => ({
    currency: 'ARS',
    subtotalMinor: amountMinor,
    discounts: [],
    totalMinor: amountMinor,
    totalSource
});

describe('AC-12.36 the receipt of an agreement', () => {
    it.each([
        ['monthly', '2027-02-01T03:00:00.000Z'],
        ['annual', '2028-01-01T03:00:00.000Z']
    ] as const)('MANUAL %s: lines, amount of the version, period of its calendar', async (cycle, end) => {
        // Arrange: December 26 in Argentina, past the 15th
        const f = await paidAgreement('MANUAL', cycle);

        // Act
        const snapshot = await f.manualReceipt(agreementFixtureNow);

        // Assert
        expect(snapshot).toEqual({
            schemaVersion: 1,
            amounts: amountsOf(9_000, 'INSTALLMENT_PRICE'),
            plan: null,
            vertical: null,
            cycle,
            period: { start: agreementFixtureNow.toISOString(), end },
            agreement: f.named
        });
        expect(ReceiptSnapshotSchema.parse(snapshot)).toEqual(snapshot);
    });

    it('CARD: the same lines, with what was charged', async () => {
        const f = await paidAgreement('CARD');
        expect(await f.cardReceipt(agreementFixtureNow, 9_000)).toEqual({
            schemaVersion: 1,
            amounts: amountsOf(9_000, 'CHARGED'),
            plan: null,
            vertical: null,
            cycle: 'monthly',
            period: { start: '2026-12-26T12:00:00.000Z', end: '2027-01-26T12:00:00.000Z' },
            agreement: f.named
        });
    });

    it('a late payment is priced at its installment and covers the period it was moved to', async () => {
        const f = await paidAgreement('MANUAL');
        await seedDecrease({
            agreement: f.agreement,
            amountMinor: 6_000,
            status: 'ACTIVE',
            createdAt: later(3)
        });
        const snapshot = await f.manualReceipt(later(1), new Date('2027-03-01T03:00:00.000Z'));
        expect(snapshot).toMatchObject({
            amounts: amountsOf(9_000, 'INSTALLMENT_PRICE'),
            period: { start: '2027-03-01T03:00:00.000Z', end: '2027-04-01T03:00:00.000Z' }
        });
    });
});

describe('AC-12.31 a receipt issued before a decrease', () => {
    it.each([
        'MANUAL',
        'CARD'
    ] as const)('%s keeps its amount and names; the next one changes', async (method) => {
        // Arrange
        const f = await paidAgreement(method);
        const receipt = (at: Date, amount: number) =>
            method === 'MANUAL' ? f.manualReceipt(at) : f.cardReceipt(at, amount);
        const before = await receipt(later(1), 9_000);
        await seedDecrease({
            agreement: f.agreement,
            amountMinor: 6_000,
            status: 'ACTIVE',
            createdAt: later(3)
        });

        // Act
        const after = await receipt(later(4), 6_000);

        // Assert
        expect(before?.amounts?.totalMinor).toBe(9_000);
        expect(after?.amounts?.totalMinor).toBe(6_000);
        expect(after?.agreement).toEqual(f.named);
        // Built again for the first period, it still says the old amount.
        expect((await receipt(later(1), 9_000))?.amounts?.totalMinor).toBe(9_000);
    });
});

describe('the lines of a receipt with no snapshot', () => {
    it('are those of the version in force when the period started', async () => {
        // Arrange: only the second version has an experience line, so each one is recognizable
        const f = await paidAgreement('CARD');
        const versionId = await seedDecrease({
            agreement: f.agreement,
            amountMinor: 6_000,
            status: 'ACTIVE',
            createdAt: later(3)
        });
        await addExperienceLine(versionId);
        const read = (at: Date) =>
            readAgreementReceiptLinesAt({ payerSubscriptionId: f.agreement.payerId, at });

        // Act
        const [old, current] = [await read(later(1)), await read(later(4))];

        // Assert
        expect(old).toEqual({ agreement: f.named, cycle: 'monthly', paymentMethod: 'CARD' });
        expect(current?.agreement.lines.map((line) => line.vertical).sort()).toEqual([
            'accommodation',
            'experience',
            'partner',
            'venue'
        ]);
    });

    it('are still the previous ones while a card decrease is being applied', async () => {
        const f = await paidAgreement('CARD');
        await seedDecrease({
            agreement: f.agreement,
            amountMinor: 6_000,
            status: 'APPLYING',
            createdAt: later(1)
        });
        const read = await readAgreementReceiptLinesAt({
            payerSubscriptionId: f.agreement.payerId,
            at: later(2)
        });
        expect(read?.agreement).toEqual(f.named);
    });

    it('are nothing for a subscription that is not an agreement payer', async () => {
        const f = await paidAgreement('CARD');
        expect(
            await readAgreementReceiptLinesAt({
                payerSubscriptionId: f.agreement.childIds[0] ?? '',
                at: later(1)
            })
        ).toBeNull();
    });
});
