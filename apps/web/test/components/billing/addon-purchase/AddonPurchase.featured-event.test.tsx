/**
 * HOS-2288: the "featured event" add-on asks for one event of the venue after the venue is
 * chosen. It lists only choosable events by title and when (never an id), sends `eventId`,
 * refuses to advance when the venue has no event (AC-9), answers an already featured event
 * with its own copy and re-sends the event on the return screen.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AddonPurchase } from '@/components/billing/addon-purchase/AddonPurchase.client';

const { offers, purchase, readPurchase, listingNotices, getProtected } = vi.hoisted(() => ({
    offers: vi.fn(),
    purchase: vi.fn(),
    readPurchase: vi.fn(),
    listingNotices: vi.fn(),
    getProtected: vi.fn()
}));
vi.mock('@/lib/api/endpoints-protected-addons', () => ({
    billingAddonApi: {
        offers,
        purchase,
        chooseFree: vi.fn(),
        readPurchase,
        listRecurringAddons: vi.fn(async () => ({ ok: true, data: { items: [] } }))
    }
}));
vi.mock('@/lib/api/endpoints-protected', () => ({
    publishApi: { listingNotices },
    billingSubscriptionApi: {
        listMine: vi.fn(),
        readRememberedPayerEmail: vi.fn(async () => ({
            ok: true,
            data: { rememberedPayerEmail: null }
        }))
    }
}));
vi.mock('@/lib/api/client', () => ({ apiClient: { getProtected } }));

const VENUE = '123e4567-e89b-42d3-a456-426614174010';
const EVENT_ONCE = '123e4567-e89b-42d3-a456-426614174011';
const EVENT_WEEKLY = '123e4567-e89b-42d3-a456-426614174012';
const PRODUCT = '123e4567-e89b-42d3-a456-426614174001';
const VERSION = '123e4567-e89b-42d3-a456-426614174002';

const base = {
    addonVersionId: VERSION,
    description: null,
    chargeKind: 'UNA_VEZ',
    cycle: null,
    price: 300000,
    currency: 'ARS',
    scopeType: 'LISTING',
    validity: 'FIXED_DAYS',
    validityDays: 7,
    compatibleVerticals: ['venue'],
    freeUnderGrantVerticals: []
} as const;
const featuredEventOffer = {
    ...base,
    productId: PRODUCT,
    slug: 'featured-event-venue-7d',
    name: 'Evento destacado',
    grantedKeys: ['featured_event']
};
const plainOffer = {
    ...base,
    productId: 'p-plain',
    slug: 'plain-boost',
    name: 'Destaque',
    grantedKeys: ['featured_listing']
};
const row = (over: Record<string, unknown>) => ({
    id: EVENT_ONCE,
    title: 'Noche de jazz',
    description: null,
    recurrence: 'once',
    date: '2099-03-14',
    weekday: null,
    startTime: '21:00',
    endTime: null,
    isActive: true,
    isPast: false,
    ...over
});
const weekly = row({
    id: EVENT_WEEKLY,
    title: 'Jueves de vinos',
    recurrence: 'weekly',
    date: null,
    weekday: 4
});

function mount() {
    render(
        <AddonPurchase
            locale="es"
            returnOrderRequestId={null}
            accountEmail="owner@example.test"
        />
    );
}
const agenda = (events: readonly unknown[]) =>
    getProtected.mockResolvedValue({ ok: true, data: { events } });

beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('crypto', { randomUUID: vi.fn(() => 'order-1') });
    offers.mockResolvedValue({ ok: true, data: { items: [featuredEventOffer, plainOffer] } });
    listingNotices.mockResolvedValue({
        ok: true,
        data: {
            items: [
                {
                    listingId: VENUE,
                    name: 'La Bodega',
                    publicationStatus: 'PUBLISHED',
                    recurringListingAddons: 0,
                    recurringListingAddonItems: [],
                    notices: []
                }
            ]
        }
    });
});
afterEach(() => vi.unstubAllGlobals());

describe('HOS-2288 event step', () => {
    it('shows the event selector for a featured_event offer, with titles and when, never ids', async () => {
        // Arrange
        agenda([row({}), weekly]);
        mount();
        // Act
        fireEvent.click(await screen.findByTestId(`addon-offer-${PRODUCT}`));
        // Assert
        await screen.findByTestId('addon-event-step');
        expect(getProtected).toHaveBeenCalledWith({
            path: `/api/v1/protected/venues/${VENUE}/events`
        });
        const once = screen.getByTestId(`addon-event-${EVENT_ONCE}`);
        expect(once.textContent).toContain('Noche de jazz');
        expect(once.textContent).toContain('14 de marzo de 2099');
        expect(screen.getByTestId(`addon-event-${EVENT_WEEKLY}`).textContent).toContain(
            'Todos los jueves'
        );
        expect(screen.getByTestId('addon-event-step').textContent).not.toContain(EVENT_ONCE);
        expect(screen.getAllByRole('listitem')).toHaveLength(4);
        expect(screen.queryByTestId('addon-purchase-summary')).toBeNull();
    });

    it('does not show the selector for an offer without featured_event', async () => {
        // Arrange
        mount();
        // Act
        fireEvent.click(await screen.findByTestId('addon-offer-p-plain'));
        // Assert
        await screen.findByTestId('addon-purchase-summary');
        expect(screen.queryByTestId('addon-event-step')).toBeNull();
        expect(getProtected).not.toHaveBeenCalled();
        expect(screen.getAllByRole('listitem')).toHaveLength(3);
    });

    it('leaves out inactive and already past events', async () => {
        // Arrange
        agenda([
            row({}),
            row({ id: 'past-1', title: 'Ya pasó', isPast: true }),
            row({ id: 'off-1', title: 'Apagado', isActive: false })
        ]);
        mount();
        // Act
        fireEvent.click(await screen.findByTestId(`addon-offer-${PRODUCT}`));
        // Assert
        await screen.findByTestId('addon-event-step');
        expect(screen.getByTestId(`addon-event-${EVENT_ONCE}`)).toBeTruthy();
        expect(screen.queryByTestId('addon-event-past-1')).toBeNull();
        expect(screen.queryByTestId('addon-event-off-1')).toBeNull();
    });

    it('summarises the chosen event with the 7 days or event date copy and sends eventId', async () => {
        // Arrange
        agenda([row({})]);
        purchase.mockResolvedValue({
            ok: true,
            data: {
                outcome: 'CREATED',
                instanceId: PRODUCT,
                chargeKind: 'UNA_VEZ',
                processing: false,
                checkoutUrl: 'https://www.mercadopago.com.ar/checkout/1'
            }
        });
        const navigate = vi.fn();
        render(
            <AddonPurchase
                locale="es"
                returnOrderRequestId={null}
                accountEmail="owner@example.test"
                navigateToCheckout={navigate}
            />
        );
        // Act
        fireEvent.click(await screen.findByTestId(`addon-offer-${PRODUCT}`));
        fireEvent.click(await screen.findByTestId(`addon-event-${EVENT_ONCE}`));
        // Assert
        expect((await screen.findByTestId('addon-summary-event')).textContent).toContain(
            'Noche de jazz'
        );
        expect(screen.getByTestId('addon-summary-event-duration').textContent).toContain(
            'período contratado o hasta la fecha del evento'
        );
        fireEvent.click(screen.getByTestId('addon-purchase-confirm'));
        await waitFor(() => expect(navigate).toHaveBeenCalled());
        expect(purchase.mock.calls[0]?.[0].body).toEqual({
            productId: PRODUCT,
            addonVersionId: VERSION,
            targetId: VENUE,
            eventId: EVENT_ONCE,
            orderRequestId: 'order-1'
        });
    });

    it('goes back from the summary to the event step and from there to the offers', async () => {
        // Arrange
        agenda([row({})]);
        mount();
        fireEvent.click(await screen.findByTestId(`addon-offer-${PRODUCT}`));
        fireEvent.click(await screen.findByTestId(`addon-event-${EVENT_ONCE}`));
        await screen.findByTestId('addon-purchase-summary');
        // Act
        fireEvent.click(screen.getByTestId('addon-purchase-back'));
        // Assert
        await screen.findByTestId('addon-event-step');
        fireEvent.click(screen.getByTestId('addon-purchase-back'));
        await screen.findByTestId(`addon-offer-${PRODUCT}`);
    });
});

describe('HOS-2288 AC-9: a venue with no choosable event', () => {
    it('shows the offer but cannot advance, and links to the agenda editor', async () => {
        // Arrange
        agenda([row({ isPast: true })]);
        mount();
        // Act
        fireEvent.click(await screen.findByTestId(`addon-offer-${PRODUCT}`));
        // Assert
        const empty = await screen.findByTestId('addon-event-empty');
        expect(empty.textContent).toContain('Cargá un evento para poder destacarlo');
        expect(screen.getByTestId('addon-event-editor-link').getAttribute('href')).toBe(
            `/es/mi-cuenta/comercio/venue/${VENUE}/editar/eventos/`
        );
        expect(screen.queryByTestId('addon-purchase-summary')).toBeNull();
        expect(screen.queryByTestId('addon-purchase-confirm')).toBeNull();
    });
});

describe('HOS-2288 already featured event', () => {
    it('answers ADDON_EVENT_ALREADY_FEATURED with its own copy and returns to the event step', async () => {
        // Arrange
        agenda([row({}), weekly]);
        purchase.mockResolvedValue({
            ok: false,
            error: { code: 'ADDON_EVENT_ALREADY_FEATURED', status: 409, message: 'raw api text' }
        });
        mount();
        fireEvent.click(await screen.findByTestId(`addon-offer-${PRODUCT}`));
        fireEvent.click(await screen.findByTestId(`addon-event-${EVENT_ONCE}`));
        // Act
        fireEvent.click(await screen.findByTestId('addon-purchase-confirm'));
        // Assert
        expect((await screen.findByRole('alert')).textContent).toBe(
            'Ese evento ya está destacado. Elegí otro.'
        );
        await screen.findByTestId('addon-event-step');
        expect(screen.queryByTestId(`addon-event-${EVENT_ONCE}`)).toBeNull();
        expect(screen.getByTestId(`addon-event-${EVENT_WEEKLY}`)).toBeTruthy();
    });
});

describe('HOS-2288 return screen', () => {
    it('re-sends the eventId read from the purchase', async () => {
        // Arrange
        const navigate = vi.fn();
        readPurchase.mockResolvedValue({
            ok: true,
            data: {
                instanceId: PRODUCT,
                status: 'PENDING_AUTHORIZATION',
                chargeKind: 'PERIODICO',
                processing: true,
                productId: PRODUCT,
                targetId: VENUE,
                addonVersionId: VERSION,
                eventId: EVENT_ONCE
            }
        });
        purchase.mockResolvedValue({
            ok: true,
            data: {
                outcome: 'EXISTING',
                instanceId: PRODUCT,
                chargeKind: 'PERIODICO',
                processing: false,
                checkoutUrl: 'https://www.mercadopago.com.ar/subscriptions/checkout?x=1'
            }
        });
        render(
            <AddonPurchase
                locale="es"
                returnOrderRequestId="123e4567-e89b-42d3-a456-426614174099"
                accountEmail="owner@example.test"
                navigateToCheckout={navigate}
            />
        );
        // Act
        fireEvent.click(await screen.findByTestId('addon-return-retry'));
        // Assert
        await waitFor(() => expect(navigate).toHaveBeenCalled());
        expect(purchase.mock.calls[0]?.[0].body).toMatchObject({
            productId: PRODUCT,
            targetId: VENUE,
            eventId: EVENT_ONCE
        });
    });
});
