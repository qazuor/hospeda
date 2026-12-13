/**
 * HOS-2780 AC-6 (subscription row of the 7.3 table), AC-7 and AC-13a:
 * `subscription` facts become `subscription.created` and `subscription.status_changed`;
 * a `LAPIDA` never emits; partners emit normally. `subscription.plan_changed` lives in
 * `translate-subscription-fact-plan-changed.test.ts`.
 */
import { describe, expect, it } from 'vitest';
import { IntegrationFactUndecidedError } from '../../../../src/services/integration';
import {
    ADDON_ID,
    ADDON_INSTANCE_ID,
    COMPLEMENT_ID,
    type FakeBillingWorld,
    MONTHLY,
    MONTHLY_REF,
    OPTION_ID,
    SUBJECT,
    SUBSCRIPTION_ID,
    SUCCESSOR_ID,
    USER_ID
} from './billing-test-kit';
import { ROOT_ID, ROW, translate, WORLD } from './subscription-fact-test-kit';
import { CAPTURED_AT, expectContractValid, FACT_ID, TXID } from './translator-test-kit';

describe('translateSubscriptionFact — subscription.created', () => {
    it('INSERT of a PRINCIPAL → subscription.created with its PlanRef and chain', async () => {
        // Arrange
        const next = { ...ROW, status: 'PENDING_AUTHORIZATION', succeeds_id: ROOT_ID };

        // Act
        const { drafts, calls } = await translate({
            tableName: 'subscription',
            rowId: SUBSCRIPTION_ID,
            op: 'INSERT',
            next
        });

        // Assert
        expect(drafts).toHaveLength(1);
        expect(expectContractValid(drafts[0])).toEqual({
            type: 'subscription.created',
            occurredAt: new Date(ROW.created_at),
            subject: SUBJECT,
            naturalKey: `subscription.created:${SUBSCRIPTION_ID}`,
            data: {
                subscriptionId: SUBSCRIPTION_ID,
                class: 'PRINCIPAL',
                chainId: ROOT_ID,
                succeedsSubscriptionId: ROOT_ID,
                plan: MONTHLY_REF,
                addon: null,
                paymentMethod: 'CARD',
                status: 'PENDING_AUTHORIZATION'
            }
        });
        // The list price is read as of this fact (spec 7.4).
        expect(calls).toContain(`readPlanOption:${OPTION_ID}@${FACT_ID}`);
    });

    it('INSERT of a COMPLEMENTO → subscription.created with its addon, own chain', async () => {
        // Arrange
        const world: FakeBillingWorld = {
            complements: {
                [COMPLEMENT_ID]: {
                    addonInstanceId: ADDON_INSTANCE_ID,
                    addonId: ADDON_ID,
                    slug: 'destacado',
                    name: 'Destacado',
                    chargeKind: 'PERIODICO',
                    cycle: 'monthly',
                    price: 90000
                }
            }
        };
        const next = {
            ...ROW,
            id: COMPLEMENT_ID,
            class: 'COMPLEMENTO',
            status: 'PENDING_AUTHORIZATION',
            plan_version_id: null,
            billing_option_id: null
        };

        // Act
        const { drafts } = await translate({
            tableName: 'subscription',
            rowId: COMPLEMENT_ID,
            op: 'INSERT',
            next,
            world
        });

        // Assert
        expect(expectContractValid(drafts[0])).toEqual({
            type: 'subscription.created',
            occurredAt: new Date(ROW.created_at),
            subject: SUBJECT,
            naturalKey: `subscription.created:${COMPLEMENT_ID}`,
            data: {
                subscriptionId: COMPLEMENT_ID,
                class: 'COMPLEMENTO',
                chainId: COMPLEMENT_ID,
                succeedsSubscriptionId: null,
                plan: null,
                addon: {
                    addonId: ADDON_ID,
                    slug: 'destacado',
                    name: 'Destacado',
                    chargeKind: 'PERIODICO',
                    cycle: 'monthly',
                    priceMinor: 90000
                },
                paymentMethod: 'CARD',
                status: 'PENDING_AUTHORIZATION'
            }
        });
    });

    it('a partner subscription emits like any other (AC-13a)', async () => {
        // Arrange
        const partnerOption = { ...MONTHLY, vertical: 'partner' };
        const world: FakeBillingWorld = { ...WORLD, options: { [OPTION_ID]: partnerOption } };
        const next = { ...ROW, vertical: 'partner', payment_method: 'MANUAL' };

        // Act
        const { drafts } = await translate({
            tableName: 'subscription',
            rowId: SUBSCRIPTION_ID,
            op: 'INSERT',
            next,
            world
        });

        // Assert
        const draft = expectContractValid(drafts[0]);
        expect(draft.subject).toEqual({ userId: USER_ID, vertical: 'partner' });
        expect(draft.data).toMatchObject({
            paymentMethod: 'MANUAL',
            plan: { ...MONTHLY_REF, vertical: 'partner' }
        });
    });

    it('a COMPLEMENTO without its addon instance fails the fact instead of guessing', async () => {
        const next = { ...ROW, id: COMPLEMENT_ID, class: 'COMPLEMENTO' };
        await expect(
            translate({
                tableName: 'subscription',
                rowId: COMPLEMENT_ID,
                op: 'INSERT',
                next,
                world: {}
            })
        ).rejects.toBeInstanceOf(IntegrationFactUndecidedError);
    });
});

describe('translateSubscriptionFact — LAPIDA (AC-7)', () => {
    const tombstone = {
        ...ROW,
        class: 'LAPIDA',
        status: 'CANCELLED',
        user_id: null,
        vertical: null,
        payment_method: null
    };

    it('INSERT of a LAPIDA → nothing', async () => {
        const { drafts } = await translate({
            tableName: 'subscription',
            rowId: SUBSCRIPTION_ID,
            op: 'INSERT',
            next: tombstone
        });
        expect(drafts).toEqual([]);
    });

    it('any UPDATE of a LAPIDA → nothing, even with an owner', async () => {
        const old = { ...tombstone, user_id: USER_ID, vertical: 'accommodation' };
        const { drafts } = await translate({
            tableName: 'subscription',
            rowId: SUBSCRIPTION_ID,
            op: 'UPDATE',
            old,
            next: { ...old, succeeded_by_id: SUCCESSOR_ID }
        });
        expect(drafts).toEqual([]);
    });
});

describe('translateSubscriptionFact — subscription.status_changed', () => {
    it('status changed → status_changed with the reason and service end of the same write', async () => {
        // Arrange
        const next = {
            ...ROW,
            status: 'CANCEL_SCHEDULED',
            cancellation_reason: 'TOO_EXPENSIVE',
            service_ends_at: '2027-01-04T15:02:11.123456+00:00'
        };

        // Act
        const { drafts } = await translate({
            tableName: 'subscription',
            rowId: SUBSCRIPTION_ID,
            op: 'UPDATE',
            old: ROW,
            next
        });

        // Assert
        expect(drafts).toHaveLength(1);
        expect(expectContractValid(drafts[0])).toEqual({
            type: 'subscription.status_changed',
            occurredAt: CAPTURED_AT,
            subject: SUBJECT,
            naturalKey: `subscription.status_changed:${SUBSCRIPTION_ID}:ACTIVE:CANCEL_SCHEDULED:${TXID}:${FACT_ID}`,
            data: {
                subscriptionId: SUBSCRIPTION_ID,
                chainId: ROOT_ID,
                from: 'ACTIVE',
                to: 'CANCEL_SCHEDULED',
                cancellationReason: 'TOO_EXPENSIVE',
                serviceEndsAt: '2027-01-04T15:02:11.123Z'
            }
        });
    });

    it('a COMPLEMENTO status change emits too, on its own chain', async () => {
        const old = {
            ...ROW,
            id: COMPLEMENT_ID,
            class: 'COMPLEMENTO',
            status: 'PENDING_AUTHORIZATION'
        };
        const { drafts } = await translate({
            tableName: 'subscription',
            rowId: COMPLEMENT_ID,
            op: 'UPDATE',
            old,
            next: { ...old, status: 'ACTIVE' }
        });
        expect(expectContractValid(drafts[0]).data).toMatchObject({
            subscriptionId: COMPLEMENT_ID,
            chainId: COMPLEMENT_ID,
            from: 'PENDING_AUTHORIZATION',
            to: 'ACTIVE',
            cancellationReason: null,
            serviceEndsAt: null
        });
    });
});
