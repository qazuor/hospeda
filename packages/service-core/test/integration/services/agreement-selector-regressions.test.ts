import { addonInstances, billingOptions, eq, planVersions, subscriptionPauses } from '@repo/db';
import { VerticalEnum } from '@repo/schemas';
import { afterAll, describe, expect, it } from 'vitest';
import { runOrphanhood } from '../../../src/services/billing/addon/addon-instance-a5.js';
import { findLiveAgreementChild } from '../../../src/services/billing/agreement/live-agreement-child-reads.js';
import { readPlanMigrationCohort } from '../../../src/services/billing/plan-migration/plan-migration-cohort.js';
import { launchPlanMigration } from '../../../src/services/billing/plan-migration/plan-migration-launch.service.js';
import { previewPlanMigration } from '../../../src/services/billing/plan-migration/plan-migration-preview.service.js';
import {
    pauseEndForUserWide,
    selectComplementTargets
} from '../../../src/services/billing/subscription/complement-selection.js';
import { seedAgreement } from './agreement-fixtures.ts';
import { closeServiceTestPool, getServiceTestDb, withServiceTestTransaction } from './helpers.ts';
import {
    orphanNow,
    orphanPorts,
    seedComplement,
    seedOrphanInstance,
    seedOrphanOwner,
    seedPrincipal
} from './support/addon-orphan-fixtures.js';
import {
    createPlanMigrationCase,
    insertMigrationVersion,
    migrationClock
} from './support/plan-migration-fixtures.js';
import { nextPlanVersionRank } from './support/plan-version-rank.js';

afterAll(closeServiceTestPool);
const V = VerticalEnum.ACCOMMODATION;
const W = VerticalEnum.VENUE;

describe('agreement selector regressions (IMPORTANTE 5)', () => {
    it('complement select: a live child in W does not hold a USER addon when V pauses', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { userId } = await seedOrphanOwner(tx);
            const p = await seedPrincipal(tx, { userId, vertical: V, status: 'SUSPENDED' });
            await seedAgreement({ tx, userId, state: 'ACTIVE', lines: [{ vertical: W }] });
            const c = await seedComplement(tx, { userId, vertical: V, status: 'ACTIVE' });
            await seedOrphanInstance(tx, {
                ownerId: userId,
                scopeType: 'USER',
                compatibleVerticals: [V, W],
                status: 'ACTIVE',
                complementSubscriptionId: c.subscriptionId
            });
            const r = await selectComplementTargets(
                {
                    tx,
                    principal: { id: p.subscriptionId, userId, vertical: V },
                    rule: 'PAUSE',
                    complementStatus: 'ACTIVE'
                },
                orphanPorts(tx).ports
            );
            expect(r.targets).toHaveLength(1);
        });
    });

    it('pauseEnd: a suspended child does not unbind the user-wide pause', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { userId } = await seedOrphanOwner(tx);
            const p = await seedPrincipal(tx, {
                userId,
                vertical: VerticalEnum.EXPERIENCE,
                status: 'PAUSED'
            });
            const end = new Date('2027-01-05T00:00:00Z');
            await tx.insert(subscriptionPauses).values({
                subscriptionId: p.subscriptionId,
                reason: 'CUSTOMER_REQUEST',
                startsAt: orphanNow,
                expectedEndAt: end
            });
            await seedAgreement({ tx, userId, state: 'SUSPENDED', lines: [{ vertical: W }] });
            expect(
                await pauseEndForUserWide({
                    tx,
                    userId,
                    compatibleVerticals: [V, W, VerticalEnum.EXPERIENCE],
                    exceptVertical: V
                })
            ).toEqual(end);
        });
    });

    it('orphanhood: a LISTING addon is orphaned though a child is live in the vertical', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { userId } = await seedOrphanOwner(tx);
            const { subscriptionId } = await seedPrincipal(tx, {
                userId,
                vertical: W,
                status: 'CANCELLED'
            });
            await seedAgreement({ tx, userId, state: 'ACTIVE', lines: [{ vertical: W }] });
            const listingId = crypto.randomUUID();
            const { ports, setListing } = orphanPorts(tx);
            setListing(listingId, { listingId, vertical: W, ownerId: userId } as never);
            const { instanceId } = await seedOrphanInstance(tx, {
                ownerId: userId,
                scopeType: 'LISTING',
                targetId: listingId,
                compatibleVerticals: [W],
                status: 'ACTIVE',
                chargeKind: 'UNA_VEZ'
            });
            await runOrphanhood({ tx, subscriptionId, now: orphanNow }, ports);
            const [i] = await tx
                .select()
                .from(addonInstances)
                .where(eq(addonInstances.id, instanceId));
            expect(i?.status).toBe('CANCELLED');
        });
    });

    it('cohort EXISTS: another customer, a non-tourist child, an ended child and a loose tourist VIP do not flag', async () => {
        const s = await createPlanMigrationCase();
        const userId = s.predecessor.userId as string;
        await getServiceTestDb().transaction(async (tx) => {
            await seedAgreement({ tx, state: 'ACTIVE', lines: [{ vertical: 'tourist' }] });
            await seedAgreement({ tx, userId, state: 'ACTIVE', lines: [{ vertical: W }] });
            await seedAgreement({
                tx,
                userId,
                state: 'CANCELLED',
                lines: [{ vertical: 'tourist' }]
            });
            await seedPrincipal(tx, { userId, vertical: 'tourist', status: 'ACTIVE' });
        });
        const c = await readPlanMigrationCohort({ sourcePlanVersionId: s.planVersionId });
        expect(c.find((r) => r.userId === userId)?.hasAgreementTouristChild).toBe(false);
    });

    it('launch excludes with the same fingerprint as the preview', async () => {
        const s = await createPlanMigrationCase();
        const db = getServiceTestDb();
        await db.transaction((tx) =>
            seedAgreement({
                tx,
                userId: s.predecessor.userId as string,
                state: 'ACTIVE',
                lines: [{ vertical: 'tourist' }]
            })
        );
        const [ex] = await db
            .select({ planId: planVersions.planId })
            .from(planVersions)
            .where(eq(planVersions.id, s.targetPlanVersionId));
        const t = await insertMigrationVersion({
            planId: ex!.planId,
            previousVersionId: s.targetPlanVersionId,
            rank: nextPlanVersionRank(),
            sellable: true,
            graceDays: 10,
            allowsPause: false,
            inheritsTouristVip: true
        });
        await db.insert(billingOptions).values({
            planVersionId: t.id,
            cycle: 'monthly',
            amount: 300000,
            currency: 'ARS'
        });
        s.verticals.setPlanPolicy({
            planVersionId: t.id,
            policy: { graceDays: 10, allowsPause: false, current: true, sellable: true }
        });
        s.verticals.setChangeDirection({
            fromPlanVersionId: s.planVersionId,
            toPlanVersionId: t.id,
            direction: 'UP'
        });
        const input = { sourcePlanVersionId: s.planVersionId, targetPlanVersionId: t.id };
        const pv = await previewPlanMigration({
            actor: s.actor,
            input,
            verticals: s.verticals,
            clock: migrationClock
        });
        await expect(
            launchPlanMigration({
                actor: s.actor,
                input: { ...input, cohortFingerprint: pv.cohortFingerprint },
                verticals: s.verticals,
                clock: migrationClock
            })
        ).rejects.toThrow('No customers remain');
    });

    it('live child read ignores other users and ended children', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { userId } = await seedOrphanOwner(tx);
            await seedAgreement({ tx, state: 'ACTIVE', lines: [{ vertical: W }] });
            expect(await findLiveAgreementChild({ userId, vertical: W, tx })).toBeNull();
            await seedAgreement({ tx, userId, state: 'CANCELLED', lines: [{ vertical: W }] });
            expect(await findLiveAgreementChild({ userId, vertical: W, tx })).toBeNull();
        });
    });
});
