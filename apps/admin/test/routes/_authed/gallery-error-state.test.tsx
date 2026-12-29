/**
 * HOS-3950 / AC-F1-8.9: a gallery reads the entity and its photos apart. When the
 * entity fails, the page says so and offers no way to upload, even though the
 * photos did load. Runs the real routes, managers and queries.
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
        useParams: () => ({ id: 'e1' })
    }),
    useNavigate: () => vi.fn(),
    Link: ({ children }: { readonly children: ReactNode }) => <a href="/">{children}</a>
}));
vi.mock('@/components/layout/PageTabs', () => ({
    eventTabs: [],
    experienceTabs: [],
    postTabs: [],
    venueTabs: [],
    PageTabs: () => <nav aria-label="tabs" />
}));
vi.mock('@/components/layout/SidebarPageLayout', () => ({
    SidebarPageLayout: ({ children }: { readonly children: ReactNode }) => <main>{children}</main>
}));

const RETRY = { name: 'admin-common.listStates.retry' };
const LOAD_ERROR = 'admin-common.detailStates.loadErrorTitle';
const GALLERY = 'admin-pages.gallery.grid.empty';
const NO_SPONSOR = 'admin-pages.posts.sponsorship.noSponsorship';

/** What the entity read answers. */
let entity: Record<string, unknown> | Error;
/** What the photo read answers; they load unless a test says otherwise. */
let photos: readonly Record<string, unknown>[] | Error;

beforeEach(() => {
    entity = new TypeError('Failed to fetch');
    photos = [];
    fetchApi.mockReset().mockImplementation(async ({ path }: { readonly path: string }) => {
        if (path.includes('/media')) {
            if (photos instanceof Error) throw photos;
            return { data: { success: true, data: { media: photos } }, status: 200 };
        }
        if (entity instanceof Error) throw entity;
        return { data: { success: true, data: entity }, status: 200 };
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

const uploadInputs = () => document.querySelectorAll('input[type="file"]').length;

const pages = [
    ['venues', () => import('@/routes/_authed/catalogo/comer-y-salir/$id_.gallery')],
    ['experiences', () => import('@/routes/_authed/catalogo/experiencias/$id_.gallery')],
    ['events', () => import('@/routes/_authed/contenido/eventos/$id_.gallery')],
    ['posts', () => import('@/routes/_authed/contenido/blog/$id_.gallery')]
] as const;

describe('entity of a gallery that did not load', () => {
    it.each(
        pages
    )('%s: shows the error, no uploading, and Reintentar loads it', async (_n, load) => {
        await renderPage(load);

        expect(await screen.findByText(LOAD_ERROR)).toBeInTheDocument();
        expect(screen.getByRole('navigation', { name: 'tabs' })).toBeInTheDocument();
        expect(screen.getAllByRole('button')).toHaveLength(1);
        expect(uploadInputs()).toBe(0);

        entity = { id: 'e1', ownerId: 'o1', name: 'Nombre', title: 'Nombre' };
        fireEvent.click(screen.getByRole('button', RETRY));

        expect(await screen.findByText(GALLERY)).toBeInTheDocument();
        expect(uploadInputs()).toBeGreaterThan(0);
        expect(screen.queryByText(LOAD_ERROR)).not.toBeInTheDocument();
    });

    it('a 404 says it was not found and offers no retry', async () => {
        entity = new ApiError('not found', { status: 404 });
        await renderPage(pages[0][1]);

        expect(await screen.findByText('admin-common.detailStates.notFound')).toBeInTheDocument();
        expect(screen.queryByRole('button')).not.toBeInTheDocument();
    });
});

describe('photos of a gallery that did not load', () => {
    it.each(pages)('%s: Reintentar is the only action until they load', async (_n, load) => {
        const PHOTOS_ERROR = 'admin-pages.gallery.errors.loadFailed';
        entity = { id: 'e1', ownerId: 'o1', name: 'Nombre', title: 'Nombre' };
        photos = new TypeError('Failed to fetch');
        await renderPage(load);

        expect(await screen.findByText(PHOTOS_ERROR)).toBeInTheDocument();
        expect(screen.queryByText(GALLERY)).not.toBeInTheDocument();
        expect(screen.getAllByRole('button')).toHaveLength(1);
        expect(uploadInputs()).toBe(0);

        photos = [];
        fireEvent.click(screen.getByRole('button', RETRY));

        expect(await screen.findByText(GALLERY)).toBeInTheDocument();
        expect(uploadInputs()).toBeGreaterThan(0);
        expect(screen.queryByText(PHOTOS_ERROR)).not.toBeInTheDocument();
    });
});

describe('sponsorship tab of a post that did not load', () => {
    it('does not claim there is no sponsor, and Reintentar loads it', async () => {
        await renderPage(() => import('@/routes/_authed/contenido/blog/$id_.sponsorship'));

        expect(await screen.findByText(LOAD_ERROR)).toBeInTheDocument();
        expect(screen.queryByText(NO_SPONSOR)).not.toBeInTheDocument();

        entity = { id: 'e1', title: 'Nota' };
        fireEvent.click(screen.getByRole('button', RETRY));

        expect(await screen.findByText(NO_SPONSOR)).toBeInTheDocument();
    });
});
