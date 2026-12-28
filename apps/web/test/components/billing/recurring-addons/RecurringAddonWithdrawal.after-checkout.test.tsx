/**
 * HOS-2974: coming back from checkout, «Tus complementos activos» must not say «none» while the
 * purchase is still activating, and must show the add-on once it is.
 */
import { act, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RecurringAddonWithdrawal } from '@/components/billing/recurring-addons/RecurringAddonWithdrawal.client';
import {
    announceAddonPurchaseSettled,
    resetAddonPurchaseSettledForTests,
    SETTLED_REREAD_INTERVAL_MS,
    SETTLED_REREAD_MAX_ATTEMPTS
} from '@/lib/billing/addon-purchase-settled';

const { listRecurringAddons } = vi.hoisted(() => ({ listRecurringAddons: vi.fn() }));
vi.mock('@/lib/api/endpoints-protected-addons', () => ({
    billingAddonApi: { listRecurringAddons, withdrawAddon: vi.fn() }
}));

const instanceId = '3f0f3f6e-7d0b-4a55-9d0e-3d8f2a4b9c11';
const item = {
    addonInstanceId: instanceId,
    slug: 'destaque-alfa',
    name: 'Destaque Alfa',
    chargeKind: 'PERIODICO',
    cycle: 'monthly',
    price: 120000,
    currency: 'ARS',
    status: 'ACTIVE',
    targetId: null,
    targetName: null,
    scopeType: 'VERTICAL_SUBSCRIPTION',
    verticals: ['accommodation'],
    nextRenewalAt: null
};

beforeEach(() => {
    resetAddonPurchaseSettledForTests();
});
afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
});

describe('TEST:HOS-2974 active add-ons list after the checkout return', () => {
    it('shows a processing state, never «none», while the purchase is activating, then the add-on', async () => {
        // Arrange: the first read happens before the activation lands.
        listRecurringAddons.mockResolvedValueOnce({ ok: true, data: { items: [] } });
        render(
            <RecurringAddonWithdrawal
                locale="es"
                listingId={null}
                awaitingPurchase={true}
            />
        );
        await waitFor(() => expect(listRecurringAddons).toHaveBeenCalledTimes(1));

        // Assert: nothing claims the owner has no add-ons.
        expect(screen.queryByText('No tenés complementos activos.')).toBeNull();
        expect(await screen.findByTestId('recurring-addons-processing')).toBeTruthy();

        // Act: the purchase island reports it activated; the add-on is there now.
        listRecurringAddons.mockResolvedValueOnce({ ok: true, data: { items: [item] } });
        act(() => announceAddonPurchaseSettled({ instanceId, outcome: 'ACTIVE' }));

        // Assert
        expect(await screen.findByTestId(`recurring-addon-${instanceId}`)).toHaveTextContent(
            'Destaque Alfa'
        );
        expect(screen.queryByTestId('recurring-addons-processing')).toBeNull();
    });

    it('picks up a settlement announced before the list island hydrated', async () => {
        announceAddonPurchaseSettled({ instanceId, outcome: 'ACTIVE' });
        listRecurringAddons.mockResolvedValue({ ok: true, data: { items: [item] } });
        render(
            <RecurringAddonWithdrawal
                locale="es"
                listingId={null}
                awaitingPurchase={true}
            />
        );
        expect(await screen.findByTestId(`recurring-addon-${instanceId}`)).toBeTruthy();
    });

    it('keeps the plain empty state when the page is not a checkout return', async () => {
        listRecurringAddons.mockResolvedValue({ ok: true, data: { items: [] } });
        render(
            <RecurringAddonWithdrawal
                locale="es"
                listingId={null}
            />
        );
        expect(await screen.findByText('No tenés complementos activos.')).toBeTruthy();
    });

    it('keeps reading until the purchased add-on is ACTIVE when the first re-read still has it pending (staging 33s case)', async () => {
        // Arrange: an older add-on is live; the purchased one is PENDING when the wait ends.
        vi.useFakeTimers({ shouldAdvanceTime: true });
        const older = {
            ...item,
            addonInstanceId: 'aaaaaaaa-7d0b-4a55-9d0e-3d8f2a4b9c22',
            name: 'Viejo'
        };
        const pending = { ...item, status: 'PENDING_AUTHORIZATION' };
        listRecurringAddons
            .mockResolvedValueOnce({ ok: true, data: { items: [older] } })
            .mockResolvedValueOnce({ ok: true, data: { items: [older, pending] } })
            .mockResolvedValueOnce({ ok: true, data: { items: [older, pending] } })
            .mockResolvedValue({ ok: true, data: { items: [older, item] } });
        render(
            <RecurringAddonWithdrawal
                locale="es"
                listingId={null}
                awaitingPurchase={true}
            />
        );
        expect(await screen.findByTestId(`recurring-addon-${older.addonInstanceId}`)).toBeTruthy();
        // P-135: the status card above the list says it; the list does not repeat it.
        expect(screen.queryByTestId('recurring-addons-processing')).toBeNull();

        // Act: the poll budget ended before the activation landed.
        act(() => announceAddonPurchaseSettled({ instanceId, outcome: 'TIMEOUT' }));
        await waitFor(() => expect(listRecurringAddons).toHaveBeenCalledTimes(2));
        expect(screen.queryByTestId(`recurring-addon-${instanceId}`)).toBeNull();
        await act(() => vi.advanceTimersByTimeAsync(SETTLED_REREAD_INTERVAL_MS));
        await act(() => vi.advanceTimersByTimeAsync(SETTLED_REREAD_INTERVAL_MS));

        // Assert
        expect(await screen.findByTestId(`recurring-addon-${instanceId}`)).toBeTruthy();
        expect(screen.queryByTestId('recurring-addons-processing')).toBeNull();
    });

    it('says it is still confirming, never «none», when the add-on never shows within the bound', async () => {
        vi.useFakeTimers({ shouldAdvanceTime: true });
        listRecurringAddons.mockResolvedValue({
            ok: true,
            data: { items: [{ ...item, status: 'PENDING_AUTHORIZATION' }] }
        });
        render(
            <RecurringAddonWithdrawal
                locale="es"
                listingId={null}
                awaitingPurchase={true}
            />
        );
        act(() => announceAddonPurchaseSettled({ instanceId, outcome: 'TIMEOUT' }));
        for (let i = 0; i <= SETTLED_REREAD_MAX_ATTEMPTS + 1; i++)
            await act(() => vi.advanceTimersByTimeAsync(SETTLED_REREAD_INTERVAL_MS));

        expect(await screen.findByTestId('recurring-addons-processing-slow')).toHaveTextContent(
            'Tu compra sigue en proceso'
        );
        expect(screen.queryByText('No tenés complementos activos.')).toBeNull();
        expect(listRecurringAddons).toHaveBeenCalledTimes(SETTLED_REREAD_MAX_ATTEMPTS + 2);
    });

    it('does not retry a purchase that closed without activating', async () => {
        listRecurringAddons.mockResolvedValue({ ok: true, data: { items: [] } });
        render(
            <RecurringAddonWithdrawal
                locale="es"
                listingId={null}
                awaitingPurchase={true}
            />
        );
        act(() => announceAddonPurchaseSettled({ instanceId, outcome: 'CLOSED' }));
        expect(await screen.findByText('No tenés complementos activos.')).toBeTruthy();
        expect(listRecurringAddons).toHaveBeenCalledTimes(2);
    });

    it('lists an active one-time boost with its end date and settles on it (P-126)', async () => {
        const boost = {
            addonInstanceId: instanceId,
            slug: 'impulso-alfa',
            name: 'Impulso Alfa',
            targetName: 'Cabaña Sol',
            scopeType: 'LISTING',
            verticals: ['accommodation'],
            endsAt: '2027-01-15T15:00:00.000Z'
        };
        listRecurringAddons.mockResolvedValue({ ok: true, data: { items: [], boosts: [boost] } });
        announceAddonPurchaseSettled({ instanceId, outcome: 'ACTIVE' });
        render(
            <RecurringAddonWithdrawal
                locale="es"
                listingId={null}
                awaitingPurchase={true}
            />
        );

        const card = await screen.findByTestId(`active-boost-${instanceId}`);
        expect(card).toHaveTextContent('Impulso Alfa');
        expect(card).toHaveTextContent('Activo hasta el 15 de enero de 2027');
        expect(screen.queryByText('No tenés complementos activos.')).toBeNull();
        expect(screen.queryByTestId('recurring-addons-processing')).toBeNull();
        expect(listRecurringAddons).toHaveBeenCalledTimes(2);
    });
});
