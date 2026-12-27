/**
 * HOS-3284: `GET /options` of the commercial proposals. It answers only to
 * `COMMERCIAL_PROPOSAL_MANAGE` (AC-5.3), words every name in the requested
 * language and holds no plan or add-on price (AC-1.8).
 */
import { addonProducts, billingOptions, getDb } from '@repo/db';
import { CommercialProposalOptionsSchema, PermissionEnum } from '@repo/schemas';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import {
    ADDON_PRICE,
    createProposalApp,
    PLAN_PRICE,
    proposalHeaders,
    proposalsPath,
    seedCatalog,
    seedStaff
} from './fixtures';

/** Every property name and every number of a JSON value. */
function walk(value: unknown, keys: string[], numbers: number[]): void {
    if (typeof value === 'number') numbers.push(value);
    if (value === null || typeof value !== 'object') return;
    for (const [key, child] of Object.entries(value)) {
        if (!Array.isArray(value)) keys.push(key);
        walk(child, keys, numbers);
    }
}

describe('GET /api/v1/admin/commercial-proposals/options', () => {
    let app: ReturnType<typeof createProposalApp>;
    let staffId: string;
    let catalog: Awaited<ReturnType<typeof seedCatalog>>;

    beforeAll(async () => {
        vi.stubEnv('HOSPEDA_ALLOW_MOCK_ACTOR', 'true');
        await testDb.setup();
        validateApiEnv();
        app = createProposalApp();
        staffId = await seedStaff();
        catalog = await seedCatalog();
    });

    afterAll(async () => {
        await catalog?.retire();
        vi.unstubAllEnvs();
        await testDb.teardown();
    });

    const get = (query: string, headers: Record<string, string>) =>
        app.request(`${proposalsPath}/options${query}`, { headers });

    it('answers 401 to a guest and 403 without the permission, before reading the query', async () => {
        const guest = await get('?locale=es', proposalHeaders());
        expect(guest.status).toBe(401);

        const denied = proposalHeaders({
            id: staffId,
            permissions: [PermissionEnum.ACCESS_PANEL_ADMIN, PermissionEnum.BILLING_SETTINGS_VIEW]
        });
        expect((await get('?locale=es', denied)).status).toBe(403);
        // An invalid query must still answer 403: the route gate comes first.
        expect((await get('?locale=xx', denied)).status).toBe(403);

        const invalid = await get('?locale=xx', proposalHeaders({ id: staffId }));
        expect(invalid.status).toBe(400);
    });

    it.each([
        ['es', 'Estadísticas básicas', 'Alojamientos publicados'],
        ['en', 'Basic statistics', 'Published accommodations'],
        ['pt', 'Estatísticas básicas', 'Hospedagens publicadas']
    ])('words the catalog in %s', async (locale, entitlement, limit) => {
        const response = await get(`?locale=${locale}`, proposalHeaders({ id: staffId }));

        expect(response.status).toBe(200);
        const data = CommercialProposalOptionsSchema.parse((await response.json()).data);
        expect(data.verticals.map((entry) => entry.vertical)).toEqual([
            'accommodation',
            'venue',
            'experience',
            'tourist',
            'partner'
        ]);
        const accommodation = data.verticals[0];
        expect(
            accommodation?.entitlements.find((entry) => entry.key === 'view_basic_stats')
        ).toEqual({ key: 'view_basic_stats', label: entitlement, metered: false });
        expect(accommodation?.limits.find((entry) => entry.key === 'max_accommodations')).toEqual({
            key: 'max_accommodations',
            label: limit
        });
        expect(
            accommodation?.plans.find((plan) => plan.planVersionId === catalog.planVersionId)
        ).toEqual({
            planId: catalog.planId,
            planVersionId: catalog.planVersionId,
            name: 'Proposal API plan',
            inheritsTouristVip: false,
            entitlements: [
                { key: 'publish_accommodations', quota: null },
                { key: 'view_basic_stats', quota: null }
            ],
            limits: [{ key: 'max_accommodations', value: 3 }]
        });
        expect(
            accommodation?.complements.find(
                (entry) => entry.addonVersionId === catalog.addonVersionId
            )
        ).toMatchObject({ name: 'Proposal API addon', scope: 'LISTING', allowsQuantity: true });
        expect(data.cardAmountBounds).toEqual({ floorMinor: 1500, ceilingMinor: 200_000_000 });
    });

    it('holds no seeded price and no property that names one', async () => {
        const response = await get('?locale=es', proposalHeaders({ id: staffId }));
        const body = await response.text();
        const { cardAmountBounds: _bounds, ...data } = JSON.parse(body).data;

        const keys: string[] = [];
        const numbers: number[] = [];
        walk(data, keys, numbers);
        const prices = [
            ...(await getDb().select({ value: billingOptions.amount }).from(billingOptions)),
            ...(await getDb().select({ value: addonProducts.price }).from(addonProducts))
        ].map((row) => row.value);

        expect(prices).toEqual(expect.arrayContaining([PLAN_PRICE, ADDON_PRICE]));
        expect(numbers.length).toBeGreaterThan(0);
        expect(numbers.filter((value) => prices.includes(value))).toEqual([]);
        expect(body).not.toContain(String(PLAN_PRICE));
        expect(body).not.toContain(String(ADDON_PRICE));
        expect(keys.filter((key) => /price|amount/i.test(key))).toEqual([]);
    });
});
