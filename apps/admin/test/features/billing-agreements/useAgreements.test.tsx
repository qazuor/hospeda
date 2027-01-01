import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    useAgreementMutations,
    useAgreementPreviews
} from '@/features/billing-agreements/hooks/useAgreementMutations';
import {
    agreementKeys,
    useAgreement,
    useAgreementEligibility,
    useAgreements
} from '@/features/billing-agreements/hooks/useAgreements';

const http = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/admin-fetch', () => ({ adminFetch: http }));
vi.mock('@/utils/logger', () => ({ adminLogger: { debug: vi.fn(), warn: vi.fn() } }));
const id = '11111111-1111-4111-8111-111111111111';
const versionId = '22222222-2222-4222-8222-222222222222';
const page = {
    items: [],
    pagination: {
        page: 1,
        pageSize: 20,
        total: 0,
        totalPages: 0,
        hasNextPage: false,
        hasPreviousPage: false
    }
};
const terms = {
    paymentMethod: 'CARD' as const,
    cycle: 'monthly' as const,
    amountMinor: 10000,
    graceDays: 3,
    lines: [],
    items: []
};
const createBody = {
    ...terms,
    tradeName: 'Example',
    customer: { kind: 'EXISTING' as const, userId: id }
};
function answer(data: unknown) {
    http.mockImplementation(
        async () => new Response(JSON.stringify({ success: true, data }), { status: 200 })
    );
}
function setup() {
    const client = new QueryClient({
        defaultOptions: { queries: { retry: false }, mutations: { retry: false } }
    });
    const wrapper = ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    return { client, wrapper };
}
beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('VITE_API_URL', 'https://api.example.test');
});
afterEach(() => {
    cleanup();
    vi.unstubAllEnvs();
});

describe('agreement queries', () => {
    it('isolates filters and forwards pagination, status and search', async () => {
        answer(page);
        const { client, wrapper } = setup();
        const filters = { page: 2, pageSize: 20, status: 'OFFERED' as const, q: 'A & B' };
        const { result } = renderHook(() => useAgreements(filters), { wrapper });
        await waitFor(() => expect(result.current.isSuccess).toBe(true));
        expect(client.getQueryData(agreementKeys.list(filters))).toEqual(page);
        expect(client.getQueryData(agreementKeys.list({ page: 1 }))).toBeUndefined();
        expect(http.mock.calls[0]?.[0].url).toContain(
            'page=2&pageSize=20&status=OFFERED&q=A+%26+B'
        );
        client.clear();
    });
    it('rejects a malformed successful response', async () => {
        answer({ items: 'not a list' });
        const { wrapper, client } = setup();
        const { result } = renderHook(() => useAgreements(), { wrapper });
        await waitFor(() => expect(result.current.isError).toBe(true));
        expect(result.current.data).toBeUndefined();
        client.clear();
    });
    it('does not read detail or eligibility without an identity', () => {
        const { wrapper, client } = setup();
        renderHook(
            () => {
                useAgreement({ agreementId: '' });
                useAgreementEligibility({ userId: '' });
            },
            { wrapper }
        );
        expect(http).not.toHaveBeenCalled();
        expect(agreementKeys.detail(id)).not.toEqual(agreementKeys.eligibility(id));
        client.clear();
    });
});

describe('agreement mutations', () => {
    const cases = [
        ['create', createBody, { agreementId: id, versionId }, '', 'POST'],
        [
            'publish',
            terms,
            { versionId, changeKind: 'INITIAL', applied: true, status: 'OFFERED' },
            `/${id}/versions`,
            'POST'
        ],
        [
            'apply',
            { versionId, confirmResendOverAmountMinor: 500 },
            { versionId, status: 'ACTIVE' },
            `/${id}/versions/${versionId}/apply`,
            'POST'
        ],
        [
            'abandon',
            { versionId },
            { versionId, status: 'FAILED' },
            `/${id}/versions/${versionId}/abandon`,
            'POST'
        ],
        ['withdraw', undefined, { agreementId: id, versionId }, `/${id}/withdraw`, 'POST'],
        [
            'end',
            { mode: 'IMMEDIATE' },
            { serviceEndsAt: '2027-01-01T00:00:00.000Z' },
            `/${id}/end`,
            'POST'
        ],
        ['realign', undefined, { realigned: [] }, `/${id}/realign-children`, 'POST'],
        ['claimLink', undefined, { accepted: true }, `/${id}/customer/claim-link`, 'POST'],
        ['revokeLink', undefined, undefined, `/${id}/payment-link`, 'DELETE']
    ] as const;
    it.each(
        cases
    )('%s validates its result and invalidates list and detail', async (name, variables, data, suffix, method) => {
        if (name === 'revokeLink') http.mockResolvedValue(new Response(null, { status: 204 }));
        else answer(data);
        const { wrapper, client } = setup();
        client.setQueryData(agreementKeys.list({}), page);
        client.setQueryData(agreementKeys.detail(id), { agreementId: id });
        const { result } = renderHook(() => useAgreementMutations({ agreementId: id }), {
            wrapper
        });
        // The table binds each operation to its own request type; exercise all public hooks.
        await act(async () => {
            await (result.current[name].mutateAsync as (input: unknown) => Promise<unknown>)(
                variables
            );
        });
        expect(http.mock.calls[0]?.[0].url).toBe(
            `https://api.example.test/api/v1/admin/billing/agreements${suffix}`
        );
        expect(http.mock.calls[0]?.[0].init.method).toBe(method);
        expect(client.getQueryState(agreementKeys.list({}))?.isInvalidated).toBe(true);
        expect(client.getQueryState(agreementKeys.detail(id))?.isInvalidated).toBe(true);
        client.clear();
    });
    it('delivers the link once without retaining the URL in either cache', async () => {
        const link = {
            url: 'https://example.test/es/acuerdo/?token=one-time',
            expiresAt: '2027-02-01T00:00:00.000Z',
            locale: 'es' as const
        };
        answer(link);
        const { wrapper, client } = setup();
        client.setQueryData(agreementKeys.list({}), page);
        client.setQueryData(agreementKeys.detail(id), {});
        const onIssued = vi.fn();
        const { result } = renderHook(() => useAgreementMutations({ agreementId: id }), {
            wrapper
        });
        await act(async () => {
            await result.current.issueLink.mutateAsync({ locale: 'es', onIssued });
        });
        expect(onIssued).toHaveBeenCalledExactlyOnceWith(link);
        expect(result.current.issueLink.data).toBeUndefined();
        expect(
            JSON.stringify(
                client
                    .getMutationCache()
                    .getAll()
                    .map((mutation) => mutation.state)
            )
        ).not.toContain(link.url);
        expect(
            JSON.stringify(
                client
                    .getQueryCache()
                    .getAll()
                    .map((query) => query.state)
            )
        ).not.toContain(link.url);
        expect(client.getQueryState(agreementKeys.detail(id))?.isInvalidated).toBe(true);
        client.clear();
    });
    it('does not deliver malformed link data', async () => {
        answer({ url: 'javascript:alert(1)' });
        const { wrapper, client } = setup();
        const onIssued = vi.fn();
        const { result } = renderHook(() => useAgreementMutations({ agreementId: id }), {
            wrapper
        });
        await act(async () => {
            await expect(result.current.issueLink.mutateAsync({ onIssued })).rejects.toThrow();
        });
        expect(onIssued).not.toHaveBeenCalled();
        client.clear();
    });
    it('sends previews and email lookup in bodies with validated results', async () => {
        const { wrapper, client } = setup();
        const { result } = renderHook(() => useAgreementPreviews({ agreementId: id }), { wrapper });
        answer({ valid: true, problems: [], blocking: [], warnings: [] });
        await act(async () => {
            await result.current.preview.mutateAsync(createBody);
            await result.current.versionPreview.mutateAsync(terms);
        });
        answer({ found: false });
        await act(async () => {
            await result.current.lookup.mutateAsync({ email: 'customer@example.test' });
        });
        expect(http.mock.calls[2]?.[0].url).toContain('/customers/lookup');
        expect(http.mock.calls[2]?.[0].init.body).toBe(
            JSON.stringify({ email: 'customer@example.test' })
        );
        client.clear();
    });
});
