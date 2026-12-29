/** HOS-3494: what a public launch does to the private plans based on it (HOS-2211 D45, US-17). */
import {
    agreementVersionLines,
    agreementVersions,
    type DrizzleClient,
    eq,
    inArray,
    plans,
    planVersions,
    providerLinks,
    sql,
    subscriptions
} from '@repo/db';
import { UNLIMITED_LIMIT_VALUE } from '@repo/schemas';
import { afterAll, describe, expect, it } from 'vitest';
import { createPrivatePlan } from '../../../src/services/plan-catalog/private-plan.service.js';
import { insertPrivatePlanVersion } from '../../../src/services/plan-catalog/private-plan.writer.js';
import { propagateAdditionsToPrivatePlans } from '../../../src/services/plan-catalog/propagate-additions-to-private-plans.js';
import { type AgreementFixtureState, seedAgreement } from './agreement-fixtures.js';
import { closeServiceTestPool, withServiceTestTransaction } from './helpers.js';
import {
    change,
    feature,
    keysOf,
    launch,
    limitOf,
    NEW_FEATURE,
    now,
    PHOTOS,
    seedPlan,
    signalOf
} from './support/private-plan-launch-fixtures.js';
import {
    agreementActor,
    createInput,
    readStoredVersion,
    seedAddon,
    seedBasePlan
} from './support/private-plan-writer-fixtures.js';

afterAll(closeServiceTestPool);

const actor = agreementActor();

describe('propagateAdditionsToPrivatePlans — every version', () => {
    it('AC-17.1: adds and raises on the old and the current version, and moves nothing else', async () => {
        const plan = await seedPlan();
        const other = await seedPlan();
        const before = await readStoredVersion(plan.oldVersionId);

        const result = await launch([
            change(plan.base.planId, {
                entitlements: [
                    { key: NEW_FEATURE, planQuota: null },
                    { key: 'ai_translate', planQuota: 30 },
                    { key: 'respond_reviews', planQuota: 20, previousQuota: 4 }
                ],
                limits: [
                    { key: PHOTOS, value: 25, previousValue: 10 },
                    { key: 'max_venue_guest_list_size', value: 3 }
                ]
            })
        ]);

        expect(result).toEqual({ affectedPlanIds: [plan.planId], affectedAgreementIds: [] });
        for (const versionId of [plan.oldVersionId, plan.currentVersionId]) {
            const stored = await readStoredVersion(versionId);
            expect(stored.entitlements).toEqual([
                { key: 'ai_translate', planQuota: 30, trialQuota: 0 },
                { key: 'manage_venue_events', planQuota: null, trialQuota: null },
                { key: 'publish_venue', planQuota: null, trialQuota: null },
                { key: 'respond_reviews', planQuota: 20, trialQuota: 0 },
                { key: NEW_FEATURE, planQuota: null, trialQuota: null }
            ]);
            expect(stored.limits).toEqual([
                { key: PHOTOS, value: 25 },
                { key: 'max_venue_active_events', value: 2 },
                { key: 'max_venue_guest_list_size', value: 3 }
            ]);
        }
        expect((await readStoredVersion(plan.oldVersionId)).version).toEqual(before.version);
        expect(await keysOf(other.currentVersionId)).not.toContain(NEW_FEATURE);
        expect(await keysOf(plan.base.versionId)).not.toContain(NEW_FEATURE);
    });

    it('turns a metered feature into an unlimited one, both quotas at once', async () => {
        const plan = await seedPlan();

        await launch([
            change(plan.base.planId, {
                entitlements: [{ key: 'respond_reviews', planQuota: null, previousQuota: 4 }]
            })
        ]);

        expect((await readStoredVersion(plan.oldVersionId)).entitlements).toContainEqual({
            key: 'respond_reviews',
            planQuota: null,
            trialQuota: null
        });
    });

    it('raises the own value and folds the complements again', async () => {
        const addon = await seedAddon({ limits: [{ key: PHOTOS, value: 20 }] });
        const plan = await seedPlan({
            complements: [{ addonVersionId: addon.versionId, quantity: 2 }]
        });
        expect(await limitOf(plan.oldVersionId)).toBe(50);

        await launch([
            change(plan.base.planId, { limits: [{ key: PHOTOS, value: 15, previousValue: 10 }] })
        ]);

        expect(await limitOf(plan.oldVersionId)).toBe(55);
        expect(await limitOf(plan.currentVersionId)).toBe(55);
    });

    it('reads one plan named by two changes of the launch as one launch', async () => {
        const plan = await seedPlan();

        const result = await launch([
            change(plan.base.planId, feature()),
            change(plan.base.planId, { limits: [{ key: PHOTOS, value: 12, previousValue: 10 }] })
        ]);

        expect(result.affectedPlanIds).toEqual([plan.planId]);
        expect(await keysOf(plan.oldVersionId)).toContain(NEW_FEATURE);
        expect(await limitOf(plan.oldVersionId)).toBe(12);
    });

    it('gives each private plan only what its own public plan gains', async () => {
        const first = await seedPlan();
        const second = await seedPlan();

        await launch([
            change(first.base.planId, feature()),
            change(second.base.planId, feature('ai_translate'))
        ]);

        expect(await keysOf(first.oldVersionId)).toContain(NEW_FEATURE);
        expect(await keysOf(first.oldVersionId)).not.toContain('ai_translate');
        expect(await keysOf(second.oldVersionId)).toContain('ai_translate');
        expect(await keysOf(second.oldVersionId)).not.toContain(NEW_FEATURE);
    });

    it('raises an unlimited own value no further', async () => {
        const base = await seedBasePlan();
        const input = createInput(base.versionId);
        input.limits = [{ key: PHOTOS, value: UNLIMITED_LIMIT_VALUE }];
        const created = await createPrivatePlan({ actor, input });

        const result = await launch([
            change(base.planId, { limits: [{ key: PHOTOS, value: 25, previousValue: 10 }] })
        ]);

        expect(result.affectedPlanIds).toEqual([]);
        expect(await limitOf(created.planVersionId)).toBe(UNLIMITED_LIMIT_VALUE);
    });

    // Owner decision (2026-12-26): an own limit of 0 is respected and does not rise, also when it
    // is only what a stored `SUM` add-on leaves after deriving the own value.
    it('keeps an own limit of 0 when the key is new in the public plan', async () => {
        const addon = await seedAddon({ limits: [{ key: PHOTOS, value: 5 }] });
        const base = await seedBasePlan({ limits: [] });
        const created = await createPrivatePlan({
            actor,
            input: {
                ...createInput(base.versionId),
                limits: [],
                complements: [{ addonVersionId: addon.versionId, quantity: 1 }]
            }
        });
        expect(await limitOf(created.planVersionId)).toBe(5);

        const result = await launch([change(base.planId, { limits: [{ key: PHOTOS, value: 3 }] })]);

        expect(await limitOf(created.planVersionId)).toBe(5);
        expect(result.affectedPlanIds).toEqual([]);
    });

    // D49: with the old public value also at 0, staff lowered nothing.
    it('AC-17.5: raises an own limit of 0 when the old public value was also 0', async () => {
        const base = await seedBasePlan({ limits: [{ key: PHOTOS, value: 0 }] });
        const created = await createPrivatePlan({
            actor,
            input: { ...createInput(base.versionId), limits: [{ key: PHOTOS, value: 0 }] }
        });
        expect(await limitOf(created.planVersionId)).toBe(0);

        const result = await launch([
            change(base.planId, { limits: [{ key: PHOTOS, value: 20, previousValue: 0 }] })
        ]);

        expect(await limitOf(created.planVersionId)).toBe(20);
        expect(result.affectedPlanIds).toEqual([created.planId]);
    });

    it('AC-17.11: running the same launch again changes nothing and reaches nobody', async () => {
        const plan = await seedPlan();
        const changes = [
            change(plan.base.planId, {
                ...feature(),
                limits: [{ key: PHOTOS, value: 25, previousValue: 10 }]
            })
        ];
        await launch(changes);
        const after = [
            await readStoredVersion(plan.oldVersionId),
            await readStoredVersion(plan.currentVersionId)
        ];

        const again = await launch(changes);

        expect(again).toEqual({ affectedPlanIds: [], affectedAgreementIds: [] });
        expect([
            await readStoredVersion(plan.oldVersionId),
            await readStoredVersion(plan.currentVersionId)
        ]).toEqual(after);
    });

    it('refuses a change that does not name a public plan, and writes nothing', async () => {
        const plan = await seedPlan();
        for (const originPlanId of [plan.planId, crypto.randomUUID()]) {
            await expect(
                launch([change(plan.base.planId, feature()), change(originPlanId, feature())])
            ).rejects.toThrow('not a public one');
        }

        expect(await keysOf(plan.oldVersionId)).not.toContain(NEW_FEATURE);
    });

    it('answers nothing for a launch without changes', async () => {
        expect(await launch([])).toEqual({ affectedPlanIds: [], affectedAgreementIds: [] });
    });
});

describe('propagateAdditionsToPrivatePlans — the additive signal', () => {
    it('leaves the signal empty on return, even one the caller had set', async () => {
        const plan = await seedPlan();
        await withServiceTestTransaction(async (tx) => {
            await tx.execute(
                sql`SELECT set_config('hospeda.catalog_additive_grant', 'caller', true)`
            );

            await propagateAdditionsToPrivatePlans({
                tx,
                launchKey: 'signal',
                now,
                changes: [change(plan.base.planId, feature())]
            });

            expect(await signalOf(tx)).toBe('');
        });
    });

    it('leaves no signal and no row behind when a write is refused', async () => {
        const plan = await seedPlan();
        await withServiceTestTransaction(async (tx) => {
            await expect(
                propagateAdditionsToPrivatePlans({
                    tx,
                    launchKey: 'refused',
                    now,
                    // The first entry is valid; the second breaks the catalog foreign key.
                    changes: [
                        change(plan.base.planId, {
                            limits: [{ key: PHOTOS, value: 25, previousValue: 10 }],
                            entitlements: [{ key: 'no_such_key', planQuota: null }]
                        })
                    ]
                })
            ).rejects.toThrow();

            // The caller's transaction is still usable, and nothing was written in it.
            expect(await signalOf(tx)).toBe('');
        });
        expect(await limitOf(plan.oldVersionId)).toBe(10);
    });
});

describe('propagateAdditionsToPrivatePlans — agreements', () => {
    /** The public origins of the lines of an agreement. */
    async function originsOf(tx: DrizzleClient, childIds: readonly string[]) {
        const rows = await tx
            .select({
                planId: plans.id,
                originPlanId: plans.originPlanId,
                versionId: planVersions.id
            })
            .from(subscriptions)
            .innerJoin(planVersions, eq(planVersions.id, subscriptions.planVersionId))
            .innerJoin(plans, eq(plans.id, planVersions.planId))
            .where(inArray(subscriptions.id, [...childIds]));
        return rows.map((row) => ({ ...row, originPlanId: row.originPlanId as string }));
    }

    it('AC-17.1: enlarges the version of a live child without moving any anchor', async () => {
        await withServiceTestTransaction(async (tx) => {
            const agreement = await seedAgreement({ tx });
            const [line] = await originsOf(tx, agreement.childIds);
            if (!line) throw new Error('Expected line');
            // The child stays on an OLD version: the plan has a newer, current one.
            await insertPrivatePlanVersion({
                tx,
                planId: line.planId,
                vertical: 'venue',
                graceDays: 5,
                inheritsTouristVip: false,
                values: { entitlements: [], limits: [], complements: [] }
            });
            const anchors = async () => ({
                subscriptions: await tx
                    .select()
                    .from(subscriptions)
                    .where(eq(subscriptions.userId, agreement.userId))
                    .orderBy(subscriptions.id),
                lines: await tx
                    .select()
                    .from(agreementVersionLines)
                    .where(eq(agreementVersionLines.agreementVersionId, agreement.versionId)),
                versions: await tx
                    .select()
                    .from(agreementVersions)
                    .where(eq(agreementVersions.agreementId, agreement.agreementId)),
                links: await tx
                    .select()
                    .from(providerLinks)
                    .where(eq(providerLinks.subscriptionId, agreement.payerId))
            });
            const before = await anchors();

            const result = await propagateAdditionsToPrivatePlans({
                tx,
                launchKey: 'agreement',
                now,
                changes: [change(line.originPlanId, feature())]
            });

            expect(result).toEqual({
                affectedPlanIds: [line.planId],
                affectedAgreementIds: [agreement.agreementId]
            });
            const { rows } = await tx.execute(
                sql`SELECT count(*)::int AS versions FROM plan_version_entitlement e
                    JOIN plan_version v ON v.id = e.plan_version_id
                    WHERE v.plan_id = ${line.planId} AND e.key = ${NEW_FEATURE}`
            );
            expect(rows).toEqual([{ versions: 2 }]);
            expect(await anchors()).toEqual(before);
        });
    });

    it.each<[AgreementFixtureState, boolean]>([
        ['ACTIVE', true],
        ['GRACE', true],
        ['CANCEL_SCHEDULED', true],
        ['PENDING', false],
        ['SUSPENDED', false],
        ['CANCELLED', false],
        ['CHARGE_DECLINED', false],
        ['ABANDONED', false]
    ])('an agreement whose payer is %s is affected: %s', async (state, affected) => {
        await withServiceTestTransaction(async (tx) => {
            const agreement = await seedAgreement({ tx, state });
            const [line] = await originsOf(tx, agreement.childIds);
            if (!line) throw new Error('Expected line');

            const result = await propagateAdditionsToPrivatePlans({
                tx,
                launchKey: 'state',
                now,
                changes: [change(line.originPlanId, feature())]
            });

            // The plan gains the feature in every state.
            expect(result.affectedPlanIds).toEqual([line.planId]);
            expect(result.affectedAgreementIds).toEqual(affected ? [agreement.agreementId] : []);
        });
    });

    it('names an agreement once, whatever the number of lines the launch reaches', async () => {
        await withServiceTestTransaction(async (tx) => {
            const agreement = await seedAgreement({
                tx,
                lines: [{ vertical: 'venue' }, { vertical: 'experience' }]
            });
            const lines = await originsOf(tx, agreement.childIds);

            const result = await propagateAdditionsToPrivatePlans({
                tx,
                launchKey: 'lines',
                now,
                changes: lines.map((line) => change(line.originPlanId, feature()))
            });

            expect([...result.affectedPlanIds]).toEqual(lines.map((line) => line.planId).sort());
            expect(result.affectedAgreementIds).toEqual([agreement.agreementId]);
        });
    });

    it('does not count the lines of a version the payer already left', async () => {
        await withServiceTestTransaction(async (tx) => {
            const agreement = await seedAgreement({ tx });
            const donor = await seedAgreement({ tx });
            const [line] = await originsOf(tx, agreement.childIds);
            const [next] = await originsOf(tx, donor.childIds);
            if (!line || !next) throw new Error('Expected lines');
            await tx
                .update(agreementVersions)
                .set({ status: 'SUPERSEDED', closedAt: now })
                .where(eq(agreementVersions.id, agreement.versionId));
            const [second] = await tx
                .insert(agreementVersions)
                .values({
                    agreementId: agreement.agreementId,
                    versionNumber: 2,
                    paymentMethod: 'CARD',
                    amountMinor: 1500,
                    cycle: 'monthly',
                    graceDays: 7,
                    changeKind: 'DECREASE',
                    status: 'ACTIVE',
                    activatedAt: now,
                    createdBy: agreement.userId
                })
                .returning({ id: agreementVersions.id });
            if (!second) throw new Error('Expected version');
            await tx.insert(agreementVersionLines).values({
                agreementVersionId: second.id,
                vertical: 'venue',
                planVersionId: next.versionId
            });
            await tx
                .update(subscriptions)
                .set({ agreementVersionId: second.id })
                .where(eq(subscriptions.id, agreement.payerId));

            const result = await propagateAdditionsToPrivatePlans({
                tx,
                launchKey: 'superseded',
                now,
                changes: [change(line.originPlanId, feature())]
            });

            expect(result.affectedPlanIds).toEqual([line.planId]);
            expect(result.affectedAgreementIds).toEqual([]);
        });
    });
});
