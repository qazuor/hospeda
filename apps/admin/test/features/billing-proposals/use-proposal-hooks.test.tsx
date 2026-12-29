/** The proposal hooks against a stubbed API: request, invalidation and refusal (HOS-3300). */

import { QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    proposalKeys,
    useAnswerProposal,
    useCreateProposal,
    useCreateProposalVersion,
    useDiscardProposalDraft,
    useIssueProposal,
    useLinkProposalAccount,
    useProposalDetail,
    useProposalList,
    useProposalOptions,
    useProposalPdf,
    useSaveProposalDraft,
    useUndoProposalAnswer
} from '@/features/billing-proposals/hooks';
import { getProposalErrorKey } from '@/features/billing-proposals/lib/proposal-errors';
import { ApiContractError } from '@/lib/errors';
import { createTestQueryClient } from '../../helpers/create-test-query-client';

const API = 'http://api.test/api/v1/admin/commercial-proposals';
const ID = '11111111-1111-4111-8111-111111111111';
const OTHER_ID = '22222222-2222-4222-8222-222222222222';
const DATE = '2026-12-07T03:00:00.000Z';

const draft = {
    recipientName: 'Ana',
    recipientEmail: 'ana@example.test',
    recipientCompany: null,
    locale: 'es',
    lines: [],
    items: [],
    amountMinor: 100,
    cycle: 'monthly',
    paymentMethod: 'CARD',
    validityDays: 15,
    conditions: 'keep'
};
const saved = { id: ID, number: 42, versionNumber: 2, updatedAt: DATE };
const versionRef = { id: ID, number: 42, versionNumber: 2 };

const fetchMock = vi.fn();
const answer = (data: unknown): void => {
    fetchMock.mockImplementation(
        async () => new Response(JSON.stringify({ success: true, data }), { status: 200 })
    );
};
const refuse = ({ status, reason }: { readonly status: number; readonly reason: string }): void => {
    fetchMock.mockImplementation(
        async () =>
            new Response(
                JSON.stringify({ success: false, error: { code: 'X', message: 'no', reason } }),
                { status }
            )
    );
};

function setup() {
    const queryClient = createTestQueryClient();
    const wrapper = ({ children }: { readonly children: ReactNode }) => (
        <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );
    return { queryClient, wrapper };
}

const lastRequest = () => {
    const [url, init] = fetchMock.mock.calls.at(-1) as [string, RequestInit | undefined];
    return {
        url,
        method: init?.method,
        body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined
    };
};

beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
    vi.stubEnv('VITE_API_URL', 'http://api.test/');
});
afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
});

describe('proposal queries', () => {
    const row = {
        id: ID,
        number: 42,
        status: 'ISSUED',
        showsOutcome: null,
        recipientName: 'Ana',
        recipientEmail: 'ana@example.test',
        recipientCompany: null,
        verticals: ['partner'],
        amountMinor: 100,
        currency: 'ARS',
        cycle: 'monthly',
        versionNumber: 1,
        validUntil: '2026-12-31',
        lastSentAt: null,
        lastSendStatus: null,
        erasedAt: null,
        updatedAt: DATE
    };
    const page = { items: [row], pagination: { page: 2, pageSize: 20, total: 21, totalPages: 2 } };

    it('should ask for a page with the filters that have a value', async () => {
        answer(page);
        const { result } = renderHook(
            () => useProposalList({ page: 2, pageSize: 20, status: 'ISSUED', q: 'Ana & Co' }),
            { wrapper: setup().wrapper }
        );
        await waitFor(() => expect(result.current.isSuccess).toBe(true));

        const url = new URL(lastRequest().url);
        expect(url.origin + url.pathname).toBe(API);
        expect(Object.fromEntries(url.searchParams)).toEqual({
            page: '2',
            pageSize: '20',
            status: 'ISSUED',
            q: 'Ana & Co'
        });
        expect(result.current.data?.items[0]?.updatedAt).toEqual(new Date(DATE));
    });

    it('should leave out the empty filters', async () => {
        answer(page);
        const { result } = renderHook(() => useProposalList({ page: 1, pageSize: 20, q: '' }), {
            wrapper: setup().wrapper
        });
        await waitFor(() => expect(result.current.isSuccess).toBe(true));
        expect(lastRequest().url).toBe(`${API}?page=1&pageSize=20`);
    });

    it('should keep each page and filter in its own entry', () => {
        const keys = [
            proposalKeys.list({ page: 1, pageSize: 20 }),
            proposalKeys.list({ page: 2, pageSize: 20 }),
            proposalKeys.list({ page: 1, pageSize: 50 }),
            proposalKeys.list({ page: 1, pageSize: 20, status: 'DRAFT' }),
            proposalKeys.list({ page: 1, pageSize: 20, q: 'DRAFT' })
        ].map((key) => JSON.stringify(key));
        expect(new Set(keys).size).toBe(keys.length);
    });

    it('should read the detail of a proposal', async () => {
        answer({
            id: ID,
            number: 42,
            status: 'ISSUED',
            showsOutcome: null,
            linkedUserId: null,
            outcome: null,
            outcomeVersionNumber: null,
            outcomeNote: null,
            outcomeAt: null,
            outcomeByName: null,
            erasedAt: null,
            createdAt: DATE,
            updatedAt: DATE,
            versions: [],
            warnings: [],
            defaultEmail: null
        });
        const { result } = renderHook(() => useProposalDetail({ id: ID }), {
            wrapper: setup().wrapper
        });
        await waitFor(() => expect(result.current.isSuccess).toBe(true));
        expect(lastRequest()).toMatchObject({ url: `${API}/${ID}`, method: 'GET' });
        expect(result.current.data).toMatchObject({ number: 42, createdAt: new Date(DATE) });
    });

    it('should read the options of a language and drop any price in the answer (AC-1.8)', async () => {
        const plan = {
            planId: ID,
            planVersionId: OTHER_ID,
            name: 'Base',
            inheritsTouristVip: false,
            entitlements: [],
            limits: []
        };
        answer({
            verticals: [
                {
                    vertical: 'partner',
                    plans: [{ ...plan, price: 999 }],
                    entitlements: [],
                    limits: [],
                    complements: []
                }
            ],
            cardAmountBounds: { floorMinor: 1, ceilingMinor: 2 }
        });
        const { result } = renderHook(() => useProposalOptions({ locale: 'pt' }), {
            wrapper: setup().wrapper
        });
        await waitFor(() => expect(result.current.isSuccess).toBe(true));
        expect(lastRequest().url).toBe(`${API}/options?locale=pt`);
        expect(result.current.data?.verticals[0]?.plans[0]).toEqual(plan);
    });

    it('should fail when the answer breaks the contract', async () => {
        answer({ unexpected: true });
        const { result } = renderHook(
            () => [
                useProposalList({ page: 1, pageSize: 20 }).error,
                useProposalDetail({ id: ID }).error,
                useProposalOptions({ locale: 'es' }).error
            ],
            { wrapper: setup().wrapper }
        );
        await waitFor(() =>
            expect(result.current.every((error) => error instanceof ApiContractError)).toBe(true)
        );
    });
});

/** A mutation reduced to what every case checks. */
type MutationHook = () => { readonly mutateAsync: (input: never) => Promise<unknown> };

const cases: readonly {
    readonly name: string;
    readonly hook: MutationHook;
    readonly input: unknown;
    readonly data: unknown;
    readonly request: { readonly url: string; readonly method: string; readonly body?: unknown };
}[] = [
    {
        name: 'create',
        hook: useCreateProposal,
        input: { body: draft },
        data: saved,
        request: { url: API, method: 'POST', body: draft }
    },
    {
        name: 'save',
        hook: useSaveProposalDraft,
        input: { id: ID, body: { ...draft, expectedUpdatedAt: DATE } },
        data: saved,
        request: {
            url: `${API}/${ID}/draft`,
            method: 'PUT',
            body: { ...draft, expectedUpdatedAt: DATE }
        }
    },
    {
        name: 'discard',
        hook: useDiscardProposalDraft,
        input: { id: ID },
        data: { proposalDeleted: false },
        request: { url: `${API}/${ID}/draft`, method: 'DELETE' }
    },
    {
        name: 'issue',
        hook: useIssueProposal,
        input: { id: ID, body: { expectedUpdatedAt: DATE } },
        data: versionRef,
        request: { url: `${API}/${ID}/issue`, method: 'POST', body: { expectedUpdatedAt: DATE } }
    },
    {
        name: 'new version',
        hook: useCreateProposalVersion,
        input: { id: ID },
        data: { versionNumber: 3, updatedAt: DATE },
        request: { url: `${API}/${ID}/versions`, method: 'POST' }
    },
    {
        name: 'answer',
        hook: useAnswerProposal,
        input: { id: ID, body: { versionNumber: 2, outcome: 'REJECTED', note: 'Caro' } },
        data: versionRef,
        request: {
            url: `${API}/${ID}/outcome`,
            method: 'POST',
            body: { versionNumber: 2, outcome: 'REJECTED', note: 'Caro' }
        }
    },
    {
        name: 'undo',
        hook: useUndoProposalAnswer,
        input: { id: ID },
        data: { id: ID, number: 42 },
        request: { url: `${API}/${ID}/outcome`, method: 'DELETE' }
    },
    {
        name: 'link account',
        hook: useLinkProposalAccount,
        input: { id: ID, body: { userId: OTHER_ID } },
        data: { id: ID, number: 42 },
        request: { url: `${API}/${ID}/linked-user`, method: 'PUT', body: { userId: OTHER_ID } }
    }
];

describe.each(cases)('proposal mutation: $name', ({ hook, input, data, request }) => {
    /** Mounts the hook over a cached list, the proposal and another proposal. */
    const mount = () => {
        const { queryClient, wrapper } = setup();
        const keys = [
            proposalKeys.list({ page: 1, pageSize: 20 }),
            proposalKeys.detail({ id: ID }),
            proposalKeys.detail({ id: OTHER_ID })
        ];
        for (const key of keys) queryClient.setQueryData(key, {});
        const { result } = renderHook(hook, { wrapper });
        return {
            /** Runs the mutation and returns its error, if any. */
            run: () =>
                act(() =>
                    result.current.mutateAsync(input as never).then(
                        () => undefined,
                        (error: unknown) => error
                    )
                ),
            stale: () => keys.map((key) => queryClient.getQueryState(key)?.isInvalidated)
        };
    };

    it('should send the request and refresh the list and that proposal', async () => {
        answer(data);
        const { run, stale } = mount();
        expect(await run()).toBeUndefined();
        expect(lastRequest()).toEqual({ body: undefined, ...request });
        expect(stale()).toEqual([true, true, false]);
    });

    it('should surface the draft conflict, without retrying or refreshing (AC-1.9)', async () => {
        refuse({ status: 409, reason: 'PROPOSAL_DRAFT_CHANGED' });
        const { run, stale } = mount();
        const error = await run();
        expect(getProposalErrorKey({ error })).toBe(
            'admin-commercial-proposals.errors.proposalDraftChanged'
        );
        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(stale()).toEqual([false, false, false]);
    });

    it('should fail when the answer breaks the contract', async () => {
        answer({ unexpected: true });
        expect(await mount().run()).toBeInstanceOf(ApiContractError);
    });
});

it('should not ask again for a proposal that went away with its draft', async () => {
    answer({ unexpected: true });
    const { result } = renderHook(
        () => ({ detail: useProposalDetail({ id: ID }), discard: useDiscardProposalDraft() }),
        { wrapper: setup().wrapper }
    );
    await waitFor(() => expect(result.current.detail.isError).toBe(true));
    answer({ proposalDeleted: true });
    fetchMock.mockClear();
    await act(() => result.current.discard.mutateAsync({ id: ID }));
    expect(fetchMock).toHaveBeenCalledTimes(1);
});

describe('useProposalPdf', () => {
    const input = { id: ID, number: 42, versionNumber: 2 };
    const download = () => {
        const { result } = renderHook(() => useProposalPdf(), { wrapper: setup().wrapper });
        return act(() =>
            result.current.mutateAsync(input).then(
                (pdf) => ({ pdf, error: undefined }),
                (error: unknown) => ({ pdf: undefined, error })
            )
        );
    };

    it('should return the bytes with the name the server gave them', async () => {
        fetchMock.mockResolvedValue(
            new Response('%PDF-1.7', {
                headers: {
                    'Content-Type': 'application/pdf',
                    'Content-Disposition': 'inline; filename="hospeda-propuesta-0042-v2.pdf"'
                }
            })
        );
        const { pdf } = await download();
        const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
        expect(url).toBe(`${API}/${ID}/versions/2/pdf`);
        expect(init).toMatchObject({
            credentials: 'include',
            headers: { 'x-hospeda-surface': 'admin' }
        });
        expect(pdf?.fileName).toBe('hospeda-propuesta-0042-v2.pdf');
        expect(pdf?.blob.size).toBe(8);
    });

    it('should name the file by itself when the header cannot be read', async () => {
        fetchMock.mockResolvedValue(new Response('%PDF-1.7'));
        expect((await download()).pdf?.fileName).toBe('hospeda-0042-v2.pdf');
    });

    it('should surface a refusal instead of returning it as a file', async () => {
        refuse({ status: 409, reason: 'PROPOSAL_ERASED' });
        const { error } = await download();
        expect(getProposalErrorKey({ error })).toBe(
            'admin-commercial-proposals.errors.proposalErased'
        );
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('should survive an error answer that is not JSON', async () => {
        fetchMock.mockResolvedValue(new Response('<html>', { status: 502 }));
        expect((await download()).error).toMatchObject({ status: 502 });
    });
});
