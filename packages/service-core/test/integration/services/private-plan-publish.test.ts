/** HOS-3549: publishing a new version of a private plan (HOS-2211 AC-2.8 to AC-2.10, AC-14.7/8). */
import { and, asc, eq, plans, planVersions, sql, subscriptions, users } from '@repo/db';
import { VerticalEnum } from '@repo/schemas';
import { afterAll, describe, expect, it } from 'vitest';
import {
    createPrivatePlan,
    publishPrivatePlanVersion
} from '../../../src/services/plan-catalog/private-plan.service.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import {
    agreementActor,
    createInput,
    readStoredVersion,
    seedAddon,
    seedBasePlan
} from './support/private-plan-writer-fixtures.js';

afterAll(closeServiceTestPool);

const actor = agreementActor();

async function seedPlan(complements: { addonVersionId: string; quantity: number }[] = []) {
    const base = await seedBasePlan();
    const input = { ...createInput(base.versionId), complements };
    const created = await createPrivatePlan({ actor, input });
    return { base, input, ...created };
}

/** The publish body that declares the same values a create body did. */
const content = (input: ReturnType<typeof createInput>) => ({
    entitlements: input.entitlements,
    limits: input.limits,
    inheritsTouristVip: input.inheritsTouristVip,
    complements: input.complements
});

const versionsOf = (planId: string) =>
    getServiceTestDb()
        .select({ id: planVersions.id, current: planVersions.current })
        .from(planVersions)
        .where(eq(planVersions.planId, planId))
        .orderBy(asc(planVersions.createdAt));

const currentOf = async (planId: string) =>
    (await versionsOf(planId)).filter((row) => row.current).map((row) => row.id);

const values = (stored: Awaited<ReturnType<typeof readStoredVersion>>) => ({
    entitlements: stored.entitlements,
    limits: stored.limits,
    complements: stored.complements
});

/** An offered agreement with its payer and one venue child on the given version. */
async function seedAgreementChild(planVersionId: string) {
    const [userId, agreementId, versionId, payerId, childId] = Array.from({ length: 5 }, () =>
        crypto.randomUUID()
    ) as [string, string, string, string, string];
    await getServiceTestDb().transaction(async (tx) => {
        await tx.insert(users).values({ id: userId, email: `${userId}@local.test`, slug: userId });
        await tx.execute(sql`INSERT INTO agreement(id, customer_user_id, trade_name, status,
            created_by) VALUES (${agreementId}, ${userId}, 'Trade', 'OFFERED', ${userId})`);
        await tx.execute(sql`INSERT INTO agreement_version(id, agreement_id, version_number,
            payment_method, amount_minor, cycle, grace_days, change_kind, status, created_by)
            VALUES (${versionId}, ${agreementId}, 1, 'CARD', 1500, 'monthly', 0, 'INITIAL',
            'OFFERED', ${userId})`);
        await tx.execute(sql`INSERT INTO agreement_version_line(agreement_version_id, vertical,
            plan_version_id) VALUES (${versionId}, 'venue', ${planVersionId})`);
        await tx.execute(sql`INSERT INTO subscription(id, user_id, class, payment_method, status,
            agreement_version_id) VALUES (${payerId}, ${userId}, 'ACUERDO', 'CARD',
            'PENDING_AUTHORIZATION', ${versionId})`);
        await tx.execute(sql`INSERT INTO subscription(id, user_id, vertical, class,
            payment_method, status, payer_subscription_id, plan_version_id)
            VALUES (${childId}, ${userId}, 'venue', 'PRINCIPAL', 'AGREEMENT',
            'PENDING_AUTHORIZATION', ${payerId}, ${planVersionId})`);
    });
    return childId;
}

describe('publishPrivatePlanVersion', () => {
    it('AC-2.8: moves current to the new version and leaves a child on the old one', async () => {
        const f = await seedPlan();
        const db = getServiceTestDb();
        // An agreement child, the only principal that may anchor a private version.
        const childId = await seedAgreementChild(f.planVersionId);
        const before = await readStoredVersion(f.planVersionId);
        const [planBefore] = await db.select().from(plans).where(eq(plans.id, f.planId));

        const published = await publishPrivatePlanVersion({
            actor,
            planId: f.planId,
            input: {
                ...content(f.input),
                limits: [{ key: 'max_photos_per_venue', value: 77 }]
            }
        });

        expect(await versionsOf(f.planId)).toEqual([
            { id: f.planVersionId, current: false },
            { id: published.planVersionId, current: true }
        ]);
        const [after] = await db
            .select({ planVersionId: subscriptions.planVersionId })
            .from(subscriptions)
            .where(eq(subscriptions.id, childId));
        expect(after?.planVersionId).toBe(f.planVersionId);
        expect(values(await readStoredVersion(f.planVersionId))).toEqual(values(before));
        expect((await readStoredVersion(published.planVersionId)).limits).toEqual([
            { key: 'max_photos_per_venue', value: 77 }
        ]);
        expect(await db.select().from(plans).where(eq(plans.id, f.planId))).toEqual([planBefore]);
    });

    it('AC-14.7 AC-14.8: republishing stores identical rows and keeps the old complements', async () => {
        const photos = await seedAddon({ limits: [{ key: 'max_photos_per_venue', value: 20 }] });
        const f = await seedPlan([{ addonVersionId: photos.versionId, quantity: 2 }]);
        const first = await readStoredVersion(f.planVersionId);

        const same = await publishPrivatePlanVersion({
            actor,
            planId: f.planId,
            input: content(f.input)
        });

        expect(values(await readStoredVersion(same.planVersionId))).toEqual(values(first));
        expect(first.limits).toContainEqual({ key: 'max_photos_per_venue', value: 50 });

        const dropped = await publishPrivatePlanVersion({
            actor,
            planId: f.planId,
            input: { ...content(f.input), complements: [] }
        });

        expect((await readStoredVersion(dropped.planVersionId)).limits).toContainEqual({
            key: 'max_photos_per_venue',
            value: 10
        });
        expect((await readStoredVersion(dropped.planVersionId)).complements).toEqual([]);
        expect(values(await readStoredVersion(same.planVersionId))).toEqual(values(first));
    });

    it('takes grace from the base: the current version, or the one named', async () => {
        const f = await seedPlan();
        const db = getServiceTestDb();
        const other = await seedBasePlan();
        await db.execute(sql`ALTER TABLE plan_version DISABLE TRIGGER trg_plan_version_immutable`);
        await db
            .update(planVersions)
            .set({ graceDays: 19 })
            .where(eq(planVersions.id, other.versionId));
        await db.execute(sql`ALTER TABLE plan_version ENABLE TRIGGER trg_plan_version_immutable`);

        const fromCurrent = await publishPrivatePlanVersion({
            actor,
            planId: f.planId,
            input: content(f.input)
        });
        const fromOther = await publishPrivatePlanVersion({
            actor,
            planId: f.planId,
            input: { ...content(f.input), basePlanVersionId: other.versionId }
        });

        expect((await readStoredVersion(fromCurrent.planVersionId)).version?.graceDays).toBe(6);
        expect((await readStoredVersion(fromOther.planVersionId)).version?.graceDays).toBe(19);
        const [plan] = await db.select().from(plans).where(eq(plans.id, f.planId));
        expect(plan?.originPlanId).toBe(f.base.planId);
    });

    it('AC-2.9: a PUBLIC or unknown plan is NOT_FOUND and nothing is written', async () => {
        const f = await seedPlan();
        const before = await versionsOf(f.base.planId);

        for (const planId of [f.base.planId, crypto.randomUUID()]) {
            await expect(
                publishPrivatePlanVersion({ actor, planId, input: content(f.input) })
            ).rejects.toMatchObject({ code: 'NOT_FOUND', reason: 'PRIVATE_PLAN_NOT_FOUND' });
        }
        expect(await versionsOf(f.base.planId)).toEqual(before);
    });

    it('refuses an unknown base, another vertical and a role plan, keeping current', async () => {
        const f = await seedPlan();
        const db = getServiceTestDb();
        const otherPlan = crypto.randomUUID();
        const otherVersion = crypto.randomUUID();
        await db
            .insert(plans)
            .values({ id: otherPlan, vertical: 'experience', slug: otherPlan, name: 'Other' });
        await db.insert(planVersions).values({
            id: otherVersion,
            planId: otherPlan,
            vertical: 'experience',
            rank: 2_000_000_000,
            sellable: false,
            current: true,
            trialDays: 0,
            allowsPause: false
        });
        const [existing] = await db
            .select({ id: planVersions.id })
            .from(planVersions)
            .innerJoin(plans, eq(plans.id, planVersions.planId))
            .where(and(eq(plans.role, 'floor'), eq(plans.vertical, VerticalEnum.VENUE)));
        const floorVersion =
            existing?.id ??
            (await seedBasePlan({ role: 'floor', entitlements: [], limits: [] })).versionId;
        const attempts = [
            [crypto.randomUUID(), 'PRIVATE_PLAN_BASE_NOT_FOUND'],
            [otherVersion, 'PRIVATE_PLAN_BASE_VERTICAL_MISMATCH'],
            [floorVersion, 'PRIVATE_PLAN_BASE_HAS_ROLE']
        ];

        for (const [basePlanVersionId, reason] of attempts) {
            await expect(
                publishPrivatePlanVersion({
                    actor,
                    planId: f.planId,
                    input: { ...content(f.input), basePlanVersionId }
                })
            ).rejects.toMatchObject({ reason });
        }
        expect(await currentOf(f.planId)).toEqual([f.planVersionId]);
    });

    it('keeps the previous version current when the values are refused', async () => {
        const f = await seedPlan();

        await expect(
            publishPrivatePlanVersion({
                actor,
                planId: f.planId,
                input: { ...content(f.input), limits: [{ key: 'max_nothing', value: 1 }] }
            })
        ).rejects.toMatchObject({ reason: 'PRIVATE_PLAN_INVALID_VALUES' });
        expect(await currentOf(f.planId)).toEqual([f.planVersionId]);
    });

    it('keeps the previous version current when a later insert fails', async () => {
        const f = await seedPlan();
        const db = getServiceTestDb();
        await db.execute(sql`CREATE OR REPLACE FUNCTION reject_private_publish_for_test()
            RETURNS TRIGGER AS $$ BEGIN
            IF NEW.value = 434343 THEN RAISE EXCEPTION 'forced limit failure'; END IF;
            RETURN NEW; END; $$ LANGUAGE plpgsql`);
        await db.execute(sql`CREATE TRIGGER trg_test_private_publish BEFORE INSERT
            ON plan_version_limit FOR EACH ROW EXECUTE FUNCTION reject_private_publish_for_test()`);

        try {
            await expect(
                publishPrivatePlanVersion({
                    actor,
                    planId: f.planId,
                    input: {
                        ...content(f.input),
                        limits: [{ key: 'max_photos_per_venue', value: 434343 }]
                    }
                })
            ).rejects.toThrow();
        } finally {
            await db.execute(sql`DROP TRIGGER trg_test_private_publish ON plan_version_limit`);
        }
        expect(await versionsOf(f.planId)).toEqual([{ id: f.planVersionId, current: true }]);
    });

    it('AC-2.10: two publications at once both succeed and leave one current', async () => {
        const f = await seedPlan();
        const db = getServiceTestDb();
        let pending: Promise<{ planVersionId: string }[]> | undefined;

        // Hold the plan so both publications are inside their transaction at once.
        await db.transaction(async (tx) => {
            await tx.select().from(plans).where(eq(plans.id, f.planId)).for('update');
            const publish = () =>
                publishPrivatePlanVersion({ actor, planId: f.planId, input: content(f.input) });
            pending = Promise.all([publish(), publish()]);
            pending.catch(() => undefined);
            for (let attempt = 0; attempt < 200; attempt += 1) {
                const result = await db.execute(
                    sql`SELECT count(*)::int AS waiting FROM pg_stat_activity
                        WHERE datname = current_database() AND wait_event_type = 'Lock'`
                );
                const [row] = result.rows as { waiting: number }[];
                if (row?.waiting === 2) return;
                await new Promise((resolve) => setTimeout(resolve, 25));
            }
            throw new Error('the two publications did not wait for the plan');
        });
        const published = await (pending as Promise<{ planVersionId: string }[]>);

        expect(await versionsOf(f.planId)).toHaveLength(3);
        const current = await currentOf(f.planId);
        expect(current).toHaveLength(1);
        expect(published.map((row) => row.planVersionId)).toContain(current[0]);
    });

    it('answers PRIVATE_PLAN_CONCURRENT_PUBLISH for a residual current collision', async () => {
        const f = await seedPlan();
        const db = getServiceTestDb();
        // Unreachable under the lock: skip the flip so the unique index speaks.
        await db.execute(sql`CREATE OR REPLACE FUNCTION keep_current_for_test()
            RETURNS TRIGGER AS $$ BEGIN RETURN NULL; END; $$ LANGUAGE plpgsql`);
        await db.execute(sql`CREATE TRIGGER trg_test_keep_current BEFORE UPDATE ON plan_version
            FOR EACH ROW EXECUTE FUNCTION keep_current_for_test()`);

        try {
            await expect(
                publishPrivatePlanVersion({ actor, planId: f.planId, input: content(f.input) })
            ).rejects.toMatchObject({
                code: 'ALREADY_EXISTS',
                reason: 'PRIVATE_PLAN_CONCURRENT_PUBLISH'
            });
        } finally {
            await db.execute(sql`DROP TRIGGER trg_test_keep_current ON plan_version`);
        }
    });

    it('refuses an actor without the permission before looking for the plan', async () => {
        await expect(
            publishPrivatePlanVersion({
                actor: { id: crypto.randomUUID(), roles: [], permissions: [] },
                planId: crypto.randomUUID(),
                input: {
                    entitlements: [],
                    limits: [],
                    inheritsTouristVip: false,
                    complements: []
                }
            })
        ).rejects.toMatchObject({ reason: 'ADMINISTRATIVE_ACTION_FORBIDDEN' });
    });
});
