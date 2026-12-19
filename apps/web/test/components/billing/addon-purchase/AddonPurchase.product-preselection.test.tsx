import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AddonPurchase } from '@/components/billing/addon-purchase/AddonPurchase.client';

const mocks = vi.hoisted(() => ({
    offers: vi.fn(),
    listRecurringAddons: vi.fn(),
    listMine: vi.fn()
}));
vi.mock('@/lib/api/endpoints-protected-addons', () => ({
    billingAddonApi: {
        offers: mocks.offers,
        listRecurringAddons: mocks.listRecurringAddons,
        purchase: vi.fn(),
        chooseFree: vi.fn(),
        readPurchase: vi.fn()
    }
}));
vi.mock('@/lib/api/endpoints-protected', () => ({
    billingSubscriptionApi: { listMine: mocks.listMine }
}));

const selectedOffer = {
    productId: '123e4567-e89b-42d3-a456-426614174101',
    addonVersionId: '123e4567-e89b-42d3-a456-426614174102',
    slug: 'venue-menu-translations',
    name: 'Menu Translations',
    description: null,
    chargeKind: 'PERIODICO',
    cycle: 'monthly',
    price: 1200,
    currency: 'ARS',
    compatibleVerticals: ['venue'],
    scopeType: 'USER',
    validity: 'WHILE_SUBSCRIPTION_ALIVE',
    validityDays: null,
    freeUnderGrantVerticals: [],
    grantedKeys: ['venue_menu_translations']
};
const otherOffer = {
    ...selectedOffer,
    productId: '123e4567-e89b-42d3-a456-426614174201',
    addonVersionId: '123e4567-e89b-42d3-a456-426614174202',
    slug: 'other-addon',
    name: 'Other Addon',
    compatibleVerticals: ['accommodation']
};

function setProduct(slug: string): void {
    window.history.replaceState(
        null,
        '',
        `/es/mi-cuenta/complementos/?product=${slug}#addons-venue`
    );
}

function renderPurchase(accountVerticals?: readonly string[]) {
    return render(
        <AddonPurchase
            locale="es"
            returnOrderRequestId={null}
            accountEmail="payer@example.test"
            accountVerticals={accountVerticals}
        />
    );
}

beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('crypto', {
        randomUUID: vi.fn(() => '123e4567-e89b-42d3-a456-426614174999')
    });
    mocks.offers.mockResolvedValue({ ok: true, data: { items: [selectedOffer, otherOffer] } });
    mocks.listRecurringAddons.mockResolvedValue({ ok: true, data: { items: [] } });
});

afterEach(() => {
    window.history.replaceState(null, '', '/');
    vi.unstubAllGlobals();
});

describe('AddonPurchase product preselection', () => {
    it('selects a valid product after the filtered live offers load', async () => {
        // Arrange
        setProduct(selectedOffer.slug);

        // Act
        renderPurchase();

        // Assert
        expect(await screen.findByTestId('addon-purchase-summary')).toHaveTextContent(
            'Menu Translations'
        );
        expect(mocks.offers).toHaveBeenCalledOnce();
    });

    it('leaves the offers list untouched for an unknown product', async () => {
        // Arrange
        setProduct('unknown-addon');

        // Act
        renderPurchase();

        // Assert
        expect(
            await screen.findByTestId(`addon-offer-${selectedOffer.productId}`)
        ).toBeInTheDocument();
        expect(screen.queryByTestId('addon-purchase-summary')).not.toBeInTheDocument();
    });

    it('does not preselect an offer excluded by the account verticals', async () => {
        // Arrange
        setProduct(selectedOffer.slug);

        // Act
        renderPurchase(['accommodation']);

        // Assert
        expect(
            await screen.findByTestId(`addon-offer-${otherOffer.productId}`)
        ).toBeInTheDocument();
        expect(screen.queryByTestId(`addon-offer-${selectedOffer.productId}`)).toBeNull();
        expect(screen.queryByTestId('addon-purchase-summary')).not.toBeInTheDocument();
    });

    it('does not select the product again after Back returns to the offers', async () => {
        // Arrange
        setProduct(selectedOffer.slug);
        renderPurchase();
        await screen.findByTestId('addon-purchase-summary');

        // Act
        fireEvent.click(screen.getByTestId('addon-purchase-back'));

        // Assert
        expect(
            await screen.findByTestId(`addon-offer-${selectedOffer.productId}`)
        ).toBeInTheDocument();
        expect(screen.queryByTestId('addon-purchase-summary')).not.toBeInTheDocument();
    });
});
