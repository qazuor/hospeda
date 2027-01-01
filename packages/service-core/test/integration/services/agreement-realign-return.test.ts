/**
 * The realign of a closed child whose customer covered the same thing meanwhile (AC-1.7 and AC-1.9
 * applied to AC-6.12): the act is refused with a typed reason and writes nothing.
 */
import { eq, reconciliationMarks, subscriptions, users, venues } from '@repo/db';
import { PermissionEnum, type VerticalValue } from '@repo/schemas';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { realignAgreementChildren } from '../../../src/services/billing/agreement/realign-agreement-children.service.js';
import { openReconciliationMark } from '../../../src/services/billing/reconciliation/open-reconciliation-mark.service.js';
import { startSubscription } from '../../../src/services/billing/subscription/start-subscription.service.js';
import { driftChild, agreementFixtureNow as now, seedAgreement } from './agreement-fixtures.js';
import { closeServiceTestPool, getServiceTestDb, seedVenue } from './helpers.js';
import {
    liveRows,
    recordingPorts,
    retirePurchases,
    returnUrl,
    seedCustomer,
    seedOption,
    seedPurchaseDeadlines,
    settle,
    written
} from './support/agreement-purchase-fixtures.js';
import { waitForBlockedBackends } from './support/lock-waiters.js';
import { seedPermanentGrant } from './support/permanent-grant-fixtures.js';
import { seedComplement, seedScopedAddon } from './support/scoped-complement-fixtures.js';

const STAFF_ID = '22222222-2222-4222-8222-222222222233';
const actor = { id: STAFF_ID, roles: [], permissions: [PermissionEnum.BILLING_MANAGE_AGREEMENTS] };

beforeAll(async () => {
    await seedPurchaseDeadlines();
    await getServiceTestDb()
        .insert(users)
        .values({ id: STAFF_ID, slug: 'realign-return', email: 'realign-return@example.test' })
        .onConflictDoNothing();
});
afterEach(retirePurchases);
afterAll(closeServiceTestPool);

type Line = { readonly vertical: VerticalValue; readonly inheritsTouristVip?: boolean };

/** Commits an ACTIVE agreement whose first child ended by itself, with its mark open. */
async function seedClosedChild(lines: readonly [Line, ...Line[]]) {
    const userId = await seedCustomer();
    const db = getServiceTestDb();
    const agreement = await db.transaction((tx) => seedAgreement({ tx, userId, lines }));
    const childId = agreement.childIds[0] as string;
    await driftChild({ tx: db, childId, status: 'CANCELLED' });
    await db.transaction((tx) =>
        openReconciliationMark({
            tx,
            subject: { kind: 'SUBSCRIPTION', subscriptionId: childId },
            reason: 'HIJA_DE_ACUERDO_DESALINEADA',
            actor: { type: 'job' },
            correlationId: crypto.randomUUID()
        })
    );
    return { userId, childId, agreement };
}

const vipOption = () =>
    seedOption({ vertical: 'accommodation', paymentMethods: ['CARD'], inheritsTouristVip: true });

const buy = (input: { readonly userId: string; readonly billingOptionId: string }) =>
    startSubscription({ ...input, returnUrl }, recordingPorts().ports);

const realign = (agreementId: string) => realignAgreementChildren({ actor, agreementId, now });

const openMarks = async (childId: string) =>
    (
        await getServiceTestDb()
            .select({ liftedAt: reconciliationMarks.liftedAt })
            .from(reconciliationMarks)
            .where(eq(reconciliationMarks.subscriptionId, childId))
    ).filter((mark) => mark.liftedAt === null).length;

describe('a closed tourist child and an own plan that inherits Tourist VIP', () => {
    it('refuses, naming the plan, and writes nothing: neither the child nor its sibling', async () => {
        const f = await seedClosedChild([{ vertical: 'tourist' }, { vertical: 'venue' }]);
        const sibling = f.agreement.childIds[1] as string;
        await driftChild({ tx: getServiceTestDb(), childId: sibling, status: 'SUSPENDED' });
        const bought = await buy({ userId: f.userId, billingOptionId: await vipOption() });
        const before = await written(f.userId);

        const { error } = await settle(realign(f.agreement.agreementId));

        expect(error).toMatchObject({
            code: 'VALIDATION_ERROR',
            reason: 'AGREEMENT_TOURIST_VIP_REDUNDANT',
            details: { inheritingSubscriptionId: bought.subscriptionId }
        });
        expect(await written(f.userId)).toEqual(before);
        expect(await openMarks(f.childId)).toBe(1);
    });

    it('brings the child back next to an own plan without the inheritance', async () => {
        const f = await seedClosedChild([{ vertical: 'tourist' }]);
        const billingOptionId = await seedOption({
            vertical: 'accommodation',
            paymentMethods: ['CARD']
        });
        await buy({ userId: f.userId, billingOptionId });

        const { realigned } = await realign(f.agreement.agreementId);

        expect(realigned).toEqual([{ childId: f.childId, from: 'CANCELLED', to: 'ACTIVE' }]);
        expect(await openMarks(f.childId)).toBe(0);
    });

    it('brings the child back when the own plan already ended', async () => {
        const f = await seedClosedChild([{ vertical: 'tourist' }]);
        const bought = await buy({ userId: f.userId, billingOptionId: await vipOption() });
        await getServiceTestDb()
            .update(subscriptions)
            .set({ status: 'CANCELLED' })
            .where(eq(subscriptions.id, bought.subscriptionId));

        const { realigned } = await realign(f.agreement.agreementId);

        expect(realigned).toHaveLength(1);
    });

    it('does not look at the own plans of another customer', async () => {
        const f = await seedClosedChild([{ vertical: 'tourist' }]);
        await buy({ userId: await seedCustomer(), billingOptionId: await vipOption() });

        const { realigned } = await realign(f.agreement.agreementId);

        expect(realigned).toHaveLength(1);
    });

    it('repairs a drifted child that is still live without applying the refusal', async () => {
        const f = await seedClosedChild([{ vertical: 'tourist' }]);
        await buy({ userId: f.userId, billingOptionId: await vipOption() });
        await getServiceTestDb()
            .update(subscriptions)
            .set({ status: 'SUSPENDED' })
            .where(eq(subscriptions.id, f.childId));

        const { realigned } = await realign(f.agreement.agreementId);

        expect(realigned).toEqual([{ childId: f.childId, from: 'SUSPENDED', to: 'ACTIVE' }]);
    });

    it('leaves the closed child of an ended agreement alone, without refusing', async () => {
        const userId = await seedCustomer();
        const agreement = await getServiceTestDb().transaction((tx) =>
            seedAgreement({ tx, userId, state: 'CANCELLED', lines: [{ vertical: 'tourist' }] })
        );
        await buy({ userId, billingOptionId: await vipOption() });

        await expect(realign(agreement.agreementId)).resolves.toEqual({ realigned: [] });
    });

    it('brings back a child of another vertical next to the same own plan', async () => {
        const f = await seedClosedChild([{ vertical: 'venue' }]);
        await buy({ userId: f.userId, billingOptionId: await vipOption() });

        const { realigned } = await realign(f.agreement.agreementId);

        expect(realigned).toHaveLength(1);
    });

    it.each([
        ['tourist', 'accommodation'],
        ['accommodation', 'tourist']
    ] as const)('never lets the other lines of its own agreement block a %s child', async (closed, sibling) => {
        const line = (vertical: 'tourist' | 'accommodation') => ({
            vertical,
            inheritsTouristVip: vertical === 'accommodation'
        });
        const f = await seedClosedChild([line(closed), line(sibling)]);

        const { realigned } = await realign(f.agreement.agreementId);

        expect(realigned).toEqual([{ childId: f.childId, from: 'CANCELLED', to: 'ACTIVE' }]);
    });
});

describe('a closed child whose vertical the customer covered alone', () => {
    it('answers 409 with the blocking subscription instead of a unique violation', async () => {
        const f = await seedClosedChild([{ vertical: 'venue' }]);
        const billingOptionId = await seedOption({ vertical: 'venue', paymentMethods: ['CARD'] });
        const bought = await buy({ userId: f.userId, billingOptionId });
        const before = await written(f.userId);

        const { error } = await settle(realign(f.agreement.agreementId));

        expect(error).toMatchObject({
            code: 'ALREADY_EXISTS',
            reason: 'AGREEMENT_VERTICAL_HAS_LIVE_SUBSCRIPTION',
            details: {
                blocking: [
                    {
                        kind: 'SUBSCRIPTION',
                        id: bought.subscriptionId,
                        vertical: 'venue',
                        status: 'PENDING_AUTHORIZATION',
                        paymentMethod: 'CARD'
                    }
                ]
            }
        });
        expect(await written(f.userId)).toEqual(before);
        expect(await openMarks(f.childId)).toBe(1);
    });

    it('answers 409 when a child that inherits Tourist VIP returns next to an own tourist plan', async () => {
        const f = await seedClosedChild([{ vertical: 'accommodation', inheritsTouristVip: true }]);
        const billingOptionId = await seedOption({ vertical: 'tourist', paymentMethods: ['CARD'] });
        await buy({ userId: f.userId, billingOptionId });

        const { error } = await settle(realign(f.agreement.agreementId));

        expect(error).toMatchObject({
            code: 'ALREADY_EXISTS',
            reason: 'AGREEMENT_VERTICAL_HAS_LIVE_SUBSCRIPTION'
        });
    });

    it('brings a child without the inheritance back next to an own tourist plan', async () => {
        const f = await seedClosedChild([{ vertical: 'venue' }]);
        const billingOptionId = await seedOption({ vertical: 'tourist', paymentMethods: ['CARD'] });
        await buy({ userId: f.userId, billingOptionId });

        const { realigned } = await realign(f.agreement.agreementId);

        expect(realigned).toHaveLength(1);
    });

    it('answers 409 when an own live complement covers a listing of the vertical', async () => {
        const f = await seedClosedChild([{ vertical: 'venue' }]);
        const complementId = await getServiceTestDb().transaction(async (tx) => {
            const { venueId } = await seedVenue(tx);
            await tx.update(venues).set({ ownerId: f.userId }).where(eq(venues.id, venueId));
            const id = await seedComplement(tx, { userId: f.userId });
            await seedScopedAddon(tx, {
                ownerId: f.userId,
                scopeType: 'LISTING',
                complementSubscriptionId: id,
                targetId: venueId
            });
            return id;
        });
        const before = await written(f.userId);

        const { error } = await settle(realign(f.agreement.agreementId));

        expect(error).toMatchObject({
            code: 'ALREADY_EXISTS',
            reason: 'AGREEMENT_VERTICAL_HAS_LIVE_SUBSCRIPTION',
            details: {
                blocking: [
                    {
                        kind: 'SUBSCRIPTION',
                        id: complementId,
                        vertical: 'venue',
                        status: 'ACTIVE',
                        paymentMethod: 'CARD'
                    }
                ]
            }
        });
        expect(await written(f.userId)).toEqual(before);
        expect(await openMarks(f.childId)).toBe(1);
    });

    it('answers 409 when a permanent grant covers the vertical', async () => {
        const f = await seedClosedChild([{ vertical: 'venue' }]);
        const { grantId } = await getServiceTestDb().transaction((tx) =>
            seedPermanentGrant(tx, {
                beneficiaryUserId: f.userId,
                grantedBy: STAFF_ID,
                anchors: [{ vertical: 'venue' }]
            })
        );

        const { error } = await settle(realign(f.agreement.agreementId));

        expect(error).toMatchObject({
            code: 'ALREADY_EXISTS',
            reason: 'AGREEMENT_VERTICAL_HAS_PERMANENT_GRANT',
            details: { blocking: [{ kind: 'PERMANENT_GRANT', id: grantId, vertical: 'venue' }] }
        });
    });
});

describe('the purchase and the realign at the same time, in two real transactions', () => {
    it('the realign first: the purchase waits for it and refuses', async () => {
        const f = await seedClosedChild([{ vertical: 'tourist' }]);
        const billingOptionId = await vipOption();
        let purchase: ReturnType<typeof settle> | undefined;

        await getServiceTestDb().transaction(async (tx) => {
            await realignAgreementChildren({
                actor,
                agreementId: f.agreement.agreementId,
                now,
                db: tx
            });
            purchase = settle(buy({ userId: f.userId, billingOptionId }));
            await waitForBlockedBackends(1);
        });

        expect((await purchase)?.error).toMatchObject({
            reason: 'AGREEMENT_TOURIST_VIP_REDUNDANT'
        });
        expect(await liveRows(f.userId)).toEqual([
            'ACUERDO:null:ACTIVE',
            'PRINCIPAL:tourist:ACTIVE'
        ]);
    });

    it('the purchase first: the realign waits for it and refuses', async () => {
        const f = await seedClosedChild([{ vertical: 'tourist' }]);
        const billingOptionId = await vipOption();
        const db = getServiceTestDb();
        let purchase: ReturnType<typeof settle> | undefined;
        let act: ReturnType<typeof settle> | undefined;

        // A third session holds the customer's row: the purchase queues first, the realign after.
        await db.transaction(async (tx) => {
            await tx
                .select({ id: users.id })
                .from(users)
                .where(eq(users.id, f.userId))
                .for('no key update');
            purchase = settle(buy({ userId: f.userId, billingOptionId }));
            await waitForBlockedBackends(1);
            act = settle(realign(f.agreement.agreementId));
            await waitForBlockedBackends(2);
        });

        expect((await purchase)?.error).toBeUndefined();
        expect((await act)?.error).toMatchObject({ reason: 'AGREEMENT_TOURIST_VIP_REDUNDANT' });
        expect(await liveRows(f.userId)).toEqual([
            'ACUERDO:null:ACTIVE',
            'PRINCIPAL:accommodation:PENDING_AUTHORIZATION'
        ]);
    });
});
