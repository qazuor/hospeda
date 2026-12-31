/**
 * @file PlanChangeOfferUnits.test.tsx
 * @description HOS-4118 (AC-14.2): the «Cambiar de plan» offer of an owner of complexes or hotels.
 */
import type { ListingNoticesItem } from '@repo/schemas';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PlanChangeOffer } from '@/components/account/PlanChangeOffer.client';
import { commonListing, unitListing } from '../../helpers/unit-usage-fixtures';

const uuid = (n: number) => `123e4567-e89b-42d3-a456-4266141740${String(n).padStart(2, '0')}`;

function plan(n: number, family: string | undefined, name: string, limits: Record<string, number>) {
    return {
        planId: uuid(n),
        planVersionId: uuid(n + 20),
        slug: `plan-${n}`,
        name,
        description: null,
        pricingOrder: n,
        rank: n,
        trialDays: 0,
        inheritsTouristVip: false,
        entitlements: [],
        limits,
        billingOptions: [
            { id: uuid(n + 40), cycle: 'monthly', amount: 100_000 * n, currency: 'ARS' }
        ],
        ...(family ? { family } : {})
    };
}

const SINGLE = [
    plan(1, undefined, 'Básico', { max_accommodations: 1 }),
    plan(2, undefined, 'Pro', { max_accommodations: 5 })
];
const ALL = [
    ...SINGLE,
    plan(3, 'COMPLEX', 'Complejo Básico', { max_complex_units: 2 }),
    plan(4, 'COMPLEX', 'Complejo Pro', { max_complex_units: 8 }),
    plan(5, 'HOTEL', 'Hotel Básico', { max_complex_units: 2, max_hotel_rooms: 8 })
];

const response = (data: unknown, status = 200) => ({
    ok: status < 400,
    status,
    json: async () => ({ success: status < 400, data })
});
let calls: string[];

async function openOffer({
    plans,
    items,
    vertical = 'accommodation'
}: {
    readonly plans: readonly unknown[];
    /** `null`: the read fails. */
    readonly items: readonly ListingNoticesItem[] | null;
    readonly vertical?: 'accommodation' | 'venue';
}) {
    vi.stubGlobal(
        'fetch',
        vi.fn(async (url: string) => {
            calls.push(url);
            if (url.includes('/public/plan-catalog'))
                return response({ vertical, floor: null, trialOffer: null, plans });
            if (url.includes('/listing-notices/'))
                return items ? response({ trialRunning: false, items }) : response(null, 500);
            if (url.includes('plan-change-preview'))
                return response({
                    outcome: 'DOWNGRADE',
                    amountMinor: 100_000,
                    effectiveAt: '2027-03-15T15:00:00.000Z',
                    listingsToUnpublish: 0
                });
            return response({
                status: 'ACTIVE',
                billingOptionId: uuid(42),
                declaredPayerEmail: 'owner@example.test'
            });
        })
    );
    render(
        <PlanChangeOffer
            subscriptionId={uuid(99)}
            vertical={vertical}
            locale="es"
        />
    );
    fireEvent.click(screen.getByRole('button', { name: 'Cambiar de plan' }));
    await screen.findByTestId('plan-change-options');
}

const familyTabs = () => screen.queryByRole('tablist', { name: 'Qué querés publicar' });
const selectedFamily = () =>
    within(familyTabs() as HTMLElement).getByRole('tab', { selected: true }).textContent;
const labels = () => screen.queryAllByTestId('unit-fit-label').map((node) => node.textContent);
const cardNames = () =>
    screen
        .getAllByTestId('plan-change-card')
        .map((card) => within(card).getByRole('heading').textContent);

beforeEach(() => {
    calls = [];
});
afterEach(() => vi.unstubAllGlobals());

describe('PlanChangeOffer for complexes and hotels', () => {
    it('opens on the plans of the listing and says which ones are enough', async () => {
        await openOffer({ plans: ALL, items: [unitListing({ loaded: 6 })] });

        expect(selectedFamily()).toBe('Complejos');
        expect(cardNames()).toEqual(['Complejo Básico', 'Complejo Pro']);
        expect(labels()).toEqual(['No alcanza: cargaste 6 cabañas', 'Alcanza para tus 6 cabañas']);
    });

    it('uses the singular with one unit', async () => {
        await openOffer({ plans: ALL, items: [unitListing({ loaded: 1 })] });

        expect(labels()).toEqual(['Alcanza para tu cabaña', 'Alcanza para tu cabaña']);
    });

    it('with several listings, opens on the one with most units', async () => {
        await openOffer({
            plans: ALL,
            items: [
                commonListing(),
                unitListing({ loaded: 6 }),
                unitListing({ family: 'HOTEL', loaded: 12 })
            ]
        });

        expect(selectedFamily()).toBe('Hoteles y hostels');
    });

    it('moves between families with the keyboard', async () => {
        await openOffer({ plans: ALL, items: [unitListing({ loaded: 6 })] });

        fireEvent.keyDown(screen.getByRole('tab', { name: 'Complejos' }), { key: 'ArrowLeft' });

        expect(selectedFamily()).toBe('Alojamientos');
        expect(screen.getByRole('tab', { name: 'Alojamientos' })).toHaveFocus();
        expect(cardNames()).toEqual(['Básico', 'Pro']);
    });

    it('lets them choose a plan that is not enough, and says what happens', async () => {
        await openOffer({ plans: ALL, items: [unitListing({ loaded: 6 })] });
        const [basic] = screen.getAllByTestId('plan-change-card');
        const choose = within(basic as HTMLElement).getByRole('button');

        expect(choose).toBeEnabled();
        fireEvent.click(choose);

        expect(screen.getByTestId('plan-change-units')).toHaveTextContent(
            'Van a quedar publicadas 2. Las otras 4 se guardan y vuelven si subís de plan.'
        );
        // Confirming waits for the list of units to be read, never for more than that.
        await vi.waitFor(() =>
            expect(screen.getByRole('button', { name: 'Confirmar cambio' })).toBeEnabled()
        );
    });

    it('says that a plan of common listings will not show the complex', async () => {
        await openOffer({ plans: SINGLE, items: [unitListing({ loaded: 6 })] });
        const [basic] = screen.getAllByTestId('plan-change-card');

        fireEvent.click(within(basic as HTMLElement).getByRole('button'));

        expect(screen.getByTestId('plan-change-units')).toHaveTextContent(
            'Este plan no incluye cabañas: tu ficha no se va a mostrar.'
        );
    });

    it('shows the plans without labels when the units cannot be read', async () => {
        await openOffer({ plans: ALL, items: null });

        expect(labels()).toEqual([]);
        // The subscription is on a plan of common listings.
        expect(selectedFamily()).toBe('Alojamientos');
        expect(cardNames()).toEqual(['Básico', 'Pro']);
    });

    it("keeps today's cards for a common listing with the new plans hidden", async () => {
        await openOffer({ plans: SINGLE, items: [commonListing()] });

        expect(familyTabs()).toBeNull();
        expect(labels()).toEqual([]);
        expect(cardNames()).toEqual(['Básico', 'Pro']);
        fireEvent.click(
            within(screen.getAllByTestId('plan-change-card')[0] as HTMLElement).getByRole('button')
        );
        expect(screen.queryByTestId('plan-change-units')).toBeNull();
    });

    it('does not read the units in another vertical', async () => {
        await openOffer({ plans: SINGLE, items: [], vertical: 'venue' });

        expect(calls.some((url) => url.includes('listing-notices'))).toBe(false);
    });
});
