// HOS-3591 (AC-10.1): the admin list and detail say which agreement each row belongs to. The payer
// shows the amount and cycle of its version, the child its private plan version and no price.
import type { DrizzleClient } from '@repo/db';
import { PermissionEnum, VerticalEnum } from '@repo/schemas';
import { afterAll, describe, expect, it } from 'vitest';
import { getAdminSubscriptionDetail } from '../../../src/services/billing/subscription/admin-subscription-detail.service.js';
import { listAdminSubscriptions } from '../../../src/services/billing/subscription/admin-subscription-list.service.js';
import { closeServiceTestPool } from './helpers.js';
import {
    agreementCreatedAt,
    seedAgreementRows,
    withAgreementReads
} from './support/agreement-read-fixtures.js';
import {
    seedCoveragePlanVersion,
    seedCoverageSubscription,
    seedCoverageUser
} from './support/coverage-fixtures.js';

const actor = {
    id: crypto.randomUUID(),
    roles: [],
    permissions: [PermissionEnum.BILLING_SUBSCRIPTION_INSPECT]
};
const clock = { now: () => new Date('2026-12-21T02:30:00.000Z') };

afterAll(closeServiceTestPool);

/** An agreement of accommodation and venue, plus a separate experience subscription. */
async function seedCustomer(tx: DrizzleClient, paymentMethod: 'CARD' | 'MANUAL' = 'CARD') {
    const { userId } = await seedCoverageUser(tx);
    const agreement = await seedAgreementRows(tx, {
        userId,
        paymentMethod,
        payerStatus: 'ACTIVE',
        amountMinor: 7_350_000,
        cycle: 'annual',
        lines: [{ vertical: VerticalEnum.ACCOMMODATION }, { vertical: VerticalEnum.VENUE }]
    });
    const separate = await seedCoverageSubscription(tx, {
        userId,
        vertical: VerticalEnum.EXPERIENCE,
        ...(await seedCoveragePlanVersion(tx, VerticalEnum.EXPERIENCE)),
        status: 'ACTIVE'
    });
    return { userId, agreement, separateId: separate.subscriptionId };
}

const list = (input: { readonly q: string; readonly vertical?: VerticalEnum }) =>
    listAdminSubscriptions({ actor, page: 1, pageSize: 20, ...input });

describe('HOS-3591 the admin list names the agreement of each row (AC-10.1)', () => {
    it.each([
        'CARD',
        'MANUAL'
    ] as const)('%s: payer and children carry it, the separate subscription does not', async (paymentMethod) => {
        await withAgreementReads(async (tx) => {
            // Arrange: another customer with an agreement of their own.
            const { userId, agreement, separateId } = await seedCustomer(tx, paymentMethod);
            const other = await seedCustomer(tx);

            // Act
            const { items, total } = await list({ q: userId });

            // Assert
            expect(total).toBe(4);
            expect(items).toHaveLength(4);
            const byId = new Map(items.map((item) => [item.id, item]));
            expect(byId.get(agreement.payerId)).toMatchObject({
                agreementId: agreement.agreementId,
                class: 'ACUERDO',
                vertical: null,
                plan: null,
                cycle: 'annual',
                paymentMethod,
                createdAt: agreementCreatedAt
            });
            for (const child of agreement.children)
                expect(byId.get(child.subscriptionId)).toMatchObject({
                    agreementId: agreement.agreementId,
                    class: 'PRINCIPAL',
                    vertical: child.vertical,
                    plan: { planId: child.planId, planVersionId: child.planVersionId },
                    cycle: null,
                    paymentMethod: 'AGREEMENT'
                });
            expect(byId.get(separateId)).toMatchObject({
                agreementId: null,
                vertical: 'experience',
                cycle: 'monthly',
                paymentMethod: 'CARD'
            });
            expect(other.agreement.agreementId).not.toBe(agreement.agreementId);
        });
    });

    it('the vertical filter keeps leaving the payer out and the child in', async () => {
        await withAgreementReads(async (tx) => {
            // Arrange
            const { userId, agreement } = await seedCustomer(tx);

            // Act
            const { items, total } = await list({ q: userId, vertical: VerticalEnum.VENUE });

            // Assert
            expect(total).toBe(1);
            expect(items.map(({ id, agreementId }) => ({ id, agreementId }))).toEqual([
                { id: agreement.children[1]?.subscriptionId, agreementId: agreement.agreementId }
            ]);
        });
    });
});

describe('HOS-3591 the admin detail names the agreement (AC-10.1)', () => {
    const detail = (subscriptionId: string) =>
        getAdminSubscriptionDetail({ actor, subscriptionId }, { clock });

    it('a payer: no plan, option nor vertical, and the terms of its version', async () => {
        await withAgreementReads(async (tx) => {
            const { agreement } = await seedCustomer(tx);

            expect(await detail(agreement.payerId)).toMatchObject({
                agreementId: agreement.agreementId,
                class: 'ACUERDO',
                vertical: null,
                plan: null,
                planVersion: null,
                cycle: 'annual',
                price: { amountMinor: 7_350_000, currency: 'ARS', cycle: 'annual' }
            });
        });
    });

    it('a child: its private version and no price', async () => {
        await withAgreementReads(async (tx) => {
            const { agreement } = await seedCustomer(tx);
            const [child] = agreement.children;
            if (!child) throw new Error('child expected');

            expect(await detail(child.subscriptionId)).toMatchObject({
                agreementId: agreement.agreementId,
                class: 'PRINCIPAL',
                vertical: 'accommodation',
                planVersion: { id: child.planVersionId },
                cycle: null,
                price: null
            });
        });
    });

    it('a separate subscription: no agreement, and its own price', async () => {
        await withAgreementReads(async (tx) => {
            const { separateId } = await seedCustomer(tx);

            expect(await detail(separateId)).toMatchObject({
                agreementId: null,
                cycle: 'monthly',
                price: { amountMinor: 250_000, currency: 'ARS', cycle: 'monthly' }
            });
        });
    });
});
