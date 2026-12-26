/** HOS-3534: the four private plan routes of administrative action 28 (HOS-2211). */
import { eq, getDb, max, plans, planVersionLimits, planVersions } from '@repo/db';
import { PermissionEnum } from '@repo/schemas';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { initApp } from '../../../src/app.js';
import { validateApiEnv } from '../../../src/utils/env.js';
import { testDb } from '../../e2e/setup/test-database.js';
import { actorHeaders } from '../billing-price/cycle-price-fixtures.js';

const audit = vi.hoisted(() => vi.fn());
vi.mock('../../../src/utils/audit-logger', async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    auditLog: audit
}));

const PATH = '/api/v1/admin/billing/agreements/private-plans';
const ANONYMOUS = { 'Content-Type': 'application/json', 'User-Agent': 'vitest' };

/** A non-SUPER_ADMIN with panel access and, unless told otherwise, only this permission. */
const headers = (
    permissions: readonly PermissionEnum[] = [
        PermissionEnum.ACCESS_PANEL_ADMIN,
        PermissionEnum.BILLING_MANAGE_AGREEMENTS
    ]
): Record<string, string> => ({
    ...actorHeaders(crypto.randomUUID()),
    'x-mock-actor-role': 'ADMIN',
    'x-mock-actor-permissions': JSON.stringify(permissions)
});

const WITHOUT = [PermissionEnum.ACCESS_PANEL_ADMIN, PermissionEnum.MAINTENANCE_MODE_WRITE];

let app: ReturnType<typeof initApp>;

async function call(input: {
    readonly path: string;
    readonly body?: unknown;
    readonly headers?: Record<string, string>;
}) {
    const response = await app.request(input.path, {
        method: input.body === undefined ? 'GET' : 'POST',
        headers: input.headers ?? headers(),
        ...(input.body === undefined ? {} : { body: JSON.stringify(input.body) })
    });
    return { status: response.status, json: await response.json() };
}

/** The rank after the highest one a venue version holds, so reruns never collide. */
async function nextVenueRank(db: Pick<ReturnType<typeof getDb>, 'select'>): Promise<number> {
    const [row] = await db
        .select({ highest: max(planVersions.rank) })
        .from(planVersions)
        .where(eq(planVersions.vertical, 'venue'));
    return (row?.highest ?? 0) + 1;
}

async function seedBasePlan() {
    return getDb().transaction(async (tx) => {
        const slug = `route-base-${crypto.randomUUID().slice(0, 8)}`;
        const [plan] = await tx
            .insert(plans)
            .values({ vertical: 'venue', slug, name: `Base ${slug}` })
            .returning({ id: plans.id });
        if (!plan) throw new Error('Missing plan');
        const [version] = await tx
            .insert(planVersions)
            .values({
                planId: plan.id,
                vertical: 'venue',
                rank: await nextVenueRank(tx),
                sellable: true,
                current: true,
                graceDays: 5,
                trialDays: 10,
                allowsPause: true
            })
            .returning({ id: planVersions.id });
        if (!version) throw new Error('Missing version');
        await tx
            .insert(planVersionLimits)
            .values({ planVersionId: version.id, key: 'max_photos_per_venue', value: 10 });
        return { planId: plan.id, versionId: version.id };
    });
}

const content = () => ({
    entitlements: [] as { key: string }[],
    limits: [{ key: 'max_photos_per_venue', value: 12 }],
    inheritsTouristVip: false,
    complements: [] as { addonVersionId: string; quantity: number }[]
});

const createBody = (basePlanVersionId: string) => ({
    vertical: 'venue',
    name: 'Route plan',
    slug: `route-private-${crypto.randomUUID().slice(0, 8)}`,
    basePlanVersionId,
    ...content()
});

const routes = [
    { path: PATH },
    { path: `${PATH}/options?vertical=venue` },
    { path: PATH, body: createBody(crypto.randomUUID()) },
    { path: `${PATH}/${crypto.randomUUID()}/versions`, body: content() }
];

describe('private plan routes (HOS-2211)', () => {
    beforeAll(async () => {
        vi.stubEnv('HOSPEDA_ALLOW_MOCK_ACTOR', 'true');
        await testDb.setup();
        validateApiEnv();
        app = initApp();
    });
    afterAll(async () => {
        await testDb.teardown();
        vi.unstubAllEnvs();
    });

    it.each(routes)('answers 401 without a session on $path', async ({ path, body }) => {
        const result = await call({ path, body, headers: ANONYMOUS });

        expect(result.status).toBe(401);
    });

    it.each(routes)('AC-10.5: answers 403 without the permission on $path', async (route) => {
        const result = await call({ ...route, headers: headers(WITHOUT) });

        expect(result.status).toBe(403);
    });

    it.each([
        { path: `${PATH}?vertical=nope` },
        { path: `${PATH}/options` },
        { path: PATH, body: {} },
        { path: `${PATH}/nope/versions`, body: {} }
    ])('answers 403 before judging the input of $path', async (route) => {
        const result = await call({ ...route, headers: headers(WITHOUT) });

        expect(result.status).toBe(403);
    });

    it('AC-10.6: serves the whole flow with only that permission', async () => {
        const base = await seedBasePlan();
        audit.mockClear();

        const options = await call({ path: `${PATH}/options?vertical=venue` });
        expect(options.status).toBe(200);
        expect(options.json.data.basePlans.map((row: { planId: string }) => row.planId)).toContain(
            base.planId
        );

        const created = await call({ path: PATH, body: createBody(base.versionId) });
        expect(created.status).toBe(201);
        const { planId, planVersionId } = created.json.data;

        const published = await call({ path: `${PATH}/${planId}/versions`, body: content() });
        expect(published.status).toBe(201);
        expect(published.json.data.planId).toBe(planId);
        expect(published.json.data.planVersionId).not.toBe(planVersionId);

        const listed = await call({ path: `${PATH}?vertical=venue` });
        expect(listed.status).toBe(200);
        expect(
            listed.json.data.plans.find((row: { planId: string }) => row.planId === planId)
        ).toMatchObject({
            currentVersion: {
                planVersionId: published.json.data.planVersionId,
                ownLimits: [{ key: 'max_photos_per_venue', value: 12, alsoFromComplement: false }]
            },
            liveAgreementCount: 0
        });
        expect(audit.mock.calls.map(([entry]) => [entry.action, entry.resourceId])).toEqual(
            expect.arrayContaining([
                ['create', planId],
                ['update', planId]
            ])
        );
    });

    it('AC-2.7: answers 400 to a field agreements fix, before looking anything up', async () => {
        for (const field of ['trialDays', 'graceDays', 'allowsPause', 'rank', 'paymentMethods']) {
            const create = await call({
                path: PATH,
                body: { ...createBody(crypto.randomUUID()), [field]: 1 }
            });
            const publish = await call({
                path: `${PATH}/${crypto.randomUUID()}/versions`,
                body: { ...content(), [field]: 1 }
            });

            expect([field, create.status, publish.status]).toEqual([field, 400, 400]);
        }
    });

    it('answers 400 to a bad plan id and to options without a vertical', async () => {
        const badId = await call({ path: `${PATH}/nope/versions`, body: content() });
        const noVertical = await call({ path: `${PATH}/options` });

        expect([badId.status, noVertical.status]).toEqual([400, 400]);
    });

    it('AC-2.9: answers 404 for an unknown base and for a PUBLIC or unknown plan', async () => {
        const base = await seedBasePlan();

        const unknownBase = await call({ path: PATH, body: createBody(crypto.randomUUID()) });
        const publicPlan = await call({
            path: `${PATH}/${base.planId}/versions`,
            body: content()
        });
        const unknownPlan = await call({
            path: `${PATH}/${crypto.randomUUID()}/versions`,
            body: content()
        });

        expect(unknownBase.status).toBe(404);
        expect(unknownBase.json.error.reason).toBe('PRIVATE_PLAN_BASE_NOT_FOUND');
        for (const result of [publicPlan, unknownPlan]) {
            expect(result.status).toBe(404);
            expect(result.json.error).toMatchObject({
                code: 'NOT_FOUND',
                reason: 'PRIVATE_PLAN_NOT_FOUND'
            });
        }
    });

    it('AC-2.9: answers 409 to a taken slug', async () => {
        const base = await seedBasePlan();
        const body = createBody(base.versionId);
        await call({ path: PATH, body });

        const again = await call({ path: PATH, body });

        expect(again.status).toBe(409);
        expect(again.json.error).toMatchObject({
            code: 'ALREADY_EXISTS',
            reason: 'PRIVATE_PLAN_SLUG_TAKEN'
        });
    });

    it('answers 422 to each business refusal, publishing which add-on and why', async () => {
        const base = await seedBasePlan();
        const addonVersionId = crypto.randomUUID();

        const complement = await call({
            path: PATH,
            body: {
                ...createBody(base.versionId),
                complements: [{ addonVersionId, quantity: 1 }]
            }
        });
        const values = await call({
            path: PATH,
            body: {
                ...createBody(base.versionId),
                limits: [{ key: 'max_photos_per_venue', value: -1 }]
            }
        });
        const mismatch = await call({
            path: PATH,
            body: { ...createBody(base.versionId), vertical: 'experience' }
        });

        expect(complement.status).toBe(422);
        expect(complement.json.error).toMatchObject({
            code: 'VALIDATION_ERROR',
            reason: 'PRIVATE_PLAN_COMPLEMENT_NOT_APPLICABLE',
            details: { addonVersionId, why: 'NOT_ON_SALE' }
        });
        expect([values.status, values.json.error.reason]).toEqual([
            422,
            'PRIVATE_PLAN_INVALID_VALUES'
        ]);
        expect([mismatch.status, mismatch.json.error.reason]).toEqual([
            422,
            'PRIVATE_PLAN_BASE_VERTICAL_MISMATCH'
        ]);
        const derived = await getDb()
            .select()
            .from(plans)
            .where(eq(plans.originPlanId, base.planId));
        expect(derived).toEqual([]);
    });

    it('answers 422 to a base that has a role', async () => {
        const [floor] = await getDb()
            .select({ id: planVersions.id, vertical: plans.vertical })
            .from(planVersions)
            .innerJoin(plans, eq(plans.id, planVersions.planId))
            .where(eq(plans.role, 'floor'))
            .limit(1);
        if (!floor) throw new Error('The migrated catalog has no floor plan');

        const result = await call({
            path: PATH,
            body: { ...createBody(floor.id), vertical: floor.vertical, limits: [] }
        });

        expect([result.status, result.json.error.reason]).toEqual([
            422,
            'PRIVATE_PLAN_BASE_HAS_ROLE'
        ]);
    });
});
