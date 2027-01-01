/**
 * The billing tables use the shared error state: the error with a retry
 * button, never the raw message and never a fake empty table
 * (HOS-3946, AC-F1-8.9).
 */

import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '@/components/ui/ToastProvider';
import { createTestQueryClient } from '../../helpers/create-test-query-client';
import { entityRefFixture } from '../../helpers/entity-ref-fixture';

const { queryMocks, router } = vi.hoisted(() => {
    const makeQuery = (): {
        data: unknown;
        isLoading: boolean;
        error: unknown;
        refetch: ReturnType<typeof vi.fn>;
    } => ({
        data: undefined,
        isLoading: false,
        error: undefined,
        refetch: vi.fn()
    });
    return {
        queryMocks: {
            sponsorships: makeQuery(),
            levels: makeQuery(),
            packages: makeQuery(),
            ownerPromotions: makeQuery()
        },
        router: { navigate: vi.fn() }
    };
});

vi.mock('@/features/sponsorships/hooks/useSponsorshipQueries', async (importOriginal) => {
    const actual =
        await importOriginal<
            typeof import('@/features/sponsorships/hooks/useSponsorshipQueries')
        >();
    return {
        ...actual,
        useSponsorshipsQuery: () => queryMocks.sponsorships,
        useSponsorshipLevelsQuery: () => queryMocks.levels,
        useSponsorshipPackagesQuery: () => queryMocks.packages
    };
});

vi.mock('@/features/owner-promotions/hooks', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@/features/owner-promotions/hooks')>();
    return {
        ...actual,
        useOwnerPromotionsQuery: () => queryMocks.ownerPromotions
    };
});

vi.mock('@/hooks/use-user-permissions', () => ({
    useHasPermission: () => false,
    useUserPermissions: () => []
}));
vi.mock('@tanstack/react-router', () => ({
    createFileRoute: () => (options: { component?: unknown }) => ({
        options,
        useSearch: () => ({}),
        useNavigate: () => router.navigate
    }),
    useNavigate: () => router.navigate,
    useRouter: () => ({
        history: { location: { pathname: '/billing' }, subscribe: () => () => undefined },
        parseLocation: () => ({ search: {} })
    }),
    useRouterState: () => ({ location: { pathname: '/clientes/promociones' } }),
    Link: ({ children }: { readonly children: React.ReactNode }) => <a href="/">{children}</a>
}));

const RETRY = 'admin-common.listStates.retry';
const RAW_MESSAGE = 'Failed to fetch';

const failingQuery = { error: new Error(RAW_MESSAGE) };

function renderScreen(node: React.ReactNode) {
    render(
        <QueryClientProvider client={createTestQueryClient()}>
            <ToastProvider>{node}</ToastProvider>
        </QueryClientProvider>
    );
}

const { SponsorshipsTab } = await import('@/features/sponsorships/components/SponsorshipsTab');
const { SponsorshipLevelsTab } = await import(
    '@/features/sponsorships/components/SponsorshipLevelsTab'
);
const { SponsorshipPackagesTab } = await import(
    '@/features/sponsorships/components/SponsorshipPackagesTab'
);
const ownerPromotionsRoute = (await import('@/routes/_authed/clientes/promociones')).Route;
const OwnerPromotionsPage = ownerPromotionsRoute.options.component as () => React.ReactNode;

describe.each([
    ['sponsorships tab', <SponsorshipsTab key="s" />, 'sponsorships'],
    ['sponsorship levels tab', <SponsorshipLevelsTab key="l" />, 'levels'],
    ['sponsorship packages tab', <SponsorshipPackagesTab key="p" />, 'packages'],
    ['owner promotions page', <OwnerPromotionsPage key="o" />, 'ownerPromotions']
] as const)('$1 with a failed load', (_label, screen_, slot) => {
    beforeEach(() => {
        for (const mock of Object.values(queryMocks)) {
            mock.error = undefined;
            mock.data = undefined;
            mock.refetch = vi.fn();
        }
        queryMocks[slot].error = failingQuery.error;
    });

    it('shows the shared error with a retry and hides the raw message', () => {
        renderScreen(screen_);

        expect(screen.getByRole('alert')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: RETRY })).toBeInTheDocument();
        expect(screen.queryByText(RAW_MESSAGE)).toBeNull();
    });

    it('loads the list again when the retry is pressed', () => {
        renderScreen(screen_);

        fireEvent.click(screen.getByRole('button', { name: RETRY }));
        expect(queryMocks[slot].refetch).toHaveBeenCalledTimes(1);
    });

    it('shows no error when the load succeeds with rows', () => {
        queryMocks[slot].error = undefined;
        queryMocks[slot].data = {
            items: [
                {
                    id: 'row-1',
                    lifecycleState: 'ACTIVE',
                    sponsorshipStatus: 'ACTIVE',
                    sponsor: entityRefFixture(),
                    target: entityRefFixture({ type: 'event', name: 'Fiesta de la Playa' }),
                    level: { name: 'Oro', tier: 'gold' }
                }
            ],
            pagination: { page: 1, pageSize: 20, total: 1, totalPages: 1 }
        };
        renderScreen(screen_);

        expect(screen.queryByRole('alert')).toBeNull();
        expect(document.querySelector('tbody')).not.toBeNull();
    });
});

describe.each([
    ['sponsorships tab', <SponsorshipsTab key="s" />, 'sponsorships'],
    ['sponsorship levels tab', <SponsorshipLevelsTab key="l" />, 'levels'],
    ['sponsorship packages tab', <SponsorshipPackagesTab key="p" />, 'packages']
] as const)('$0 headers', (_label, screen_, slot) => {
    it('offers no sorting, because its endpoint does not sort (AC-F4-3.2)', () => {
        for (const mock of Object.values(queryMocks)) mock.error = undefined;
        queryMocks[slot].data = {
            items: [],
            pagination: { page: 1, pageSize: 20, total: 0, totalPages: 1 }
        };
        renderScreen(screen_);

        const headers = screen.getAllByRole('columnheader');
        expect(headers.length).toBeGreaterThan(1);
        for (const header of headers) {
            expect(within(header).queryByRole('button')).not.toBeInTheDocument();
        }
    });
});

describe('owner promotions page raw message', () => {
    beforeEach(() => {
        for (const mock of Object.values(queryMocks)) {
            mock.error = undefined;
            mock.data = undefined;
            mock.refetch = vi.fn();
        }
        queryMocks.ownerPromotions.error = failingQuery.error;
    });

    it('does not print the raw error message anywhere', () => {
        renderScreen(<OwnerPromotionsPage />);

        expect(screen.getByRole('alert')).toBeInTheDocument();
        expect(document.body).not.toHaveTextContent(RAW_MESSAGE);
    });
});
