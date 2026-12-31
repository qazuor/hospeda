/**
 * Every admin write that changes what the public price pages show purges their cache once, after
 * the write succeeded (HOS-4566). Previews and refused writes never purge.
 *
 * @module test/routes/plan-catalog/pricing-cache-purge
 */

import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { Hono } from 'hono';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppBindings } from '../../../src/types';
import { injectClock, systemClock } from '../../../src/utils/clock';

const { mockPurge, service } = vi.hoisted(() => ({
    mockPurge: vi.fn(),
    service: {
        publishPlanVersion: vi.fn(),
        previewPlanVersion: vi.fn(),
        setCyclePrice: vi.fn(),
        previewCyclePrice: vi.fn(),
        createAddonProduct: vi.fn(),
        publishAddonVersion: vi.fn(),
        previewAddonVersionPublication: vi.fn(),
        retireAddonProduct: vi.fn(),
        unretireAddonProduct: vi.fn()
    }
}));

vi.mock('@repo/service-core', async (importActual) => ({
    ...(await importActual<typeof import('@repo/service-core')>()),
    ...service,
    purgePricingPagesCache: mockPurge
}));
vi.mock('../../../src/utils/effective-set-cache.js', async (importActual) => ({
    ...(await importActual<typeof import('../../../src/utils/effective-set-cache')>()),
    invalidateAllEffectiveSets: vi.fn().mockResolvedValue(undefined)
}));
vi.mock('../../../src/routes/billing-addon-product/admin/ports.js', () => ({
    buildAddonVersionPublicationPorts: () => ({})
}));

const { adminPlanCatalogRoutes } = await import('../../../src/routes/plan-catalog/admin/index.js');
const { adminBillingPriceRoutes } = await import(
    '../../../src/routes/billing-price/admin/index.js'
);
const { adminBillingAddonProductRoutes } = await import(
    '../../../src/routes/billing-addon-product/admin/index.js'
);

const USER_ID = '11111111-1111-4111-8111-111111111111';
const ID = '22222222-2222-4222-8222-222222222222';
const OTHER_ID = '33333333-3333-4333-8333-333333333333';
const VERSION = {
    rank: 1,
    sellable: true,
    trialDays: 0,
    graceDays: 5,
    allowsPause: false,
    inheritsTouristVip: false
};
const PLAN_BODY = {
    ...VERSION,
    entitlements: [],
    limits: [],
    cycles: ['monthly'],
    prices: [{ cycle: 'monthly', amount: 150_000 }]
};
const PRICE_BODY = { planVersionId: ID, cycle: 'monthly', amount: 150_000 };
const ADDON_BODY = { addonVersionId: ID, price: 150_000 };
const PRODUCT = {
    addonId: OTHER_ID,
    versionId: ID,
    price: 150_000,
    chargeKind: 'UNA_VEZ',
    cycle: null,
    compatibleVerticals: ['accommodation']
};

interface WriteCase {
    readonly name: string;
    readonly method: 'POST' | 'DELETE';
    readonly path: string;
    readonly payload?: unknown;
    readonly write: keyof typeof service;
    readonly result: unknown;
}

const WRITES: readonly WriteCase[] = [
    {
        name: 'plan version publication',
        method: 'POST',
        path: `/plans-api/plans/${ID}/versions`,
        payload: { ...PLAN_BODY, confirmed: true },
        write: 'publishPlanVersion',
        result: {
            ...VERSION,
            id: OTHER_ID,
            planId: ID,
            vertical: 'accommodation',
            current: true,
            createdAt: new Date()
        }
    },
    {
        name: 'cycle price change',
        method: 'POST',
        path: '/prices',
        payload: { ...PRICE_BODY, expectedPreviousAmount: null, confirmed: true },
        write: 'setCyclePrice',
        result: {
            billingOption: { id: OTHER_ID, ...PRICE_BODY, currency: 'ARS' },
            previousAmount: null,
            newAmount: 150_000,
            domainEventId: OTHER_ID
        }
    },
    {
        name: 'add-on product creation',
        method: 'POST',
        path: '/addons',
        payload: PRODUCT,
        write: 'createAddonProduct',
        result: { ...PRODUCT, id: ID, currency: 'ARS' }
    },
    {
        name: 'add-on version publication',
        method: 'POST',
        path: `/addons/${ID}/version-publication`,
        payload: {
            ...ADDON_BODY,
            expectedCurrentVersionId: OTHER_ID,
            expectedCurrentPrice: 100_000
        },
        write: 'publishAddonVersion',
        result: {
            product: { id: ID, addonId: OTHER_ID, versionId: ID, price: 150_000 },
            domainEventId: OTHER_ID
        }
    },
    {
        name: 'add-on retirement',
        method: 'POST',
        path: `/addons/${ID}/retirement`,
        write: 'retireAddonProduct',
        result: { productId: ID, retiredAt: new Date() }
    },
    {
        name: 'add-on return to sale',
        method: 'DELETE',
        path: `/addons/${ID}/retirement`,
        write: 'unretireAddonProduct',
        result: { productId: ID, retiredAt: null }
    }
];

const PREVIEWS = [
    {
        path: `/plans-api/plans/${ID}/versions/preview`,
        payload: PLAN_BODY,
        read: 'previewPlanVersion'
    },
    { path: '/prices/preview', payload: PRICE_BODY, read: 'previewCyclePrice' },
    {
        path: `/addons/${ID}/version-publication/preview`,
        payload: ADDON_BODY,
        read: 'previewAddonVersionPublication'
    }
] as const;

function send(input: {
    readonly method: string;
    readonly path: string;
    readonly payload?: unknown;
}) {
    const app = new Hono<AppBindings>();
    app.onError((_error, c) => c.json({ success: false }, 500));
    app.use((c, next) => {
        c.set('actor', {
            id: USER_ID,
            roles: [RoleEnum.SUPER_ADMIN],
            permissions: Object.values(PermissionEnum)
        });
        return next();
    });
    app.route('/plans-api', adminPlanCatalogRoutes);
    app.route('/prices', adminBillingPriceRoutes);
    app.route('/addons', adminBillingAddonProductRoutes);
    return app.request(input.path, {
        method: input.method,
        headers: { 'content-type': 'application/json' },
        body: input.payload === undefined ? undefined : JSON.stringify(input.payload)
    });
}

beforeEach(() => {
    // The composition root injects it in the app; publishing a plan version reads it.
    injectClock({ clock: systemClock });
    mockPurge.mockReset().mockResolvedValue(undefined);
    for (const fn of Object.values(service)) fn.mockReset();
});

describe('catalog writes purge the public price pages (HOS-4566)', () => {
    it.each(WRITES)('$name purges once, as the acting admin, after the write', async (c) => {
        service[c.write].mockResolvedValue(c.result);

        const response = await send(c);

        expect(response.status, await response.clone().text()).toBeLessThan(300);
        expect(mockPurge).toHaveBeenCalledTimes(1);
        expect(mockPurge).toHaveBeenCalledWith({ triggeredBy: USER_ID });
        const [written] = service[c.write].mock.invocationCallOrder;
        const [purged] = mockPurge.mock.invocationCallOrder;
        expect(purged).toBeGreaterThan(written ?? Number.POSITIVE_INFINITY);
    });

    it.each(WRITES)('$name does not purge when the write fails', async (c) => {
        service[c.write].mockRejectedValue(new Error('refused'));

        const response = await send(c);

        expect(response.status).toBeGreaterThanOrEqual(400);
        expect(service[c.write]).toHaveBeenCalledTimes(1);
        expect(mockPurge).not.toHaveBeenCalled();
    });

    it.each(PREVIEWS)('$path never purges', async (c) => {
        service[c.read].mockResolvedValue({});
        await send({ ...c, method: 'POST' });
        expect(service[c.read]).toHaveBeenCalledTimes(1);
        expect(mockPurge).not.toHaveBeenCalled();
    });
});
