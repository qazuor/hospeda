import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readAddonOffers } from '../../src/services/addon-offers/addon-offers.service';

const { tx, policy, addonEligibility, warn, covered } = vi.hoisted(() => ({
    covered: vi.fn(),
    tx: { select: vi.fn() },
    policy: vi.fn(),
    addonEligibility: vi.fn(),
    warn: vi.fn()
}));
vi.mock('../../src/utils/addon-eligibility', () => ({
    buildAddonEligibility: () => addonEligibility,
    readOwnerCoveredVerticals: covered
}));
vi.mock('../../src/utils/logger', () => ({ apiLogger: { warn } }));
vi.mock('@repo/db', () => ({
    addonInstances: { id: 'instance-id', ownerId: 'owner', status: 'status', productId: 'product' },
    addonProducts: {
        id: 'product-id',
        versionId: 'version-id',
        addonId: 'addon-id',
        retiredAt: 'retired',
        chargeKind: 'kind',
        cycle: 'cycle',
        price: 'price',
        currency: 'currency',
        compatibleVerticals: 'verticals'
    },
    addons: { id: 'addon-id', slug: 'slug', name: 'name', description: 'description' },
    addonVersionEntitlements: { addonVersionId: 'entitlement-version', key: 'entitlement-key' },
    addonVersionLimits: { addonVersionId: 'limit-version', key: 'limit-key' },
    planCatalogModel: {},
    getDb: () => ({
        transaction: async (read: (transaction: typeof tx) => Promise<unknown>) => read(tx)
    })
}));
vi.mock('@repo/service-core', () => ({ findIncludesAddonsAnchor: async () => null }));
vi.mock('@repo/verticals', () => ({ createPlanCatalogInverse: () => ({ addonPolicy: policy }) }));
vi.mock('drizzle-orm', () => ({
    and: vi.fn(),
    asc: vi.fn(),
    eq: vi.fn(),
    inArray: vi.fn(),
    isNull: vi.fn()
}));

const ownerId = '123e4567-e89b-42d3-a456-426614174000';
const firstVersion = '123e4567-e89b-42d3-a456-426614174001';
const secondVersion = '123e4567-e89b-42d3-a456-426614174002';
const row = (
    versionId: string,
    productId: string,
    compatibleVerticals: string[] = ['accommodation']
) => ({
    productId,
    addonVersionId: versionId,
    addonId: 'addon',
    slug: 'test-addon',
    name: 'Test addon',
    description: null,
    chargeKind: 'PERIODICO',
    cycle: 'monthly',
    price: 1,
    currency: 'ARS',
    compatibleVerticals
});
const query = (rows: unknown[]) => {
    const chain = {
        from: vi.fn(),
        innerJoin: vi.fn(),
        where: vi.fn(),
        orderBy: vi.fn(),
        limit: vi.fn()
    };
    chain.from.mockReturnValue(chain);
    chain.innerJoin.mockReturnValue(chain);
    chain.where.mockReturnValue(Object.assign(Promise.resolve(rows), chain));
    chain.orderBy.mockResolvedValue(rows);
    chain.limit.mockResolvedValue(rows);
    return chain;
};

beforeEach(() => {
    vi.clearAllMocks();
    tx.select.mockReset();
    addonEligibility.mockResolvedValue({ eligible: true });
    covered.mockReset().mockResolvedValue([]);
    policy.mockResolvedValue({
        addonId: 'addon',
        scopeType: 'VERTICAL_SUBSCRIPTION',
        validity: 'WHILE_SUBSCRIPTION_ALIVE',
        validityDays: null,
        entitlementKeys: [],
        limitKeys: []
    });
});

describe('readAddonOffers grants', () => {
    it('batches each grant table once and groups grants by immutable version, including shared versions', async () => {
        tx.select
            .mockReturnValueOnce(
                query([
                    row(firstVersion, '123e4567-e89b-42d3-a456-426614174010'),
                    row(secondVersion, '123e4567-e89b-42d3-a456-426614174011'),
                    row(firstVersion, '123e4567-e89b-42d3-a456-426614174012')
                ])
            )
            .mockReturnValueOnce(query([{ addonVersionId: firstVersion, key: 'featured_listing' }]))
            .mockReturnValueOnce(
                query([
                    { addonVersionId: firstVersion, key: 'max_accommodations' },
                    { addonVersionId: secondVersion, key: 'max_photos_per_accommodation' }
                ])
            );
        const result = await readAddonOffers({ ownerId });
        expect(tx.select).toHaveBeenCalledTimes(3);
        expect(result.items.map((item) => item.grantedKeys)).toEqual([
            ['featured_listing', 'max_accommodations'],
            ['max_photos_per_accommodation'],
            ['featured_listing', 'max_accommodations']
        ]);
    });

    it('returns empty grants for a version with no grants and skips grant reads for an empty catalog', async () => {
        tx.select
            .mockReturnValueOnce(query([row(firstVersion, '123e4567-e89b-42d3-a456-426614174010')]))
            .mockReturnValueOnce(query([]))
            .mockReturnValueOnce(query([]));
        expect((await readAddonOffers({ ownerId })).items[0]?.grantedKeys).toEqual([]);
        tx.select.mockClear().mockReturnValueOnce(query([]));
        expect(await readAddonOffers({ ownerId })).toEqual({ items: [] });
        expect(tx.select).toHaveBeenCalledTimes(1);
    });
});

describe('readAddonOffers generic eligibility (HOS-2292)', () => {
    const productId = '123e4567-e89b-42d3-a456-426614174010';
    const arrange = ({
        compatibleVerticals,
        titled = []
    }: {
        compatibleVerticals?: string[];
        titled?: string[];
    } = {}) => {
        covered.mockResolvedValue(titled);
        tx.select
            .mockReturnValueOnce(query([row(firstVersion, productId, compatibleVerticals)]))
            .mockReturnValueOnce(
                query([{ addonVersionId: firstVersion, key: 'view_advanced_stats' }])
            )
            .mockReturnValueOnce(query([]));
    };

    it('shows an offer the owner is eligible for in a compatible vertical', async () => {
        arrange();
        addonEligibility.mockResolvedValue({ eligible: true });

        const result = await readAddonOffers({ ownerId });

        expect(result.items).toHaveLength(1);
        expect(addonEligibility).toHaveBeenCalledWith({
            userId: ownerId,
            addonVersionId: firstVersion,
            vertical: 'accommodation'
        });
    });

    it('hides an offer the owner is not eligible for and does not hold', async () => {
        arrange();
        tx.select.mockReturnValueOnce(query([]));
        addonEligibility.mockResolvedValue({ eligible: false, reason: 'ALREADY_GRANTED' });

        const result = await readAddonOffers({ ownerId });

        expect(result.items).toEqual([]);
    });

    it('HOS-3000 keeps an ineligible add-on the owner holds active', async () => {
        arrange();
        tx.select.mockReturnValueOnce(query([{ id: 'instance' }]));
        addonEligibility.mockResolvedValue({ eligible: false, reason: 'ALREADY_GRANTED' });

        const result = await readAddonOffers({ ownerId });

        expect(result.items).toHaveLength(1);
    });

    it('fails open when the eligibility read throws', async () => {
        arrange();
        addonEligibility.mockRejectedValue(new Error('boom'));

        const result = await readAddonOffers({ ownerId });

        expect(result.items).toHaveLength(1);
        expect(warn).toHaveBeenCalled();
    });

    it('shows an offer eligible in a second compatible vertical', async () => {
        arrange({
            compatibleVerticals: ['accommodation', 'venue'],
            titled: ['accommodation', 'venue']
        });
        addonEligibility
            .mockResolvedValueOnce({ eligible: false, reason: 'NO_BASE_CAPACITY' })
            .mockResolvedValueOnce({ eligible: true });

        const result = await readAddonOffers({ ownerId });

        expect(result.items).toHaveLength(1);
        expect(addonEligibility).toHaveBeenCalledTimes(2);
        expect(addonEligibility).toHaveBeenLastCalledWith({
            userId: ownerId,
            addonVersionId: firstVersion,
            vertical: 'venue'
        });
    });

    it('HOS-3208 judges only the verticals the owner is covered in', async () => {
        arrange({
            compatibleVerticals: ['accommodation', 'venue', 'experience'],
            titled: ['experience']
        });
        addonEligibility.mockImplementation(async ({ vertical }: { vertical: string }) =>
            vertical === 'experience'
                ? { eligible: false, reason: 'ALREADY_GRANTED' }
                : { eligible: true }
        );
        tx.select.mockReturnValueOnce(query([]));

        const result = await readAddonOffers({ ownerId });

        expect(result.items).toEqual([]);
        expect(addonEligibility).toHaveBeenCalledTimes(1);
        expect(addonEligibility).toHaveBeenCalledWith({
            userId: ownerId,
            addonVersionId: firstVersion,
            vertical: 'experience'
        });
    });

    it('HOS-3208 keeps the offer for an owner whose titled vertical still lacks the capability', async () => {
        arrange({
            compatibleVerticals: ['accommodation', 'experience'],
            titled: ['experience']
        });
        addonEligibility.mockResolvedValue({ eligible: true });

        const result = await readAddonOffers({ ownerId });

        expect(result.items).toHaveLength(1);
        expect(addonEligibility).toHaveBeenCalledTimes(1);
    });

    it('HOS-3208 judges every compatible vertical when the owner is covered nowhere', async () => {
        arrange({ compatibleVerticals: ['accommodation', 'experience'] });
        addonEligibility.mockResolvedValue({ eligible: false, reason: 'NO_BASE_CAPACITY' });
        tx.select.mockReturnValueOnce(query([]));

        await readAddonOffers({ ownerId });

        expect(addonEligibility).toHaveBeenCalledTimes(2);
    });

    it('HOS-3208 fails open to every compatible vertical when the coverage read throws', async () => {
        arrange({ compatibleVerticals: ['accommodation', 'experience'] });
        covered.mockRejectedValue(new Error('coverage down'));
        addonEligibility.mockResolvedValue({ eligible: false, reason: 'NO_BASE_CAPACITY' });
        tx.select.mockReturnValueOnce(query([]));

        await readAddonOffers({ ownerId });

        expect(addonEligibility).toHaveBeenCalledTimes(2);
        expect(warn).toHaveBeenCalled();
    });

    it('HOS-3221 reports the covered verticals that already include the add-on', async () => {
        arrange({
            compatibleVerticals: ['accommodation', 'experience'],
            titled: ['accommodation', 'experience']
        });
        addonEligibility.mockImplementation(async ({ vertical }: { vertical: string }) =>
            vertical === 'experience'
                ? { eligible: false, reason: 'ALREADY_GRANTED' }
                : { eligible: true }
        );

        const result = await readAddonOffers({ ownerId });

        expect(result.items[0]?.alreadyGrantedVerticals).toEqual(['experience']);
    });

    it('HOS-3221 does not report other refusals as already included', async () => {
        arrange({
            compatibleVerticals: ['accommodation', 'experience'],
            titled: ['accommodation', 'experience']
        });
        addonEligibility
            .mockResolvedValueOnce({ eligible: false, reason: 'NO_BASE_CAPACITY' })
            .mockResolvedValueOnce({ eligible: true });

        const result = await readAddonOffers({ ownerId });

        expect(result.items[0]?.alreadyGrantedVerticals).toEqual([]);
    });
});
