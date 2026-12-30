/**
 * The subscription screens check what the API answers (HOS-4318, AC-F5-2.1).
 *
 * The answers are invented and follow the contract of the two routes. An answer that breaks it
 * leaves the query in error, with the names of the fields and none of their values.
 */

import type { AdminSubscriptionDetailHttp, AdminSubscriptionListItemHttp } from '@repo/schemas';
import { VerticalEnum } from '@repo/schemas';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useAdminSubscriptionDetail } from '@/features/billing-subscriptions/hooks/useAdminSubscriptionDetail';
import { useAdminSubscriptions } from '@/features/billing-subscriptions/hooks/useAdminSubscriptions';
import { ApiContractError } from '@/lib/errors';

const ID = '11111111-1111-4111-8111-111111111111';
const OTHER_ID = '22222222-2222-4222-8222-222222222222';
const DATE = '2026-12-07T03:00:00.000Z';

const row: AdminSubscriptionListItemHttp = {
    id: ID,
    status: 'ACTIVE',
    class: 'PRINCIPAL',
    vertical: VerticalEnum.ACCOMMODATION,
    owner: { id: OTHER_ID, email: 'owner@example.test', displayName: null, deleted: false },
    plan: { planId: OTHER_ID, planName: 'Plan Base', planVersionId: OTHER_ID },
    cycle: 'monthly',
    paymentMethod: 'CARD',
    nextChargeAt: DATE,
    createdAt: DATE,
    agreementId: null
};
const emptyRow: AdminSubscriptionListItemHttp = {
    ...row,
    id: OTHER_ID,
    vertical: null,
    owner: null,
    plan: null,
    cycle: null,
    paymentMethod: null,
    nextChargeAt: null
};
const detail: AdminSubscriptionDetailHttp = {
    ...row,
    nextAmountMinor: 112500,
    promos: [{ code: 'FIXTURE', effect: 'PERCENTAGE', amountMinor: 10, chargesLeft: 2 }],
    lastCharge: { at: DATE, amountMinor: 125000, source: 'PROVIDER' },
    serviceEndsAt: DATE,
    planVersion: { id: OTHER_ID, current: true, sellable: false, createdAt: DATE },
    price: { amountMinor: 125000, currency: 'ARS', cycle: 'monthly' },
    succeedsId: null,
    succeededById: OTHER_ID,
    pause: { reason: 'COURTESY', startsAt: DATE, expectedEndAt: null, requestedMonths: null },
    courtesy: {
        courtesyGrantId: OTHER_ID,
        months: 2,
        startsAt: DATE,
        endsAt: DATE,
        remainingMonths: 0
    }
};
const page = {
    items: [row, emptyRow],
    pagination: { page: 1, pageSize: 20, total: 2, totalPages: 1 }
};

const fetchMock = vi.fn();
const answer = (data: unknown): void => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ success: true, data })));
};
const wrapper = ({ children }: { readonly children: ReactNode }) => (
    <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>
);
const readList = () => useAdminSubscriptions({ page: 1, pageSize: 20 });
const readDetail = () => useAdminSubscriptionDetail({ subscriptionId: ID });

describe('subscription reads', () => {
    beforeEach(() => {
        fetchMock.mockReset();
        vi.stubGlobal('fetch', fetchMock);
        vi.stubEnv('VITE_API_URL', 'http://api.test');
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        vi.unstubAllEnvs();
    });

    it('should read a page that follows the contract', async () => {
        // The route also sends these two; the screen does not use them.
        answer({ ...page, pagination: { ...page.pagination, hasNextPage: false } });
        const { result } = renderHook(readList, { wrapper });
        await waitFor(() => expect(result.current.data).toEqual(page));
    });

    it('should read a detail that follows the contract', async () => {
        answer(detail);
        const { result } = renderHook(readDetail, { wrapper });
        await waitFor(() => expect(result.current.data).toEqual(detail));
    });

    it('should leave the list in error when a row breaks the contract', async () => {
        answer({ ...page, items: [row, { ...emptyRow, status: 'marked-status' }] });
        const { result } = renderHook(readList, { wrapper });
        await waitFor(() => expect(result.current.isError).toBe(true));
        expect(result.current.data).toBeUndefined();
        expect(result.current.error).toBeInstanceOf(ApiContractError);
        expect(result.current.error).toMatchObject({
            path: '/api/v1/admin/billing-subscription',
            issues: [{ path: 'items.1.status', code: 'invalid_value' }]
        });
        expect(JSON.stringify(result.current.error)).not.toContain('marked');
    });

    it('should leave the detail in error when a field breaks the contract', async () => {
        answer({ ...detail, price: { ...detail.price, amountMinor: '125000' } });
        const { result } = renderHook(readDetail, { wrapper });
        await waitFor(() => expect(result.current.isError).toBe(true));
        expect(result.current.data).toBeUndefined();
        expect(result.current.error).toMatchObject({
            path: '/api/v1/admin/billing-subscription/:id/overview',
            issues: [{ path: 'price.amountMinor', code: 'invalid_type' }]
        });
    });

    it.each(
        Object.keys(detail)
    )('should leave the detail in error when the answer has no %s', async (field) => {
        const { [field as keyof typeof detail]: _missing, ...rest } = detail;
        answer(rest);
        const { result } = renderHook(readDetail, { wrapper });
        await waitFor(() => expect(result.current.isError).toBe(true));
        expect(result.current.error).toMatchObject({
            reason: 'INVALID',
            issues: [expect.objectContaining({ path: field })]
        });
    });

    it('should accept null in every field of the detail that allows it', async () => {
        const { nextChargeAt, vertical, owner, plan, cycle, paymentMethod } = emptyRow;
        const empty: AdminSubscriptionDetailHttp = {
            ...detail,
            ...{ nextChargeAt, vertical, owner, plan, cycle, paymentMethod },
            serviceEndsAt: null,
            planVersion: null,
            price: null,
            succeedsId: null,
            succeededById: null,
            pause: null,
            courtesy: null
        };
        answer(empty);
        const { result } = renderHook(readDetail, { wrapper });
        await waitFor(() => expect(result.current.data).toEqual(empty));
    });
});
