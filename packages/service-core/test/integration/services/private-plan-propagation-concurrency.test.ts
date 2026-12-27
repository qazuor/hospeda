/** HOS-3494: launches, publications and creations at once, on real connections (AC-17.12). */
import { eq, plans, planVersions, sql } from '@repo/db';
import { afterAll, describe, expect, it } from 'vitest';
import {
    createPrivatePlan,
    publishPrivatePlanVersion
} from '../../../src/services/plan-catalog/private-plan.service.js';
import { propagateAdditionsToPrivatePlans } from '../../../src/services/plan-catalog/propagate-additions-to-private-plans.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import { waitForBlockedBackends } from './support/lock-waiters.js';
import {
    change,
    feature,
    keysOf,
    launch,
    NEW_FEATURE,
    now,
    publishBody,
    seedPlan
} from './support/private-plan-launch-fixtures.js';
import {
    agreementActor,
    createInput,
    seedBasePlan,
    uniqueSlug
} from './support/private-plan-writer-fixtures.js';

afterAll(closeServiceTestPool);

const actor = agreementActor();

describe('propagateAdditionsToPrivatePlans — two real connections (AC-17.12)', () => {
    it('reaches the version that was being published when the launch started', async () => {
        const plan = await seedPlan();
        let published: Promise<{ planVersionId: string }> | undefined;
        let launched: ReturnType<typeof launch> | undefined;

        await getServiceTestDb().transaction(async (blocker) => {
            // Publishing takes the plan lock and then stops here, on the current version.
            await blocker
                .select()
                .from(planVersions)
                .where(eq(planVersions.id, plan.currentVersionId))
                .for('update');
            published = publishPrivatePlanVersion({
                actor,
                planId: plan.planId,
                input: publishBody(plan.body)
            });
            await waitForBlockedBackends(1);
            launched = launch([change(plan.base.planId, feature())]);
            await waitForBlockedBackends(2);
        });
        const [version, result] = await Promise.all([published, launched]);

        expect(result?.affectedPlanIds).toEqual([plan.planId]);
        for (const id of [plan.oldVersionId, plan.currentVersionId, version?.planVersionId]) {
            expect(await keysOf(id as string)).toContain(NEW_FEATURE);
        }
    });

    it('makes a publication wait for the launch, and loses neither', async () => {
        const plan = await seedPlan();
        let published: Promise<{ planVersionId: string }> | undefined;

        await getServiceTestDb().transaction(async (tx) => {
            await propagateAdditionsToPrivatePlans({
                tx,
                launchKey: 'before-publish',
                now,
                changes: [change(plan.base.planId, feature())]
            });
            published = publishPrivatePlanVersion({
                actor,
                planId: plan.planId,
                input: publishBody(plan.body)
            });
            await waitForBlockedBackends(1);
        });
        const version = await published;

        expect(await keysOf(plan.oldVersionId)).toContain(NEW_FEATURE);
        expect(await keysOf(plan.currentVersionId)).toContain(NEW_FEATURE);
        // The accepted limit of AC-17.12: the new version carries the list its editor sent.
        expect(await keysOf(version?.planVersionId as string)).not.toContain(NEW_FEATURE);
    });

    it('reaches the private plan that was being created when the launch started', async () => {
        const base = await seedBasePlan();
        const input = createInput(base.versionId);
        let created: Promise<{ planId: string; planVersionId: string }> | undefined;
        let launched: ReturnType<typeof launch> | undefined;

        const rollback = new Error('rollback');
        await getServiceTestDb()
            .transaction(async (blocker) => {
                // Creating shares the origin lock and then stops here, on the taken slug.
                await blocker
                    .insert(plans)
                    .values({ vertical: input.vertical, slug: input.slug, name: 'Blocker' });
                created = createPrivatePlan({ actor, input });
                await waitForBlockedBackends(1);
                launched = launch([change(base.planId, feature())]);
                await waitForBlockedBackends(2);
                throw rollback;
            })
            .catch((error) => {
                if (error !== rollback) throw error;
            });
        const [plan, result] = await Promise.all([created, launched]);

        expect(result?.affectedPlanIds).toEqual([plan?.planId]);
        expect(await keysOf(plan?.planVersionId as string)).toContain(NEW_FEATURE);
    });

    it('makes a creation wait for the launch', async () => {
        const base = await seedBasePlan();
        let created: Promise<{ planId: string }> | undefined;

        await getServiceTestDb().transaction(async (tx) => {
            await propagateAdditionsToPrivatePlans({
                tx,
                launchKey: 'before-create',
                now,
                changes: [change(base.planId, feature())]
            });
            created = createPrivatePlan({ actor, input: createInput(base.versionId) });
            await waitForBlockedBackends(1);
        });

        expect((await created)?.planId).toBeDefined();
    });

    it('serializes two launches over the same plans, whatever their order, and keeps both', async () => {
        const first = await seedPlan();
        const second = await seedPlan();
        let other: ReturnType<typeof launch> | undefined;

        await getServiceTestDb().transaction(async (tx) => {
            await propagateAdditionsToPrivatePlans({
                tx,
                launchKey: 'one',
                now,
                changes: [
                    change(first.base.planId, feature()),
                    change(second.base.planId, feature())
                ]
            });
            other = launch(
                [
                    change(second.base.planId, feature('ai_translate')),
                    change(first.base.planId, feature('ai_translate'))
                ],
                'two'
            );
            await waitForBlockedBackends(1);
        });
        const result = await other;

        expect([...(result?.affectedPlanIds ?? [])]).toEqual([first.planId, second.planId].sort());
        for (const plan of [first, second]) {
            const keys = await keysOf(plan.oldVersionId);
            expect(keys).toEqual(expect.arrayContaining([NEW_FEATURE, 'ai_translate']));
        }
    });

    it.each(['PUBLIC', 'PRIVATE'] as const)('locks the %s plans in id order', async (group) => {
        const db = getServiceTestDb();
        const suffix = crypto.randomUUID().slice(8);
        const low = `00000000${suffix}`;
        const high = `ffffffff${suffix}`;
        const origin = (await seedBasePlan()).planId;
        // Stored in the opposite order, so an unordered scan locks the high one first.
        for (const id of [high, low]) {
            await db.insert(plans).values({
                id,
                vertical: 'venue',
                slug: uniqueSlug(),
                name: 'Lock order',
                ...(group === 'PRIVATE' ? { visibility: 'PRIVATE', originPlanId: origin } : {})
            });
        }
        const changes = (group === 'PUBLIC' ? [high, low] : [origin]).map((id) =>
            change(id, feature())
        );
        let launched: ReturnType<typeof launch> | undefined;

        await db.transaction(async (blocker) => {
            await blocker.select().from(plans).where(eq(plans.id, low)).for('update');
            launched = launch(changes);
            await waitForBlockedBackends(1);
            // Still free: the launch waits for the low one before touching the high one.
            const free = await blocker
                .select({ id: plans.id })
                .from(plans)
                .where(eq(plans.id, high))
                .for('update', { skipLocked: true });
            expect(free).toEqual([{ id: high }]);
        });

        expect(await launched).toEqual({ affectedPlanIds: [], affectedAgreementIds: [] });
    });

    it('does not wait for a private plan of another public plan', async () => {
        const plan = await seedPlan();
        const other = await seedPlan();

        const result = await getServiceTestDb().transaction(async (blocker) => {
            await blocker.select().from(plans).where(eq(plans.id, other.planId)).for('update');
            return getServiceTestDb().transaction(async (tx) => {
                await tx.execute(sql`SET LOCAL lock_timeout = '2s'`);
                return propagateAdditionsToPrivatePlans({
                    tx,
                    launchKey: 'free',
                    now,
                    changes: [change(plan.base.planId, feature())]
                });
            });
        });

        expect(result.affectedPlanIds).toEqual([plan.planId]);
    });
});
