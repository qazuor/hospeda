import { courtesyGrants, eq, subscriptionPauses, subscriptions } from '@repo/db';
import { VerticalEnum } from '@repo/schemas';
import { afterAll, describe, expect, it } from 'vitest';
import { resolveCourtesySources } from '../../../src/services/billing/coverage/courtesy-sources.js';
import { evaluateS37Guards } from '../../../src/services/billing/plan-migration/plan-migration-s37-guards.js';
import { applyScheduledChangeInTx } from '../../../src/services/billing/subscription/apply-scheduled-change.service.js';
import { readPauseQuota } from '../../../src/services/billing/subscription/pause-quota.js';
import { agreementFixtureNow, seedAgreement } from './agreement-fixtures.ts';
import { closeServiceTestPool, getServiceTestDb } from './helpers.ts';
import {
    seedCoveragePlanVersion,
    seedCoverageSubscription,
    seedCoverageUser
} from './support/coverage-fixtures.js';
import { seedScheduledChange } from './support/scheduled-change-fixtures.js';

afterAll(closeServiceTestPool);
const now = agreementFixtureNow;
const clock = { now: () => now };

async function seedPrincipal(input: {
    readonly vertical?: string;
    readonly status?: string;
}): Promise<{ readonly subscriptionId: string; readonly userId: string }> {
    return getServiceTestDb().transaction(async (tx) => {
        const { userId } = await seedCoverageUser(tx);
        const { planVersionId, billingOptionId } = await seedCoveragePlanVersion(
            tx,
            input.vertical ?? 'venue'
        );
        const { subscriptionId } = await seedCoverageSubscription(tx, {
            userId,
            vertical: input.vertical ?? 'venue',
            planVersionId,
            billingOptionId,
            status: input.status ?? 'ACTIVE'
        });
        return { subscriptionId, userId };
    });
}

describe('agreement selectors exclude children (AC-6.6)', () => {
    it('S37 guards skip a child but proceed a principal', async () => {
        const base = {
            reason: 'RETIREMENT',
            migrationCancelled: false,
            scopeStatus: 'PENDIENTE',
            hasQueuedChange: false,
            targetOffersCycle: true,
            applicationDate: new Date('2026-12-31T00:00:00.000Z'),
            today: new Date('2026-12-25T00:00:00.000Z')
        };
        expect(
            evaluateS37Guards({
                ...base,
                subscription: {
                    class: 'PRINCIPAL',
                    status: 'ACTIVE',
                    paymentMethod: 'AGREEMENT',
                    successionInProgress: false
                }
            })
        ).toEqual({ verdict: 'SKIPPED', reason: 'NOT_PRINCIPAL' });

        expect(
            evaluateS37Guards({
                ...base,
                subscription: {
                    class: 'PRINCIPAL',
                    status: 'ACTIVE',
                    paymentMethod: 'CARD',
                    successionInProgress: false
                }
            })
        ).toEqual({ verdict: 'PROCEED' });
    });

    it('pause quota never counts a child but counts a principal', async () => {
        const agreement = await getServiceTestDb().transaction(async (tx) =>
            seedAgreement({ tx, state: 'ACTIVE', lines: [{ vertical: 'venue' }] })
        );
        const childId = agreement.childIds[0];
        if (!childId) throw new Error('Fixture has no child');
        await getServiceTestDb()
            .insert(subscriptionPauses)
            .values({
                subscriptionId: childId,
                reason: 'CUSTOMER_REQUEST',
                requestedMonths: 2,
                startsAt: now,
                expectedEndAt: new Date(now.getTime() + 60 * 86_400_000)
            });
        expect(
            await readPauseQuota({
                tx: getServiceTestDb(),
                userId: agreement.userId,
                vertical: 'venue',
                now
            })
        ).toEqual({ pausesInWindow: 0, monthsInWindow: 0 });

        const principal = await seedPrincipal({ vertical: 'venue' });
        await getServiceTestDb()
            .insert(subscriptionPauses)
            .values({
                subscriptionId: principal.subscriptionId,
                reason: 'CUSTOMER_REQUEST',
                requestedMonths: 2,
                startsAt: now,
                expectedEndAt: new Date(now.getTime() + 60 * 86_400_000)
            });
        expect(
            await readPauseQuota({
                tx: getServiceTestDb(),
                userId: principal.userId,
                vertical: 'venue',
                now
            })
        ).toEqual({ pausesInWindow: 1, monthsInWindow: 2 });
    });

    it('courtesy sources never emit a child but emit a principal', async () => {
        const agreement = await getServiceTestDb().transaction(async (tx) =>
            seedAgreement({ tx, state: 'ACTIVE', lines: [{ vertical: 'venue' }] })
        );
        const childId = agreement.childIds[0];
        if (!childId) throw new Error('Fixture has no child');
        await getServiceTestDb()
            .update(subscriptions)
            .set({ status: 'PAUSED' })
            .where(eq(subscriptions.id, childId));
        await getServiceTestDb()
            .insert(subscriptionPauses)
            .values({
                subscriptionId: childId,
                reason: 'COURTESY',
                startsAt: now,
                expectedEndAt: new Date(now.getTime() + 30 * 86_400_000)
            });
        await getServiceTestDb()
            .insert(courtesyGrants)
            .values({
                beneficiaryUserId: agreement.userId,
                grantedBy: agreement.userId,
                subscriptionId: childId,
                months: 2,
                startsAt: now,
                endsAt: new Date(now.getTime() + 30 * 86_400_000),
                reason: 'courtesy-test'
            });
        expect(
            (
                await resolveCourtesySources({
                    userId: agreement.userId,
                    vertical: VerticalEnum.VENUE,
                    ports: { clock },
                    tx: getServiceTestDb()
                })
            ).sources
        ).toEqual([]);

        const principal = await seedPrincipal({ vertical: 'venue', status: 'PAUSED' });
        await getServiceTestDb()
            .insert(subscriptionPauses)
            .values({
                subscriptionId: principal.subscriptionId,
                reason: 'COURTESY',
                startsAt: now,
                expectedEndAt: new Date(now.getTime() + 30 * 86_400_000)
            });
        await getServiceTestDb()
            .insert(courtesyGrants)
            .values({
                beneficiaryUserId: principal.userId,
                grantedBy: principal.userId,
                subscriptionId: principal.subscriptionId,
                months: 2,
                startsAt: now,
                endsAt: new Date(now.getTime() + 30 * 86_400_000),
                reason: 'courtesy-test'
            });
        expect(
            (
                await resolveCourtesySources({
                    userId: principal.userId,
                    vertical: VerticalEnum.VENUE,
                    ports: { clock },
                    tx: getServiceTestDb()
                })
            ).sources
        ).toHaveLength(1);
    });

    it('scheduled changes never apply to a child but apply to a principal', async () => {
        const agreement = await getServiceTestDb().transaction(async (tx) =>
            seedAgreement({ tx, state: 'ACTIVE', lines: [{ vertical: 'venue' }] })
        );
        const childId = agreement.childIds[0];
        if (!childId) throw new Error('Fixture has no child');
        expect(
            await getServiceTestDb().transaction((tx) =>
                applyScheduledChangeInTx({ subscriptionId: childId, now, tx })
            )
        ).toMatchObject({ outcome: 'NOT_APPLICABLE', reason: 'NOT_PRINCIPAL' });

        const principal = await seedPrincipal({ vertical: 'venue' });
        await seedScheduledChange({
            subscriptionId: principal.subscriptionId,
            effectiveAt: new Date(now.getTime() - 86_400_000)
        });
        expect(
            await getServiceTestDb().transaction((tx) =>
                applyScheduledChangeInTx({ subscriptionId: principal.subscriptionId, now, tx })
            )
        ).toMatchObject({ outcome: 'APPLIED' });
    });
});
