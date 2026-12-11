/**
 * HOS-2974: coming back from checkout, «Tus complementos activos» must not say «none» while the
 * purchase is still activating, and must show the add-on once it is.
 */
import { act, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RecurringAddonWithdrawal } from '@/components/billing/recurring-addons/RecurringAddonWithdrawal.client';
import {
    announceAddonPurchaseSettled,
    resetAddonPurchaseSettledForTests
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
    targetName: null
};

beforeEach(() => {
    resetAddonPurchaseSettledForTests();
});
afterEach(() => vi.clearAllMocks());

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
        act(() => announceAddonPurchaseSettled());

        // Assert
        expect(await screen.findByTestId(`recurring-addon-${instanceId}`)).toHaveTextContent(
            'Destaque Alfa'
        );
        expect(screen.queryByTestId('recurring-addons-processing')).toBeNull();
    });

    it('picks up a settlement announced before the list island hydrated', async () => {
        announceAddonPurchaseSettled();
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
});
