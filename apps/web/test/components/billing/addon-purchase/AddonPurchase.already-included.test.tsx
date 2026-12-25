/**
 * HOS-3221: destinations whose plan already includes the add-on. Covers the exception for an
 * add-on the owner holds active, listing destinations, and the `?product=` preselection of an
 * offer that stays hidden until the active instances load.
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AddonPurchase } from '@/components/billing/addon-purchase/AddonPurchase.client';

const { offers, listMine, listingNotices, listRecurringAddons } = vi.hoisted(() => ({
    offers: vi.fn(),
    listMine: vi.fn(),
    listingNotices: vi.fn(),
    listRecurringAddons: vi.fn()
}));
vi.mock('@/lib/api/endpoints-protected-addons', () => ({
    billingAddonApi: {
        offers,
        purchase: vi.fn(),
        chooseFree: vi.fn(),
        readPurchase: vi.fn(),
        listRecurringAddons
    }
}));
vi.mock('@/lib/api/endpoints-protected', () => ({
    publishApi: { listingNotices },
    billingSubscriptionApi: { listMine }
}));

const reason = 'Tu plan ya incluye este complemento.';
const base = {
    addonVersionId: '123e4567-e89b-42d3-a456-426614174002',
    description: null,
    chargeKind: 'PERIODICO',
    cycle: 'monthly',
    price: 1200,
    currency: 'ARS',
    validity: 'WHILE_SUBSCRIPTION_ALIVE',
    validityDays: null,
    freeUnderGrantVerticals: [],
    grantedKeys: ['vip_only_promotions']
} as const;
const subscriptionOffer = {
    ...base,
    productId: 'p-sub',
    slug: 'pack',
    name: 'Pack',
    scopeType: 'VERTICAL_SUBSCRIPTION',
    compatibleVerticals: ['experience'],
    alreadyGrantedVerticals: ['experience']
};
const listingOffer = {
    ...base,
    productId: 'p-listing',
    slug: 'boost',
    name: 'Boost',
    scopeType: 'LISTING',
    compatibleVerticals: ['accommodation', 'venue'],
    alreadyGrantedVerticals: ['venue']
};
const accountOffer = {
    ...base,
    productId: 'p-user',
    slug: 'support',
    name: 'Support',
    scopeType: 'USER',
    compatibleVerticals: ['accommodation'],
    alreadyGrantedVerticals: []
};
const notice = (listingId: string) => ({
    listingId,
    name: listingId,
    publicationStatus: 'PUBLISHED',
    recurringListingAddons: 0,
    recurringListingAddonItems: [],
    notices: []
});
const activeOnSubscription = {
    ok: true,
    data: { items: [{ slug: 'pack', status: 'ACTIVE', targetId: 'sub-exp' }] }
};

function mockOffers(...items: readonly unknown[]) {
    offers.mockResolvedValue({ ok: true, data: { items } });
}
function mockListings(byVertical: Readonly<Record<string, readonly string[]>>) {
    listingNotices.mockImplementation(async ({ vertical }: { vertical: string }) => ({
        ok: true,
        data: { items: (byVertical[vertical] ?? []).map(notice) }
    }));
}
function mountStore() {
    render(
        <AddonPurchase
            locale="es"
            returnOrderRequestId={null}
            accountEmail="payer@example.test"
        />
    );
}

beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('crypto', { randomUUID: vi.fn(() => '123e4567-e89b-42d3-a456-426614174999') });
    listRecurringAddons.mockResolvedValue({ ok: true, data: { items: [] } });
    listMine.mockResolvedValue({
        ok: true,
        data: {
            subscriptions: [
                {
                    id: 'sub-exp',
                    vertical: 'experience',
                    status: 'ACTIVE',
                    plan: { name: 'Premium' }
                }
            ]
        }
    });
});
afterEach(() => {
    window.history.replaceState(null, '', '/');
    vi.unstubAllGlobals();
});

describe('HOS-3221 an add-on held active is never hidden', () => {
    it('keeps the offer when every destination includes it and one holds it', async () => {
        mockOffers(subscriptionOffer, accountOffer);
        listRecurringAddons.mockResolvedValue(activeOnSubscription);
        mountStore();

        expect(await screen.findByTestId('addon-offer-p-sub')).toBeInTheDocument();
    });
});

describe('HOS-3221 listing destinations', () => {
    it('shows an included listing disabled with its reason', async () => {
        mockOffers(listingOffer);
        mockListings({ accommodation: ['stay'], venue: ['bar'] });
        mountStore();
        fireEvent.click(await screen.findByTestId('addon-offer-p-listing'));

        const included = await screen.findByTestId('addon-target-bar');
        expect(included).toBeDisabled();
        expect(included).toHaveTextContent(reason);
        const open = screen.getByTestId('addon-target-stay');
        expect(open).toBeEnabled();
        expect(open).not.toHaveTextContent(reason);
    });

    it('does not offer the add-on when every listing already includes it', async () => {
        mockOffers(listingOffer, accountOffer);
        mockListings({ venue: ['bar'] });
        mountStore();

        expect(await screen.findByTestId('addon-offer-p-user')).toBeInTheDocument();
        expect(screen.queryByTestId('addon-offer-p-listing')).toBeNull();
    });
});

describe('HOS-3221 product preselection of a temporarily hidden offer', () => {
    function deferActiveInstances() {
        let resolve: (value: unknown) => void = () => {};
        listRecurringAddons.mockReturnValue(
            new Promise((done) => {
                resolve = done;
            })
        );
        return () => resolve(activeOnSubscription);
    }

    it('selects the product once the active instances show the offer', async () => {
        window.history.replaceState(null, '', '/es/mi-cuenta/complementos/?product=pack');
        mockOffers(subscriptionOffer, accountOffer);
        const loadActive = deferActiveInstances();
        mountStore();
        await screen.findByTestId('addon-offer-p-user');
        expect(screen.queryByTestId('addon-offer-p-sub')).toBeNull();

        loadActive();

        expect(await screen.findByTestId('addon-subscription-sub-exp')).toBeInTheDocument();
    });

    it('does not take over once the owner has picked another add-on', async () => {
        window.history.replaceState(null, '', '/es/mi-cuenta/complementos/?product=pack');
        mockOffers(subscriptionOffer, accountOffer);
        const loadActive = deferActiveInstances();
        mountStore();
        fireEvent.click(await screen.findByTestId('addon-offer-p-user'));
        await screen.findByTestId('addon-purchase-summary');

        loadActive();
        await vi.waitFor(() => expect(listMine).toHaveBeenCalledTimes(2));

        expect(screen.getByTestId('addon-purchase-summary')).toHaveTextContent('Support');
        expect(screen.queryByTestId('addon-subscription-sub-exp')).toBeNull();
    });
});
