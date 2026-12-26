import { billingOptions, eq, plans, planVersions, subscriptions, users } from '@repo/db';
import { afterAll, expect, it, vi } from 'vitest';
import {
    resolveAuthorizationTerms,
    resolveGraceDays
} from '../../../src/services/billing/agreement/resolve-authorization-terms.ts';
import { buildProviderReason } from '../../../src/services/billing/plan-display-name.ts';
import { seedAgreement } from './agreement-fixtures.ts';
import { closeServiceTestPool, withServiceTestTransaction } from './helpers.ts';

afterAll(closeServiceTestPool);

it.each([
    'CARD',
    'MANUAL'
] as const)('reads %s agreement terms from its version and never from a child plan', async (paymentMethod) => {
    await withServiceTestTransaction(async (tx) => {
        const f = await seedAgreement({
            tx,
            paymentMethod,
            cycle: 'annual',
            amountMinor: 123456,
            graceDays: 13
        });
        expect(await resolveAuthorizationTerms({ tx, subscriptionId: f.payerId })).toEqual({
            paymentMethod,
            amountMinor: 123456,
            currency: 'ARS',
            cycle: 'annual',
            cycleMonths: 12,
            reason: 'Hospeda · Integration agreement'
        });
        const [subscription] = await tx
            .select()
            .from(subscriptions)
            .where(eq(subscriptions.id, f.payerId));
        if (!subscription) throw new Error('Missing fixture');
        const policy = vi.fn();
        if (paymentMethod === 'CARD')
            expect(await resolveGraceDays({ tx, subscription }, policy)).toBe(13);
        else
            await expect(resolveGraceDays({ tx, subscription }, policy)).rejects.toThrow(
                'calendar'
            );
        expect(policy).not.toHaveBeenCalled();
        await expect(
            resolveAuthorizationTerms({ tx, subscriptionId: f.childIds[0] ?? '' })
        ).rejects.toThrow('not a child');
    });
});

it.each([
    'CARD',
    'MANUAL'
] as const)('keeps %s principal option terms, provider description and plan policy behavior', async (paymentMethod) => {
    await withServiceTestTransaction(async (tx) => {
        const userId = crypto.randomUUID();
        const planId = crypto.randomUUID();
        const planVersionId = crypto.randomUUID();
        const billingOptionId = crypto.randomUUID();
        const id = crypto.randomUUID();
        const plan = { id: planId, slug: planId, name: 'Terms fixture', vertical: 'venue' };
        await tx
            .insert(users)
            .values({ id: userId, slug: userId, email: `${userId}@example.test` });
        await tx.insert(plans).values(plan);
        await tx.insert(planVersions).values({
            id: planVersionId,
            planId,
            vertical: 'venue',
            rank: 0,
            current: false,
            sellable: false,
            trialDays: 0,
            allowsPause: false
        });
        await tx.insert(billingOptions).values({
            id: billingOptionId,
            planVersionId,
            cycle: 'quarterly',
            amount: 34567,
            currency: 'ARS'
        });
        const [subscription] = await tx
            .insert(subscriptions)
            .values({
                id,
                userId,
                planVersionId,
                billingOptionId,
                class: 'PRINCIPAL',
                paymentMethod,
                status: 'ACTIVE',
                vertical: 'venue'
            })
            .returning();
        if (!subscription) throw new Error('Missing fixture');
        expect(await resolveAuthorizationTerms({ tx, subscriptionId: id })).toEqual({
            paymentMethod,
            amountMinor: 34567,
            currency: 'ARS',
            cycle: 'quarterly',
            cycleMonths: 3,
            reason: await buildProviderReason({ vertical: 'venue', plan })
        });
        const policy = vi.fn().mockResolvedValue({
            graceDays: 19,
            allowsPause: false,
            current: false,
            sellable: false
        });
        expect(await resolveGraceDays({ tx, subscription }, policy)).toBe(19);
        expect(policy).toHaveBeenCalledWith({ planVersionId });
        await expect(resolveGraceDays({ tx, subscription })).rejects.toMatchObject({
            reason: 'PLAN_POLICY_NOT_REGISTERED'
        });
        await expect(
            resolveGraceDays({ tx, subscription: { ...subscription, planVersionId: null } }, policy)
        ).rejects.toMatchObject({ reason: 'SUBSCRIPTION_PLAN_VERSION_MISSING' });
    });
});
