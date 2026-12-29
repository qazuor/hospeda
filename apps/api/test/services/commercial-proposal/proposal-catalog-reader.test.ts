/**
 * HOS-3282: the reader assembles what the price-free model returns.
 */
import type { ProposalPlanVersionRow } from '@repo/db';
import { describe, expect, it, vi } from 'vitest';
import { createProposalCatalogReader } from '../../../src/services/commercial-proposal/proposal-catalog-reader';

const row: ProposalPlanVersionRow = {
    planId: 'plan-1',
    planVersionId: 'version-1',
    vertical: 'venue',
    slug: 'venue-pro',
    name: 'Pro',
    role: null,
    rank: 2,
    sellable: false,
    current: false,
    inheritsTouristVip: false,
    entitlements: [],
    limits: [{ key: 'max_venues', value: 2 }]
};

// `@repo/db` is mocked globally in this app, so the model is a stand-in.
function fakeModel() {
    return {
        findQuotablePlanVersions: vi.fn(),
        findPlanVersion: vi.fn(),
        findPlanVersions: vi.fn<() => Promise<readonly ProposalPlanVersionRow[]>>(async () => []),
        findSellableAddonVersions: vi.fn()
    };
}

describe('createProposalCatalogReader', () => {
    it('reads old versions through the batch model without consulting current options', async () => {
        const model = fakeModel();
        model.findPlanVersions.mockResolvedValue([row]);
        const reader = createProposalCatalogReader({ model });
        const result = await reader.readPlanVersions({ planVersionIds: ['version-1', 'missing'] });
        expect(result).toMatchObject([
            { planVersionId: 'version-1', current: false, limits: row.limits }
        ]);
        expect(model.findPlanVersions).toHaveBeenCalledExactlyOnceWith({
            planVersionIds: ['version-1', 'missing']
        });
        expect(model.findQuotablePlanVersions).not.toHaveBeenCalled();
        expect(model.findPlanVersion).not.toHaveBeenCalled();
    });
    it('assembles the catalog from the quotable versions and add-ons', async () => {
        const model = fakeModel();
        model.findQuotablePlanVersions.mockResolvedValue([row]);
        model.findSellableAddonVersions.mockResolvedValue([
            {
                addonId: 'addon-1',
                addonVersionId: 'addon-version-1',
                slug: 'extra-venues-1',
                name: 'Local extra',
                scope: 'VERTICAL_SUBSCRIPTION',
                compatibleVerticals: ['venue'],
                entitlements: [],
                limits: [{ key: 'max_venues', value: 1 }]
            }
        ]);

        const catalog = await createProposalCatalogReader({ model }).readCatalog();

        expect(catalog.venue.plans.map((plan) => plan.planVersionId)).toEqual(['version-1']);
        expect(catalog.venue.complements.map((entry) => entry.addonVersionId)).toEqual([
            'addon-version-1'
        ]);
        expect(catalog.venue.allowedLimitKeys).toEqual(['max_venues']);
    });

    it('reads one version by id, or null when the model has none', async () => {
        const model = fakeModel();
        const find = model.findPlanVersion.mockResolvedValueOnce(row).mockResolvedValueOnce(null);
        const reader = createProposalCatalogReader({ model });

        const found = await reader.readPlanVersion({ planVersionId: 'version-1' });
        const missing = await reader.readPlanVersion({ planVersionId: 'gone' });

        expect(find.mock.calls).toEqual([
            [{ planVersionId: 'version-1' }],
            [{ planVersionId: 'gone' }]
        ]);
        expect(found).toMatchObject({ vertical: 'venue', current: false });
        expect(missing).toBeNull();
    });
});
