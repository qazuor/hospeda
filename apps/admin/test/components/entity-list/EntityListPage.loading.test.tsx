/**
 * What a list shows, and what stays usable, while the requested rows load
 * (HOS-3934, AC-F1-8.3). The real page over the real router: only the API
 * answers are replaced.
 */

import { QueryClientProvider } from '@tanstack/react-query';
import { act, configure, fireEvent, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { createEntityListPage } from '@/components/entity-list/EntityListPage';
import type { EntityConfig } from '@/components/entity-list/types';
import { createAdminQueryClient } from '@/lib/api/query-client';
import { mountListRoute } from '../../features/mount-list-route';
import { createTestQueryClient } from '../../helpers/create-test-query-client';

vi.unmock('@tanstack/react-router');
// The real router and the retries need more than the default second on a busy machine.
configure({ asyncUtilTimeout: 10_000 });
vi.setConfig({ testTimeout: 30_000 });

type Row = { id: string; name: string };

const { fetchApi } = vi.hoisted(() => ({ fetchApi: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ fetchApi }));
vi.mock('@/hooks/use-user-permissions', () => ({ useHasPermission: () => false }));
vi.mock('@/components/layout/SidebarPageLayout', () => ({
    SidebarPageLayout: ({ children }: { readonly children: React.ReactNode }) => children
}));

const LOADING = 'ui.loading.text';
const EMPTY = 'admin-common.listStates.empty';
const NO_RESULTS = 'admin-common.listStates.noFilterResults';

const answer = (names: readonly string[], total = names.length) => ({
    data: {
        success: true,
        data: {
            items: names.map((name) => ({ id: name, name })),
            pagination: {
                page: 1,
                pageSize: 10,
                total,
                totalPages: Math.ceil(total / 10),
                hasNextPage: false,
                hasPreviousPage: false
            }
        }
    }
});

const pending = () => new Promise<never>(() => undefined);
const paramsOf = (path: string) => new URLSearchParams(path.split('?')[1]);
const requestedPages = () => fetchApi.mock.calls.map((call) => paramsOf(call[0].path).get('page'));

const { component: ListPage, route } = createEntityListPage<Row>({
    name: 'things',
    entityKey: 'accommodation',
    basePath: '/things',
    apiEndpoint: '/api/v1/admin/things',
    listItemSchema: z.object({ id: z.string(), name: z.string() }),
    searchConfig: { minChars: 2, debounceMs: 0, enabled: true },
    createColumns: () => [
        { id: 'name', header: 'Nombre', accessorKey: 'name', enableSorting: true }
    ]
} as unknown as EntityConfig<Row>);

/** Mounts the list at `url` and answers each request with `respond`. */
function mount(
    url: string,
    respond: (params: URLSearchParams) => Promise<unknown>,
    client = createTestQueryClient()
) {
    fetchApi.mockImplementation(({ path }: { path: string }) => respond(paramsOf(path)));
    return mountListRoute({
        path: '/things/',
        url,
        component: () => (
            <QueryClientProvider client={client}>
                <ListPage />
            </QueryClientProvider>
        ),
        validateSearch: route.options.validateSearch as (search: Record<string, unknown>) => object
    });
}

const body = () => document.querySelector('tbody') as HTMLElement;
const next = () => screen.getByRole('button', { name: 'ui.table.next' });
const searchBox = () => screen.getByRole('searchbox');

beforeEach(() => {
    fetchApi.mockReset();
});

describe('after an answer without rows', () => {
    it('says it is loading, not that there is nothing, until the new answer arrives', async () => {
        // Arrange: a search that finds nothing.
        let release: ((value: unknown) => void) | undefined;
        mount('/things?q=nada', (params) =>
            params.has('search')
                ? Promise.resolve(answer([]))
                : new Promise((resolve) => {
                      release = resolve;
                  })
        );
        await screen.findByText(NO_RESULTS);

        // Act: the operator clears the search.
        fireEvent.change(searchBox(), { target: { value: '' } });

        // Assert
        await waitFor(() => expect(release).toBeDefined());
        expect(body()).toHaveTextContent(LOADING);
        await act(async () => release?.(answer(['Hotel del Río'])));
        await screen.findByText('Hotel del Río');
    });

    it('never says there is nothing while a failing load is retried', async () => {
        // Arrange
        mount(
            '/things?q=nada',
            (params) =>
                params.has('search')
                    ? Promise.resolve(answer([]))
                    : Promise.reject(new TypeError('Failed to fetch')),
            // The panel's own client: the retries are its default, not the list's.
            createAdminQueryClient()
        );
        await screen.findByText(NO_RESULTS);
        const shown = new Set<string>();
        const observer = new MutationObserver(() =>
            shown.add(document.querySelector('tbody')?.textContent ?? '')
        );
        observer.observe(document.body, { childList: true, subtree: true, characterData: true });

        // Act
        fireEvent.change(searchBox(), { target: { value: '' } });
        await screen.findByRole('alert');
        observer.disconnect();

        // Assert: loading through the first try and its two retries, then the error.
        expect(fetchApi).toHaveBeenCalledTimes(4);
        expect(shown).toContain(LOADING);
        expect([...shown].filter((text) => text.includes(EMPTY))).toEqual([]);
    });
});

describe('while the next page loads', () => {
    it('makes only the rows inert: headers and pagination keep the focus', async () => {
        // Arrange
        mount('/things', (params) =>
            params.get('page') === '1' ? Promise.resolve(answer(['Uno'], 100)) : pending()
        );
        await screen.findByText('Uno');
        const button = next();
        button.focus();

        // Act
        fireEvent.click(button);

        // Assert
        await waitFor(() => expect(body()).toHaveAttribute('inert'));
        expect(body()).toHaveAttribute('aria-busy', 'true');
        expect(screen.getByText('Uno').closest('[inert]')).toBe(body());
        expect(next().closest('[inert]')).toBeNull();
        expect(
            screen.getByRole('button', { name: 'ui.accessibility.sortColumn' }).closest('[inert]')
        ).toBeNull();
        expect(next()).toBe(button);
        expect(button).toHaveFocus();
    });

    it('two quick clicks on next ask for pages 2 and 3, once each', async () => {
        // Arrange: page 2 answers last, after page 3.
        const release = new Map<string, () => void>();
        const history = mount('/things', (params) => {
            const page = params.get('page') ?? '';
            if (page === '1') return Promise.resolve(answer(['Fila 1'], 100));
            return new Promise((resolve) => {
                release.set(page, () => resolve(answer([`Fila ${page}`], 100)));
            });
        });
        await screen.findByText('Fila 1');

        // Act: the second click lands while page 2 is still loading.
        fireEvent.click(next());
        await waitFor(() => expect(release.has('2')).toBe(true));
        fireEvent.click(next());
        await waitFor(() => expect(release.has('3')).toBe(true));
        await act(async () => release.get('3')?.());
        await screen.findByText('Fila 3');
        await act(async () => release.get('2')?.());

        // Assert
        expect(requestedPages()).toEqual(['1', '2', '3']);
        expect(history.location.search).toContain('page=3');
        expect(body()).toHaveTextContent('Fila 3');
        expect(body()).not.toHaveAttribute('inert');
    });

    it('two clicks before the address changes skip no page', async () => {
        const history = mount('/things', (params) =>
            Promise.resolve(answer([`Fila ${params.get('page')}`], 100))
        );
        await screen.findByText('Fila 1');

        act(() => {
            next().click();
            next().click();
        });

        await screen.findByText('Fila 2');
        expect(requestedPages()).toEqual(['1', '2']);
        expect(history.location.search).toContain('page=2');
        expect(history.length).toBe(2);
    });

    it('does not offer a next page of other filters', async () => {
        // Arrange: ten pages; the search answer is still unknown.
        mount('/things', (params) =>
            params.has('search') ? pending() : Promise.resolve(answer(['Uno'], 100))
        );
        await screen.findByText('Uno');
        expect(next()).toBeEnabled();

        // Act
        fireEvent.change(searchBox(), { target: { value: 'algo' } });

        // Assert: the old rows stay, dimmed; their page count does not.
        await waitFor(() => expect(body()).toHaveAttribute('inert'));
        expect(body()).toHaveTextContent('Uno');
        expect(next()).toBeDisabled();
    });
});
