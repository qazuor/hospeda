/**
 * HOS-2988 R-3: with a single eligible destination the stepper keeps its three steps, marks
 * the destination step done and says what it resolved to; with several, the picker stays.
 * AC-3.4 (an already-active destination is not auto-selected) is covered at the helper level in
 * `addon-auto-target.test.ts`: at screen level such an offer is already shown as active.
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
    grantedKeys: ['featured_listing']
} as const;
const listingOffer = {
    ...base,
    productId: 'p-listing',
    slug: 'boost',
    name: 'Boost',
    scopeType: 'LISTING',
    compatibleVerticals: ['venue']
};
const subscriptionOffer = {
    ...base,
    productId: 'p-sub',
    slug: 'pack',
    name: 'Pack',
    scopeType: 'VERTICAL_SUBSCRIPTION',
    compatibleVerticals: ['accommodation']
};
const accountOffer = {
    ...base,
    productId: 'p-user',
    slug: 'support',
    name: 'Support',
    scopeType: 'USER',
    compatibleVerticals: ['accommodation']
};
const notice = (listingId: string, name: string) => ({
    listingId,
    name,
    publicationStatus: 'PUBLISHED',
    recurringListingAddons: 0,
    recurringListingAddonItems: [],
    notices: []
});
const subscription = (id: string, vertical: string, planName: string) => ({
    id,
    vertical,
    status: 'ACTIVE',
    plan: { name: planName }
});

function mountStore() {
    render(
        <AddonPurchase
            locale="es"
            returnOrderRequestId={null}
            accountEmail="payer@example.test"
        />
    );
}
const stepState = (name: RegExp) =>
    screen
        .getAllByRole('listitem')
        .find((li) => name.test(li.textContent ?? ''))
        ?.getAttribute('data-state');

beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('crypto', { randomUUID: vi.fn(() => 'order-1') });
    listRecurringAddons.mockResolvedValue({ ok: true, data: { items: [] } });
    offers.mockResolvedValue({
        ok: true,
        data: { items: [listingOffer, subscriptionOffer, accountOffer] }
    });
});
afterEach(() => vi.unstubAllGlobals());

describe('HOS-2988 auto-selected destination step', () => {
    it('picks the only subscription, marks steps 1 and 2 done and names the plan from the read', async () => {
        // Arrange
        listMine.mockResolvedValue({
            ok: true,
            data: { subscriptions: [subscription('s1', 'accommodation', 'Plan Estrella')] }
        });
        mountStore();
        // Act
        fireEvent.click(await screen.findByTestId('addon-offer-p-sub'));
        await screen.findByTestId('addon-purchase-summary');
        // Assert
        expect(screen.getAllByRole('listitem')).toHaveLength(3);
        expect(stepState(/Complemento/)).toBe('done');
        expect(stepState(/Destino/)).toBe('done');
        expect(stepState(/Confirmar/)).toBe('current');
        expect(document.querySelector('[aria-current="step"]')?.textContent).toContain('Confirmar');
        expect(screen.getByTestId('addon-step-target-auto')).toHaveTextContent(
            'Alojamiento · tu suscripción Plan Estrella'
        );
    });

    it('HOS-3000 does not repeat the vertical when the plan name already starts with it', async () => {
        // Arrange
        listMine.mockResolvedValue({
            ok: true,
            data: { subscriptions: [subscription('s1', 'accommodation', 'Alojamiento Básico')] }
        });
        mountStore();
        // Act
        fireEvent.click(await screen.findByTestId('addon-offer-p-sub'));
        await screen.findByTestId('addon-purchase-summary');
        // Assert
        expect(screen.getByTestId('addon-step-target-auto').textContent).toContain(
            'Alojamiento · tu suscripción Básico'
        );
        expect(screen.getByTestId('addon-step-target-auto').textContent).not.toContain(
            'Alojamiento Básico'
        );
    });

    it('picks the only listing (D-2) and names it with its vertical', async () => {
        // Arrange
        listingNotices.mockResolvedValue({
            ok: true,
            data: { trialRunning: false, items: [notice('l1', 'Casa Quinta')] }
        });
        mountStore();
        // Act
        fireEvent.click(await screen.findByTestId('addon-offer-p-listing'));
        await screen.findByTestId('addon-purchase-summary');
        // Assert
        expect(stepState(/Destino/)).toBe('done');
        expect(screen.getByTestId('addon-step-target-auto')).toHaveTextContent(
            'Casa Quinta · Comer y salir'
        );
        expect(screen.queryByTestId('addon-target-l1')).toBeNull();
    });

    it('says «Tu cuenta» for an account-scoped add-on', async () => {
        mountStore();
        fireEvent.click(await screen.findByTestId('addon-offer-p-user'));
        await screen.findByTestId('addon-purchase-summary');
        expect(screen.getByTestId('addon-step-target-auto')).toHaveTextContent('Tu cuenta');
    });

    it('goes back to the offers from an auto-resolved summary and drops the step text (AC-3.5)', async () => {
        // Arrange
        listMine.mockResolvedValue({
            ok: true,
            data: { subscriptions: [subscription('s1', 'accommodation', 'Plan Estrella')] }
        });
        mountStore();
        fireEvent.click(await screen.findByTestId('addon-offer-p-sub'));
        await screen.findByTestId('addon-purchase-summary');
        // Act
        fireEvent.click(screen.getByTestId('addon-purchase-back'));
        // Assert
        await screen.findByTestId('addon-offer-p-sub');
        expect(screen.queryByTestId('addon-step-target-auto')).toBeNull();
        expect(stepState(/Complemento/)).toBe('current');
        expect(stepState(/Destino/)).toBe('upcoming');
    });

    it('keeps the picker with several destinations and marks step 2 as the current one (AC-3.3)', async () => {
        // Arrange
        listingNotices.mockResolvedValue({
            ok: true,
            data: {
                trialRunning: false,
                items: [notice('l1', 'Casa Quinta'), notice('l2', 'Otra casa')]
            }
        });
        mountStore();
        // Act
        fireEvent.click(await screen.findByTestId('addon-offer-p-listing'));
        // Assert
        await screen.findByTestId('addon-target-l1');
        expect(stepState(/Destino/)).toBe('current');
        expect(screen.queryByTestId('addon-step-target-auto')).toBeNull();
        expect(screen.queryByTestId('addon-purchase-summary')).toBeNull();
    });
});
