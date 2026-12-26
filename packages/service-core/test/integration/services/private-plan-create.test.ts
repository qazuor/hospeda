/** HOS-3530: creating a private plan from a base version (HOS-2211 US-2, US-14). */
import {
    addonInstances,
    and,
    billingOptions,
    eq,
    plans,
    planVersions,
    sql,
    subscriptions
} from '@repo/db';
import { PermissionEnum, VerticalEnum } from '@repo/schemas';
import { afterAll, describe, expect, it } from 'vitest';
import { createPrivatePlan } from '../../../src/services/plan-catalog/private-plan.service.js';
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
const create = (input: ReturnType<typeof createInput> & { description?: string | null }) =>
    createPrivatePlan({ actor, input });

const readPlan = async (planId: string) => {
    const [plan] = await getServiceTestDb().select().from(plans).where(eq(plans.id, planId));
    return plan;
};

const plansOfOrigin = (originPlanId: string) =>
    getServiceTestDb().select().from(plans).where(eq(plans.originPlanId, originPlanId));

describe('createPrivatePlan — stored columns', () => {
    it('AC-2.1 AC-2.7: writes the fixed, copied and edited columns', async () => {
        const base = await seedBasePlan();
        const input = { ...createInput(base.versionId), inheritsTouristVip: true };
        input.limits = [
            { key: 'max_photos_per_venue', value: 33 },
            { key: 'max_venue_active_events', value: 2 }
        ];

        const result = await create(input);

        expect(await readPlan(result.planId)).toMatchObject({
            vertical: 'venue',
            slug: input.slug,
            name: 'Hotel group',
            description: 'Base description',
            pricingOrder: 0,
            role: null,
            visibility: 'PRIVATE',
            originPlanId: base.planId
        });
        const stored = await readStoredVersion(result.planVersionId);
        expect(stored.version).toMatchObject({
            planId: result.planId,
            vertical: 'venue',
            visibility: 'PRIVATE',
            rank: 0,
            sellable: true,
            current: true,
            graceDays: 6,
            trialDays: 0,
            allowsPause: false,
            inheritsTouristVip: true,
            paymentMethods: ['CARD']
        });
        expect(stored.entitlements).toEqual([
            { key: 'manage_venue_events', planQuota: null, trialQuota: null },
            { key: 'publish_venue', planQuota: null, trialQuota: null },
            { key: 'respond_reviews', planQuota: 8, trialQuota: 0 }
        ]);
        expect(stored.limits).toEqual([
            { key: 'max_photos_per_venue', value: 33 },
            { key: 'max_venue_active_events', value: 2 }
        ]);
        expect(stored.complements).toEqual([]);
        expect(
            await getServiceTestDb()
                .select()
                .from(billingOptions)
                .where(eq(billingOptions.planVersionId, result.planVersionId))
        ).toEqual([]);
    });

    it('stores an edited description, a null one included', async () => {
        const base = await seedBasePlan();

        const edited = await create({ ...createInput(base.versionId), description: 'Mine' });
        const cleared = await create({ ...createInput(base.versionId), description: null });

        expect((await readPlan(edited.planId))?.description).toBe('Mine');
        expect((await readPlan(cleared.planId))?.description).toBeNull();
    });

    it('AC-2.11: a private base passes on its own origin', async () => {
        const base = await seedBasePlan();
        const first = await create(createInput(base.versionId));

        const second = await create(createInput(first.planVersionId));

        expect((await readPlan(second.planId))?.originPlanId).toBe(base.planId);
        expect((await readStoredVersion(second.planVersionId)).version?.graceDays).toBe(6);
    });
});

describe('createPrivatePlan — complements', () => {
    it('AC-14.1: folds +20 photos twice into 50 and creates no add-on instance', async () => {
        const base = await seedBasePlan();
        const photos = await seedAddon({ limits: [{ key: 'max_photos_per_venue', value: 20 }] });
        const db = getServiceTestDb();
        const instances = await db.select().from(addonInstances);
        const subs = await db.select().from(subscriptions);

        const result = await create({
            ...createInput(base.versionId),
            complements: [{ addonVersionId: photos.versionId, quantity: 2 }]
        });

        const stored = await readStoredVersion(result.planVersionId);
        expect(stored.limits).toContainEqual({ key: 'max_photos_per_venue', value: 50 });
        expect(stored.complements).toEqual([{ addonVersionId: photos.versionId, quantity: 2 }]);
        expect(await db.select().from(addonInstances)).toEqual(instances);
        expect(await db.select().from(subscriptions)).toEqual(subs);
    });

    it('drops the quota of a metered key an add-on grants', async () => {
        const base = await seedBasePlan();
        const addon = await seedAddon({
            scopeType: 'VERTICAL_SUBSCRIPTION',
            entitlements: ['respond_reviews']
        });

        const result = await create({
            ...createInput(base.versionId),
            complements: [{ addonVersionId: addon.versionId, quantity: 1 }]
        });

        expect((await readStoredVersion(result.planVersionId)).entitlements).toContainEqual({
            key: 'respond_reviews',
            planQuota: null,
            trialQuota: null
        });
    });

    it('takes a capability from another complement of the same plan', async () => {
        const base = await seedBasePlan();
        const events = await seedAddon({
            limits: [{ key: 'max_venue_active_events', value: 5 }]
        });
        const capability = await seedAddon({ entitlements: ['manage_venue_events'] });
        const input = createInput(base.versionId);
        input.entitlements = [{ key: 'publish_venue' }];
        input.complements = [
            { addonVersionId: events.versionId, quantity: 1 },
            { addonVersionId: capability.versionId, quantity: 1 }
        ];

        const result = await create(input);

        expect((await readStoredVersion(result.planVersionId)).limits).toContainEqual({
            key: 'max_venue_active_events',
            value: 7
        });
    });

    const refused = async (input: {
        readonly addon: Parameters<typeof seedAddon>[0];
        readonly why: string;
        readonly quantity?: number;
        readonly entitlements?: { key: string }[];
    }) => {
        const base = await seedBasePlan();
        const addon = await seedAddon(input.addon);
        const body = createInput(base.versionId);
        if (input.entitlements) body.entitlements = input.entitlements;
        body.complements = [{ addonVersionId: addon.versionId, quantity: input.quantity ?? 1 }];

        await expect(create(body)).rejects.toMatchObject({
            code: 'VALIDATION_ERROR',
            reason: 'PRIVATE_PLAN_COMPLEMENT_NOT_APPLICABLE',
            details: { addonVersionId: addon.versionId, why: input.why }
        });
        expect(await plansOfOrigin(base.planId)).toEqual([]);
    };

    const photosLimit = [{ key: 'max_photos_per_venue', value: 20 }];

    it('AC-14.6 USER_SCOPE', () =>
        refused({ addon: { scopeType: 'USER', limits: photosLimit }, why: 'USER_SCOPE' }));

    it('AC-14.6 VERTICAL_NOT_COMPATIBLE', () =>
        refused({
            addon: { verticals: [VerticalEnum.ACCOMMODATION], limits: photosLimit },
            why: 'VERTICAL_NOT_COMPATIBLE'
        }));

    it('AC-14.6 NOT_ON_SALE for a retired product', () =>
        refused({ addon: { retired: true, limits: photosLimit }, why: 'NOT_ON_SALE' }));

    it('AC-14.6 NOT_ON_SALE for a version the product no longer sells', () =>
        refused({ addon: { onSale: false, limits: photosLimit }, why: 'NOT_ON_SALE' }));

    it('AC-14.6 NOT_ON_SALE for a version that does not exist', async () => {
        const base = await seedBasePlan();
        const addonVersionId = crypto.randomUUID();

        await expect(
            create({
                ...createInput(base.versionId),
                complements: [{ addonVersionId, quantity: 1 }]
            })
        ).rejects.toMatchObject({ details: { addonVersionId, why: 'NOT_ON_SALE' } });
    });

    it('AC-14.5 QUANTITY_NOT_ALLOWED for two units of an entitlement', () =>
        refused({
            addon: { entitlements: ['featured_listing'] },
            quantity: 2,
            why: 'QUANTITY_NOT_ALLOWED'
        }));

    it('AC-14.6 MISSING_CAPABILITY of a limit key', () =>
        refused({
            addon: { limits: [{ key: 'max_venue_active_events', value: 5 }] },
            entitlements: [{ key: 'publish_venue' }],
            why: 'MISSING_CAPABILITY'
        }));

    it('AC-14.6 MISSING_CAPABILITY of an entitlement key, before NEEDS_EVENT', () =>
        refused({
            addon: { entitlements: ['featured_event'] },
            entitlements: [{ key: 'publish_venue' }],
            why: 'MISSING_CAPABILITY'
        }));

    it('NEEDS_EVENT for featured_event', () =>
        refused({ addon: { entitlements: ['featured_event'] }, why: 'NEEDS_EVENT' }));
});

describe('createPrivatePlan — refusals', () => {
    it('AC-2.9: a taken slug writes nothing and is free in another vertical', async () => {
        const base = await seedBasePlan();
        const first = createInput(base.versionId);
        await create(first);
        const before = await plansOfOrigin(base.planId);

        await expect(create(first)).rejects.toMatchObject({
            code: 'ALREADY_EXISTS',
            reason: 'PRIVATE_PLAN_SLUG_TAKEN'
        });
        expect(await plansOfOrigin(base.planId)).toEqual(before);

        const other = crypto.randomUUID();
        await getServiceTestDb()
            .insert(plans)
            .values({ id: other, vertical: 'experience', slug: first.slug, name: 'Elsewhere' });
        expect((await readPlan(other))?.slug).toBe(first.slug);
    });

    it('refuses a base of another vertical', async () => {
        const base = await seedBasePlan();

        await expect(
            create({ ...createInput(base.versionId), vertical: VerticalEnum.EXPERIENCE })
        ).rejects.toMatchObject({
            code: 'VALIDATION_ERROR',
            reason: 'PRIVATE_PLAN_BASE_VERTICAL_MISMATCH'
        });
        expect(await plansOfOrigin(base.planId)).toEqual([]);
    });

    it.each(['trial', 'pre_trial', 'floor'])('refuses a %s plan as base', async (role) => {
        const db = getServiceTestDb();
        // One plan per role and vertical: the migrations may already have it.
        const [existing] = await db
            .select({ id: planVersions.id })
            .from(planVersions)
            .innerJoin(plans, eq(plans.id, planVersions.planId))
            .where(and(eq(plans.role, role), eq(plans.vertical, VerticalEnum.VENUE)));
        const versionId =
            existing?.id ?? (await seedBasePlan({ role, entitlements: [], limits: [] })).versionId;
        const body = createInput(versionId);

        await expect(create(body)).rejects.toMatchObject({
            code: 'VALIDATION_ERROR',
            reason: 'PRIVATE_PLAN_BASE_HAS_ROLE'
        });
        expect(await db.select().from(plans).where(eq(plans.slug, body.slug))).toEqual([]);
    });

    it('answers NOT_FOUND for an unknown base', async () => {
        await expect(create(createInput(crypto.randomUUID()))).rejects.toMatchObject({
            code: 'NOT_FOUND',
            reason: 'PRIVATE_PLAN_BASE_NOT_FOUND'
        });
    });

    it.each([
        ['an unknown limit key', { limits: [{ key: 'max_nothing', value: 1 }] }],
        ['an unknown entitlement key', { entitlements: [{ key: 'nothing' }] }],
        ['a limit key as entitlement', { entitlements: [{ key: 'max_photos_per_venue' }] }],
        ['an entitlement key as limit', { limits: [{ key: 'publish_venue', value: 1 }] }],
        ['a negative value', { limits: [{ key: 'max_photos_per_venue', value: -1 }] }],
        ['a negative quota', { entitlements: [{ key: 'respond_reviews', planQuota: -1 }] }],
        ['a quota on a global key', { entitlements: [{ key: 'priority_support', planQuota: 1 }] }],
        [
            'a trial window limit',
            { limits: [{ key: 'max_whatsapp_interactions_per_trial', value: 1 }] }
        ]
    ])('refuses %s', async (_name, override) => {
        const base = await seedBasePlan();

        await expect(create({ ...createInput(base.versionId), ...override })).rejects.toMatchObject(
            { code: 'VALIDATION_ERROR', reason: 'PRIVATE_PLAN_INVALID_VALUES' }
        );
        expect(await plansOfOrigin(base.planId)).toEqual([]);
    });

    it('AC-14.3: a sum reaching the unlimited value writes nothing', async () => {
        const base = await seedBasePlan();
        const photos = await seedAddon({
            limits: [{ key: 'max_photos_per_venue', value: 2_147_483_637 }]
        });

        await expect(
            create({
                ...createInput(base.versionId),
                complements: [{ addonVersionId: photos.versionId, quantity: 1 }]
            })
        ).rejects.toMatchObject({ reason: 'PRIVATE_PLAN_INVALID_VALUES' });
        expect(await plansOfOrigin(base.planId)).toEqual([]);
    });

    it('rolls the plan back when a later insert fails', async () => {
        const base = await seedBasePlan();
        const db = getServiceTestDb();
        await db.execute(sql`CREATE OR REPLACE FUNCTION reject_private_limit_for_test()
            RETURNS TRIGGER AS $$ BEGIN
            IF NEW.value = 424242 THEN RAISE EXCEPTION 'forced limit failure'; END IF;
            RETURN NEW; END; $$ LANGUAGE plpgsql`);
        await db.execute(sql`CREATE TRIGGER trg_test_private_limit BEFORE INSERT ON plan_version_limit
            FOR EACH ROW EXECUTE FUNCTION reject_private_limit_for_test()`);
        const body = createInput(base.versionId);
        body.limits = [{ key: 'max_photos_per_venue', value: 424242 }];

        try {
            await expect(create(body)).rejects.toThrow();
        } finally {
            await db.execute(sql`DROP TRIGGER trg_test_private_limit ON plan_version_limit`);
        }
        expect(await plansOfOrigin(base.planId)).toEqual([]);
    });

    it.each([
        ['without the permission', { id: crypto.randomUUID(), roles: [], permissions: [] }],
        [
            'with only the public catalog permission',
            {
                id: crypto.randomUUID(),
                roles: [],
                permissions: [PermissionEnum.MAINTENANCE_MODE_WRITE]
            }
        ],
        ['that is the system actor', { ...agreementActor(), _isSystemActor: true }]
    ])('refuses an actor %s before reading anything', async (_name, stranger) => {
        await expect(
            createPrivatePlan({ actor: stranger, input: createInput(crypto.randomUUID()) })
        ).rejects.toMatchObject({
            code: 'FORBIDDEN',
            reason: 'ADMINISTRATIVE_ACTION_FORBIDDEN'
        });
    });
});

describe('createPrivatePlan — the plan of origin lock', () => {
    /** Waits until some backend of this database is blocked on a row lock. */
    async function waitForBlockedBackend() {
        for (let attempt = 0; attempt < 200; attempt += 1) {
            const result = await getServiceTestDb().execute(
                sql`SELECT count(*)::int AS waiting FROM pg_stat_activity
                    WHERE datname = current_database() AND wait_event_type = 'Lock'`
            );
            const [row] = result.rows as { waiting: number }[];
            if ((row?.waiting ?? 0) > 0) return;
            await new Promise((resolve) => setTimeout(resolve, 25));
        }
        throw new Error('nothing waited for the lock');
    }

    it('waits for whoever holds the origin, then reads what they committed', async () => {
        const base = await seedBasePlan();
        const privateBase = await create(createInput(base.versionId));
        const second = await create(createInput(base.versionId));
        let settled = false;
        let pending: Promise<{ planId: string }> | undefined;

        await getServiceTestDb().transaction(async (tx) => {
            await tx.select().from(plans).where(eq(plans.id, base.planId)).for('update');
            // The base is a PRIVATE plan: only the lock of its ORIGIN blocks it.
            pending = create(createInput(privateBase.planVersionId)).finally(() => {
                settled = true;
            });
            await waitForBlockedBackend();
            expect(settled).toBe(false);
            await tx
                .update(plans)
                .set({ description: 'Launched meanwhile' })
                .where(eq(plans.id, privateBase.planId));
        });

        const result = await (pending as Promise<{ planId: string }>);
        expect((await readPlan(result.planId))?.description).toBe('Launched meanwhile');
        expect(second.planId).not.toBe(result.planId);
    });

    it('shares the lock with another creation', async () => {
        const base = await seedBasePlan();

        await getServiceTestDb().transaction(async (tx) => {
            await tx.select().from(plans).where(eq(plans.id, base.planId)).for('share');
            await expect(create(createInput(base.versionId))).resolves.toMatchObject({
                planId: expect.any(String)
            });
        });
    }, 10_000);
});
