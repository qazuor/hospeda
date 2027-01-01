/**
 * HOS-3944 / AC-F1-8.9: detail pages that do not use the shared entity page tell
 * apart loading, a read that failed (with «Reintentar») and a record that does
 * not exist (without it). Runs the real routes and queries.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import type { ComponentType, ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/lib/errors';

const { fetchApi } = vi.hoisted(() => ({ fetchApi: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ fetchApi }));
vi.mock('@tanstack/react-router', () => ({
    createFileRoute: () => (options: Record<string, unknown>) => ({
        ...options,
        useParams: () => ({ id: 'r1' })
    }),
    useNavigate: () => vi.fn(),
    Link: ({ children }: { readonly children: ReactNode }) => <a href="/">{children}</a>
}));
vi.mock('@/components/layout/PageTabs', () => ({
    destinationTabs: [],
    eventOrganizerTabs: [],
    PageTabs: () => <nav aria-label="tabs" />
}));
vi.mock('@/components/layout/Breadcrumbs', () => ({ Breadcrumbs: () => null }));
vi.mock('@/components/layout/SidebarPageLayout', () => ({
    SidebarPageLayout: ({ children }: { readonly children: ReactNode }) => <main>{children}</main>
}));
// The cards of the partner page read other data; this file is about the record.
vi.mock('@/features/partners/components/PartnerBillingSetupCard', () => ({
    PartnerBillingSetupCard: () => null
}));
vi.mock('@/features/partners/components/PartnerEmptyPresenceCard', () => ({
    PartnerEmptyPresenceCard: () => null
}));
vi.mock('@/features/partners/components/PartnerMentionsSection', () => ({
    PartnerMentionsSection: () => null
}));
vi.mock('@/features/partners/components/PartnerPresenceModerationCard', () => ({
    PartnerPresenceModerationCard: () => null
}));
vi.mock('@/features/partners/components/PartnerForm', () => ({
    PartnerForm: () => <form aria-label="partner" />
}));

const RETRY = { name: 'admin-common.listStates.retry' };
const LOAD_ERROR = 'admin-common.detailStates.loadErrorTitle';
const NOT_FOUND = 'admin-common.detailStates.notFound';

/** What the record read answers: a record, an error, or nothing yet. */
let record: Record<string, unknown> | Error | 'pending';

beforeEach(() => {
    fetchApi.mockReset().mockImplementation(async ({ path }: { readonly path: string }) => {
        if (path.endsWith('/faqs')) {
            return { data: { success: true, data: { faqs: [] } }, status: 200 };
        }
        if (record === 'pending') return new Promise(() => undefined);
        if (record instanceof Error) throw record;
        return { data: { success: true, data: record }, status: 200 };
    });
});

async function renderPage(load: () => Promise<{ readonly Route: unknown }>) {
    const { Route } = await load();
    const Page = (Route as { readonly component: ComponentType }).component;
    const client = new QueryClient({
        defaultOptions: { queries: { retry: false, retryDelay: 0 } }
    });
    render(
        <QueryClientProvider client={client}>
            <Page />
        </QueryClientProvider>
    );
}

describe.each([
    ['partner', () => import('@/routes/_authed/clientes/aliados/$id'), 'Editar'],
    ['partner edit', () => import('@/routes/_authed/clientes/aliados/$id_.edit'), 'Editar partner'],
    [
        'destination faqs',
        () => import('@/routes/_authed/catalogo/destinos/$id_.faqs'),
        'admin-pages.faqs.empty'
    ],
    [
        'organizer contact',
        () => import('@/routes/_authed/contenido/organizadores/$id_.contact'),
        'admin-pages.eventOrganizers.contact.noContactInfo'
    ]
] as const)('%s', (_name, load, content) => {
    it('a failed read shows the error, and Reintentar loads the record', async () => {
        record = new TypeError('Failed to fetch');
        await renderPage(load);

        expect(await screen.findByText(LOAD_ERROR)).toBeInTheDocument();
        expect(screen.queryByText(NOT_FOUND)).not.toBeInTheDocument();
        expect(screen.queryByText(content)).not.toBeInTheDocument();
        expect(screen.getAllByRole('button')).toHaveLength(1);

        record = { id: 'r1', name: 'Nombre', slug: 'nombre' };
        fireEvent.click(screen.getByRole('button', RETRY));

        expect(await screen.findByText(content)).toBeInTheDocument();
        expect(screen.queryByText(LOAD_ERROR)).not.toBeInTheDocument();
    });

    it('a 404 says it was not found, without Reintentar', async () => {
        record = new ApiError('not found', { status: 404 });
        await renderPage(load);

        expect(await screen.findByText(NOT_FOUND)).toBeInTheDocument();
        expect(screen.queryByText(LOAD_ERROR)).not.toBeInTheDocument();
        expect(screen.queryByText(content)).not.toBeInTheDocument();
        expect(screen.queryByRole('button', RETRY)).not.toBeInTheDocument();
    });

    it('while it loads there is no error', async () => {
        record = 'pending';
        await renderPage(load);

        expect(fetchApi).toHaveBeenCalled();
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
        expect(screen.queryByText(LOAD_ERROR)).not.toBeInTheDocument();
        expect(screen.queryByText(NOT_FOUND)).not.toBeInTheDocument();
    });
});
