import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readAddonOffers } from '../../src/services/addon-offers/addon-offers.service';

const { tx, policy, hasEntitlement } = vi.hoisted(() => ({
    tx: { select: vi.fn() },
    policy: vi.fn(),
    hasEntitlement: vi.fn()
}));
vi.mock('../../src/utils/listing-access/owner-has-entitlement', () => ({
    ownerHasEntitlement: hasEntitlement
}));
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
const row = (versionId: string, productId: string) => ({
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
    compatibleVerticals: ['accommodation']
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
    // Queued once-values of a test that never consumed them must not leak into the next one.
    tx.select.mockReset();
    hasEntitlement.mockResolvedValue({ has: false });
    policy.mockResolvedValue({
        addonId: 'addon',
        scopeType: 'VERTICAL_SUBSCRIPTION',
        validity: 'WHILE_SUBSCRIPTION_ALIVE',
        validityDays: null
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

describe('readAddonOffers own-video add-on (HOS-2957)', () => {
    const videoRow = () => ({ ...row(firstVersion, '123e4567-e89b-42d3-a456-426614174010') });
    const arrange = ({ limits }: { limits: boolean }) => {
        policy.mockResolvedValue({
            addonId: 'addon',
            scopeType: 'LISTING',
            validity: 'WHILE_SUBSCRIPTION_ALIVE',
            validityDays: null
        });
        tx.select
            .mockReturnValueOnce(query([videoRow()]))
            .mockReturnValueOnce(
                query([{ addonVersionId: firstVersion, key: 'can_upload_accommodation_video' }])
            )
            .mockReturnValueOnce(
                query(limits ? [{ addonVersionId: firstVersion, key: 'max_x' }] : [])
            );
    };

    it('offers it when the plan does not carry the key (Basico)', async () => {
        arrange({ limits: false });
        hasEntitlement.mockResolvedValue({ has: false });
        const result = await readAddonOffers({ ownerId });
        expect(result.items).toHaveLength(1);
        expect(hasEntitlement).toHaveBeenCalledWith({
            ownerId,
            vertical: 'accommodation',
            key: 'can_upload_accommodation_video'
        });
    });

    it('hides it when the plan already carries the key (Pro, Premium)', async () => {
        arrange({ limits: false });
        tx.select.mockReturnValueOnce(query([]));
        hasEntitlement.mockResolvedValue({ has: true });
        expect((await readAddonOffers({ ownerId })).items).toEqual([]);
    });

    it('HOS-3000 keeps the own-video add-on in the store while the owner holds it active', async () => {
        arrange({ limits: false });
        tx.select.mockReturnValueOnce(query([{ id: 'instance' }]));
        hasEntitlement.mockResolvedValue({ has: true });
        expect((await readAddonOffers({ ownerId })).items).toHaveLength(1);
    });

    it('never hides an add-on that also grants a limit', async () => {
        arrange({ limits: true });
        hasEntitlement.mockResolvedValue({ has: true });
        expect((await readAddonOffers({ ownerId })).items).toHaveLength(1);
    });
});

describe('readAddonOffers advanced-statistics add-on (HOS-2938)', () => {
    const statsRow = () => ({
        ...row(firstVersion, '123e4567-e89b-42d3-a456-426614174011'),
        compatibleVerticals: ['venue']
    });
    const arrange = ({ scopeType, chargeKind }: { scopeType: string; chargeKind?: string }) => {
        policy.mockResolvedValue({
            addonId: 'addon',
            scopeType,
            validity: 'WHILE_SUBSCRIPTION_ALIVE',
            validityDays: null
        });
        tx.select
            .mockReturnValueOnce(query([{ ...statsRow(), chargeKind: chargeKind ?? 'PERIODICO' }]))
            .mockReturnValueOnce(
                query([{ addonVersionId: firstVersion, key: 'view_advanced_stats' }])
            )
            .mockReturnValueOnce(query([]));
    };

    it('offers the vertical-scoped add-on to a plan without the key (Basico, Pro)', async () => {
        // Arrange
        arrange({ scopeType: 'VERTICAL_SUBSCRIPTION' });
        hasEntitlement.mockResolvedValue({ has: false });

        // Act
        const result = await readAddonOffers({ ownerId });

        // Assert
        expect(result.items).toHaveLength(1);
        expect(hasEntitlement).toHaveBeenCalledWith({
            ownerId,
            vertical: 'venue',
            key: 'view_advanced_stats'
        });
    });

    it('hides the vertical-scoped add-on from a plan that carries the key (Premium)', async () => {
        // Arrange
        arrange({ scopeType: 'VERTICAL_SUBSCRIPTION' });
        tx.select.mockReturnValueOnce(query([]));
        hasEntitlement.mockResolvedValue({ has: true });

        // Act / Assert
        expect((await readAddonOffers({ ownerId })).items).toEqual([]);
    });

    it('HOS-3000 keeps the vertical-scoped add-on in the store while the owner holds it active', async () => {
        // Arrange: the effective set has the key BECAUSE the owner bought the add-on
        arrange({ scopeType: 'VERTICAL_SUBSCRIPTION' });
        tx.select.mockReturnValueOnce(query([{ id: 'instance' }]));
        hasEntitlement.mockResolvedValue({ has: true });

        // Act
        const result = await readAddonOffers({ ownerId });

        // Assert
        expect(result.items).toHaveLength(1);
        expect(result.items[0]?.scopeType).toBe('VERTICAL_SUBSCRIPTION');
    });

    it('never hides a one-time add-on, even when the plan carries its key (visibility boosts)', async () => {
        // Arrange
        arrange({ scopeType: 'LISTING', chargeKind: 'UNA_VEZ' });
        hasEntitlement.mockResolvedValue({ has: true });

        // Act / Assert
        expect((await readAddonOffers({ ownerId })).items).toHaveLength(1);
        expect(hasEntitlement).not.toHaveBeenCalled();
    });

    it('never hides a user-wide add-on', async () => {
        // Arrange
        arrange({ scopeType: 'USER' });
        hasEntitlement.mockResolvedValue({ has: true });

        // Act / Assert
        expect((await readAddonOffers({ ownerId })).items).toHaveLength(1);
        expect(hasEntitlement).not.toHaveBeenCalled();
    });
});
