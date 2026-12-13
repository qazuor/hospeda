/**
 * HOS-2974: the purchase screen tells the active add-ons list to re-read once its wait on the
 * checkout return ends.
 */
import { render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AddonPurchase } from '@/components/billing/addon-purchase/AddonPurchase.client';
import {
    ADDON_PURCHASE_SETTLED_EVENT,
    resetAddonPurchaseSettledForTests
} from '@/lib/billing/addon-purchase-settled';

const { readPurchase } = vi.hoisted(() => ({ readPurchase: vi.fn() }));
vi.mock('@/lib/api/endpoints-protected-addons', () => ({
    billingAddonApi: {
        offers: vi.fn(async () => ({ ok: true, data: { items: [] } })),
        purchase: vi.fn(),
        chooseFree: vi.fn(),
        readPurchase,
        listRecurringAddons: vi.fn(async () => ({ ok: true, data: { items: [] } }))
    }
}));
vi.mock('@/lib/api/endpoints-protected', () => ({
    publishApi: { listingNotices: vi.fn() },
    billingSubscriptionApi: {
        listMine: vi.fn(),
        readRememberedPayerEmail: vi.fn(async () => ({
            ok: true,
            data: { rememberedPayerEmail: null }
        }))
    }
}));

const id = '123e4567-e89b-42d3-a456-426614174004';
const base = {
    instanceId: '123e4567-e89b-42d3-a456-426614174006',
    chargeKind: 'PERIODICO',
    productId: '123e4567-e89b-42d3-a456-426614174001',
    targetId: '123e4567-e89b-42d3-a456-426614174003',
    addonVersionId: '123e4567-e89b-42d3-a456-426614174002'
};

beforeEach(() => resetAddonPurchaseSettledForTests());
afterEach(() => vi.clearAllMocks());

describe('TEST:HOS-2974 purchase screen announces the end of its wait', () => {
    it('announces when the returned purchase is active', async () => {
        readPurchase.mockResolvedValue({
            ok: true,
            data: { ...base, status: 'ACTIVE', processing: false }
        });
        const heard = vi.fn();
        window.addEventListener(ADDON_PURCHASE_SETTLED_EVENT, heard);
        render(
            <AddonPurchase
                locale="es"
                returnOrderRequestId={id}
                accountEmail="owner@example.test"
            />
        );
        await waitFor(() => expect(heard).toHaveBeenCalled());
        expect((heard.mock.calls[0]?.[0] as CustomEvent).detail).toEqual({
            instanceId: base.instanceId,
            outcome: 'ACTIVE'
        });
        window.removeEventListener(ADDON_PURCHASE_SETTLED_EVENT, heard);
    });

    it('does not announce while the purchase is still processing', async () => {
        readPurchase.mockResolvedValue({
            ok: true,
            data: { ...base, status: 'PENDING_AUTHORIZATION', processing: true }
        });
        const heard = vi.fn();
        window.addEventListener(ADDON_PURCHASE_SETTLED_EVENT, heard);
        render(
            <AddonPurchase
                locale="es"
                returnOrderRequestId={id}
                accountEmail="owner@example.test"
            />
        );
        await waitFor(() => expect(readPurchase).toHaveBeenCalled());
        expect(heard).not.toHaveBeenCalled();
        window.removeEventListener(ADDON_PURCHASE_SETTLED_EVENT, heard);
    });
});
