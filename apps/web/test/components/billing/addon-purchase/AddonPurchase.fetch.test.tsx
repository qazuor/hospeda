import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AddonPurchase } from '@/components/billing/addon-purchase/AddonPurchase.client';

const productId = '123e4567-e89b-42d3-a456-426614174001';
const listingId = '123e4567-e89b-42d3-a456-426614174003';
const success = (data: unknown) => ({
    ok: true,
    status: 200,
    json: async () => ({ success: true, data })
});

function makeFetchMock({ rememberedPayerEmail }: { readonly rememberedPayerEmail: string | null }) {
    return vi.fn(async (url: string) => {
        if (url.includes('/billing/addons/offers'))
            return success({
                items: [
                    {
                        productId,
                        addonVersionId: '123e4567-e89b-42d3-a456-426614174002',
                        name: 'Destaque',
                        description: null,
                        chargeKind: 'PERIODICO',
                        cycle: 'monthly',
                        price: 1200,
                        currency: 'ARS',
                        compatibleVerticals: ['accommodation'],
                        scopeType: 'LISTING',
                        validity: 'WHILE_SUBSCRIPTION_ALIVE',
                        validityDays: null,
                        freeUnderGrantVerticals: [],
                        grantedKeys: ['featured_listing']
                    }
                ]
            });
        if (url.includes('/billing/addons/instances')) return success({ items: [] });
        if (url.includes('/billing-subscription/payer-email'))
            return success({ rememberedPayerEmail });
        if (url.includes('/publish/listing-notices/accommodation'))
            return success({
                trialRunning: false,
                items: [
                    {
                        listingId,
                        publicationStatus: 'ARCHIVED',
                        recurringListingAddons: 0,
                        notices: []
                    }
                ]
            });
        // HOS-3206: the summary reads the trial of the vertical to decide on the pack warning.
        if (url.includes('/publish/trial-summary/accommodation'))
            return success({ status: 'TRIAL_ACTIVE', totalDays: 14 });
        throw new Error(`Unexpected API route: ${url}`);
    });
}

afterEach(() => vi.unstubAllGlobals());

describe('AC:B10:11 browser API composition', () => {
    it('fetches owner offers and vertical publication state before the summary', async () => {
        const fetchMock = makeFetchMock({ rememberedPayerEmail: null });
        vi.stubGlobal('fetch', fetchMock);
        vi.stubGlobal('crypto', { randomUUID: () => '123e4567-e89b-42d3-a456-426614174004' });
        render(
            <AddonPurchase
                locale="es"
                returnOrderRequestId={null}
                accountEmail="payer@example.test"
            />
        );
        fireEvent.click(await screen.findByTestId(`addon-offer-${productId}`));
        // HOS-2988: the only eligible listing is chosen for the owner.
        expect(
            (await screen.findByTestId('addon-hidden-listing-notice')).getAttribute(
                'data-notice-kind'
            )
        ).toBe('RECURRING');
        await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(5));
        expect(fetchMock.mock.calls.map(([url]) => new URL(url).pathname).sort()).toEqual([
            '/api/v1/protected/billing-subscription/payer-email',
            '/api/v1/protected/billing/addons/instances',
            '/api/v1/protected/billing/addons/offers',
            '/api/v1/protected/publish/listing-notices/accommodation',
            '/api/v1/protected/publish/trial-summary/accommodation'
        ]);
        // The fifth call is the trial read, and it turns the pack warning on (HOS-3206 AC-1).
        expect(await screen.findByTestId('addon-trial-pack-warning')).toBeTruthy();
    });
});

describe('HOS-2616 remembered payer email', () => {
    it('shows the remembered email as a note in the summary and lets the payer change it', async () => {
        vi.stubGlobal('fetch', makeFetchMock({ rememberedPayerEmail: 'mp@example.test' }));
        vi.stubGlobal('crypto', { randomUUID: () => '123e4567-e89b-42d3-a456-426614174004' });
        render(
            <AddonPurchase
                locale="es"
                returnOrderRequestId={null}
                accountEmail="payer@example.test"
            />
        );
        fireEvent.click(await screen.findByTestId(`addon-offer-${productId}`));

        const note = await screen.findByTestId('remembered-payer-email-note');
        expect(note.textContent).toContain('mp@example.test');
        fireEvent.click(screen.getByTestId('remembered-payer-email-change'));
        expect(screen.queryByTestId('remembered-payer-email-note')).toBeNull();
        expect(screen.getByDisplayValue('mp@example.test')).toBeTruthy();
    });
});

describe('HOS-2312 server errors', () => {
    it.each([
        [500, 'An unexpected error occurred', true],
        [503, 'An error occurred', true],
        [409, 'Specific business message', false]
    ])('on %i the offers error shows %s only for 4xx', async (status, message, masked) => {
        vi.stubGlobal(
            'fetch',
            vi.fn(async () => ({
                ok: false,
                status,
                json: async () => ({ success: false, error: { code: 'X', message } })
            }))
        );
        render(
            <AddonPurchase
                locale="es"
                returnOrderRequestId={null}
                accountEmail="payer@example.test"
            />
        );
        if (masked) {
            expect(await screen.findByText('No pudimos cargar los complementos.')).toBeTruthy();
            expect(screen.queryByText(message)).toBeNull();
        } else {
            expect(await screen.findByText(message)).toBeTruthy();
        }
    });
});
