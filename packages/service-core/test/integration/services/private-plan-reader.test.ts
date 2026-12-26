/** HOS-3533: the reads of the private plan editor (HOS-2211 AC-2.4, AC-10.6, AC-14.7). */
import { eq, plans, planVersions, sql, users } from '@repo/db';
import { PermissionEnum, VerticalEnum } from '@repo/schemas';
import { afterAll, describe, expect, it } from 'vitest';
import {
    readPrivatePlanOptions,
    readPrivatePlans
} from '../../../src/services/plan-catalog/private-plan.reader.js';
import {
    createPrivatePlan,
    publishPrivatePlanVersion
} from '../../../src/services/plan-catalog/private-plan.service.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import {
    agreementActor,
    createInput,
    seedAddon,
    seedBasePlan
} from './support/private-plan-writer-fixtures.js';

afterAll(closeServiceTestPool);

const actor = agreementActor();
const vertical = VerticalEnum.VENUE;

async function seedPlan(complements: { addonVersionId: string; quantity: number }[] = []) {
    const base = await seedBasePlan();
    const input = { ...createInput(base.versionId), complements };
    const created = await createPrivatePlan({ actor, input });
    return { base, input, ...created };
}

const listed = async (planId: string) => {
    const { plans: rows } = await readPrivatePlans({ actor, vertical });
    const found = rows.find((row) => row.planId === planId);
    if (!found) throw new Error('private plan not listed');
    return found;
};

/** An agreement in the given status with one venue line on the version. */
async function seedAgreement(planVersionId: string, status: string) {
    const [userId, agreementId, versionId] = Array.from({ length: 3 }, () =>
        crypto.randomUUID()
    ) as [string, string, string];
    await getServiceTestDb().transaction(async (tx) => {
        await tx.insert(users).values({ id: userId, email: `${userId}@local.test`, slug: userId });
        const ended = status === 'WITHDRAWN';
        await tx.execute(sql`INSERT INTO agreement(id, customer_user_id, trade_name, status,
            created_by, ended_at, end_reason) VALUES (${agreementId}, ${userId}, 'Trade',
            ${status}, ${userId}, ${ended ? sql`now()` : null},
            ${ended ? 'STAFF_CANCELLED' : null})`);
        await tx.execute(sql`INSERT INTO agreement_version(id, agreement_id, version_number,
            payment_method, amount_minor, cycle, grace_days, change_kind, status, created_by)
            VALUES (${versionId}, ${agreementId}, 1, 'CARD', 1500, 'monthly', 0, 'INITIAL',
            'OFFERED', ${userId})`);
        await tx.execute(sql`INSERT INTO agreement_version_line(agreement_version_id, vertical,
            plan_version_id) VALUES (${versionId}, 'venue', ${planVersionId})`);
    });
}

describe('readPrivatePlans', () => {
    it('AC-14.7: returns stored values, own values and complements of the current version', async () => {
        const photos = await seedAddon({ limits: [{ key: 'max_photos_per_venue', value: 20 }] });
        const reviews = await seedAddon({ entitlements: ['respond_reviews'] });
        const f = await seedPlan([
            { addonVersionId: photos.versionId, quantity: 2 },
            { addonVersionId: reviews.versionId, quantity: 1 }
        ]);

        const plan = await listed(f.planId);

        const [version] = await getServiceTestDb()
            .select()
            .from(planVersions)
            .where(eq(planVersions.id, f.planVersionId));
        const complement = (addon: typeof photos, quantity: number) => ({
            addonVersionId: addon.versionId,
            addonId: addon.addonId,
            slug: addon.slug,
            name: `Add-on ${addon.slug}`,
            quantity
        });
        expect(plan).toEqual({
            planId: f.planId,
            vertical: 'venue',
            slug: f.input.slug,
            name: 'Hotel group',
            originPlan: { planId: f.base.planId, name: 'Public base' },
            currentVersion: {
                planVersionId: f.planVersionId,
                createdAt: version?.createdAt.toISOString(),
                inheritsTouristVip: false,
                entitlements: [
                    { key: 'manage_venue_events', planQuota: null },
                    { key: 'publish_venue', planQuota: null },
                    { key: 'respond_reviews', planQuota: null }
                ],
                limits: [
                    { key: 'max_photos_per_venue', value: 50 },
                    { key: 'max_venue_active_events', value: 2 }
                ],
                ownEntitlements: [
                    { key: 'manage_venue_events', planQuota: null, alsoFromComplement: false },
                    { key: 'publish_venue', planQuota: null, alsoFromComplement: false },
                    { key: 'respond_reviews', planQuota: null, alsoFromComplement: true }
                ],
                ownLimits: [
                    { key: 'max_photos_per_venue', value: 10, alsoFromComplement: false },
                    { key: 'max_venue_active_events', value: 2, alsoFromComplement: false }
                ],
                complements: [complement(photos, 2), complement(reviews, 1)].sort((a, b) =>
                    a.slug < b.slug ? -1 : 1
                )
            },
            liveAgreementCount: 0
        });
    });

    it('shows only the current version', async () => {
        const f = await seedPlan();
        const next = await publishPrivatePlanVersion({
            actor,
            planId: f.planId,
            input: {
                entitlements: [],
                limits: [{ key: 'max_photos_per_venue', value: 3 }],
                inheritsTouristVip: true,
                complements: []
            }
        });

        const { currentVersion } = await listed(f.planId);

        expect(currentVersion).toMatchObject({
            planVersionId: next.planVersionId,
            inheritsTouristVip: true,
            entitlements: [],
            limits: [{ key: 'max_photos_per_venue', value: 3 }]
        });
    });

    it('counts OFFERED and ACTIVE agreements on any version, once each', async () => {
        const f = await seedPlan();
        const other = await seedPlan();
        await seedAgreement(f.planVersionId, 'OFFERED');
        await publishPrivatePlanVersion({
            actor,
            planId: f.planId,
            input: {
                entitlements: [],
                limits: [],
                inheritsTouristVip: false,
                complements: []
            }
        });
        await seedAgreement(f.planVersionId, 'ACTIVE');
        await seedAgreement(f.planVersionId, 'WITHDRAWN');

        expect((await listed(f.planId)).liveAgreementCount).toBe(2);
        expect((await listed(other.planId)).liveAgreementCount).toBe(0);
    });

    it('lists no public plan and filters by vertical', async () => {
        const f = await seedPlan();

        const all = await readPrivatePlans({ actor });
        const elsewhere = await readPrivatePlans({ actor, vertical: VerticalEnum.EXPERIENCE });

        expect(all.plans.map((row) => row.planId)).toContain(f.planId);
        expect(all.plans.map((row) => row.planId)).not.toContain(f.base.planId);
        expect(elsewhere.plans.map((row) => row.planId)).not.toContain(f.planId);
    });
});

describe('readPrivatePlanOptions', () => {
    it('AC-2.4: offers current versions of public and private plans without a role', async () => {
        const f = await seedPlan();
        await seedAgreement(f.planVersionId, 'ACTIVE');

        const { basePlans } = await readPrivatePlanOptions({ actor, vertical });

        expect(basePlans.find((row) => row.planId === f.planId)).toEqual({
            planId: f.planId,
            planVersionId: f.planVersionId,
            slug: f.input.slug,
            name: 'Hotel group',
            visibility: 'PRIVATE',
            entitlements: [
                { key: 'manage_venue_events', planQuota: null },
                { key: 'publish_venue', planQuota: null },
                { key: 'respond_reviews', planQuota: 8 }
            ],
            limits: [
                { key: 'max_photos_per_venue', value: 10 },
                { key: 'max_venue_active_events', value: 2 }
            ],
            inheritsTouristVip: false
        });
        expect(basePlans.find((row) => row.planId === f.base.planId)).toMatchObject({
            planVersionId: f.base.versionId,
            visibility: 'PUBLIC'
        });
        const roles = await getServiceTestDb()
            .select({ id: plans.id, role: plans.role, vertical: plans.vertical })
            .from(plans);
        const excluded = roles.filter((row) => row.role !== null || row.vertical !== vertical);
        const offered = new Set(basePlans.map((row) => row.planId));
        expect(excluded.length).toBeGreaterThan(0);
        expect(excluded.filter((row) => offered.has(row.id))).toEqual([]);
    });

    it('offers only add-ons that can be a complement, with their maximum quantity', async () => {
        const photos = await seedAddon({ limits: [{ key: 'max_photos_per_venue', value: 20 }] });
        const flag = await seedAddon({ entitlements: ['featured_listing'] });
        const refused = [
            await seedAddon({ scopeType: 'USER' }),
            await seedAddon({ verticals: [VerticalEnum.EXPERIENCE] }),
            await seedAddon({ retired: true }),
            await seedAddon({ entitlements: ['featured_event'] })
        ];
        const superseded = await seedAddon({ onSale: false });

        const { complements } = await readPrivatePlanOptions({ actor, vertical });

        const byId = new Map(complements.map((row) => [row.addonVersionId, row]));
        expect(byId.get(photos.versionId)).toEqual({
            addonVersionId: photos.versionId,
            slug: photos.slug,
            name: `Add-on ${photos.slug}`,
            maxQuantity: null,
            grants: {
                entitlements: [],
                limits: [{ key: 'max_photos_per_venue', value: 20 }]
            }
        });
        expect(byId.get(flag.versionId)).toMatchObject({
            maxQuantity: 1,
            grants: { entitlements: ['featured_listing'], limits: [] }
        });
        for (const addon of [...refused, superseded]) {
            expect(byId.has(addon.versionId)).toBe(false);
        }
    });

    it.each([
        ['list', (stranger: typeof actor) => readPrivatePlans({ actor: stranger })],
        [
            'options',
            (stranger: typeof actor) => readPrivatePlanOptions({ actor: stranger, vertical })
        ]
    ])('refuses the %s without the permission', async (_name, read) => {
        const stranger = { ...actor, permissions: [PermissionEnum.MAINTENANCE_MODE_WRITE] };

        await expect(read(stranger)).rejects.toMatchObject({
            reason: 'ADMINISTRATIVE_ACTION_FORBIDDEN'
        });
    });
});
