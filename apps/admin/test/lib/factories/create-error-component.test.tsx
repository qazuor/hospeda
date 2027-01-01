/**
 * The error screen of a page (HOS-3921, AC-F1-6.8), on a real router and the client of the panel.
 */

import { QueryClientProvider, useQuery } from '@tanstack/react-query';
import {
    createMemoryHistory,
    createRootRoute,
    createRoute,
    createRouter,
    Outlet,
    RouterProvider
} from '@tanstack/react-router';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EntityPageBase } from '@/components/entity-pages/EntityPageBase';
import { createAdminQueryClient } from '@/lib/api/query-client';
import { ApiError } from '@/lib/errors';
import { createErrorComponent, RouteComponents } from '@/lib/factories';
import { SENTRY_ENV, sentEvents, startSentry } from '../../helpers/sent-sentry-events';

vi.mock('@tanstack/react-router', async (importOriginal) => importOriginal());
vi.mock('@/hooks/use-translations', async (importOriginal) => importOriginal());
vi.mock('@/env', () => ({ env: SENTRY_ENV }));
vi.mock('@sentry/react', async (importOriginal) => {
    const { keepSentEvents } = await import('../../helpers/sent-sentry-events');
    return keepSentEvents(importOriginal);
});

const load = vi.fn<() => Promise<string>>();
const NOT_FOUND = 'No encontramos esta ficha. Puede que la hayan borrado.';

const apiError = (status: number) =>
    new ApiError('Raw server text', { status, method: 'GET', url: '/api/v1/admin/events/1' });

/** A page that throws the error of its query, as `EntityPageBase` does. */
function QueryPage() {
    const { data, error } = useQuery({ queryKey: ['record'], queryFn: load });
    if (error) throw error;
    return <p>{data ?? 'loading'}</p>;
}

function renderPage({
    page = QueryPage,
    client = createAdminQueryClient()
}: {
    readonly page?: () => React.ReactNode;
    readonly client?: ReturnType<typeof createAdminQueryClient>;
} = {}) {
    const root = createRootRoute({ component: Outlet });
    const record = createRoute({
        getParentRoute: () => root,
        path: '/',
        component: page,
        errorComponent: createErrorComponent('Event')
    });
    const router = createRouter({
        routeTree: root.addChildren([record]),
        history: createMemoryHistory({ initialEntries: ['/'] })
    });
    const invalidate = vi.spyOn(router, 'invalidate');
    render(
        <QueryClientProvider client={client}>
            <RouterProvider router={router} />
        </QueryClientProvider>
    );
    return { invalidate, client };
}

const retryButton = () => screen.queryByRole('button', { name: 'Reintentar' });

/** The events so far, once a later one arrived. */
async function sentBefore(): Promise<number> {
    const { reportError } = await import('@/lib/errors');
    reportError({ error: new Error('last one') });
    await waitFor(() => expect(sentEvents.at(-1)?.exception?.values?.[0]?.value).toBe('last one'));
    return sentEvents.length - 1;
}

beforeEach(async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.stubGlobal('scrollTo', vi.fn());
    load.mockReset();
    await startSentry();
});

describe('createErrorComponent', () => {
    it('should explain a failure of ours in Spanish and report it once', async () => {
        load.mockRejectedValue(apiError(500));
        renderPage();

        const alert = await screen.findByRole('alert');
        expect(alert).toHaveTextContent('Error al cargar la página');
        expect(alert).toHaveTextContent('Algo falló de nuestro lado. Ya quedó registrado.');
        expect(alert).not.toHaveTextContent('Raw server text');
        expect(screen.getByRole('button', { name: 'Volver' })).toBeInTheDocument();
        // The query client reported it before the screen caught it.
        expect(await sentBefore()).toBe(1);
    });

    it('should report once a bug of the page, with the name of the page', async () => {
        renderPage({
            page: () => {
                throw new TypeError('x is undefined');
            }
        });
        expect(await screen.findByRole('alert')).toHaveTextContent('Ocurrió un error inesperado.');
        expect(await sentBefore()).toBe(1);
        expect(sentEvents[0]?.extra?.source).toBe('Event');
    });

    it('should load the page when the retry works', async () => {
        load.mockRejectedValueOnce(apiError(500)).mockResolvedValue('the record');
        const { invalidate } = renderPage();

        await screen.findByRole('alert');
        fireEvent.click(retryButton() as HTMLElement);

        expect(await screen.findByText('the record')).toBeInTheDocument();
        expect(invalidate).toHaveBeenCalledOnce();
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('should also retry when a refresh failed over data already loaded', async () => {
        load.mockResolvedValueOnce('old').mockRejectedValueOnce(apiError(500));
        load.mockResolvedValue('new');
        const { client } = renderPage();
        await screen.findByText('old');
        void client.refetchQueries({ queryKey: ['record'] });

        await screen.findByRole('alert');
        fireEvent.click(retryButton() as HTMLElement);
        expect(await screen.findByText('new')).toBeInTheDocument();
    });

    it('should say a record is gone, without a retry nor a report', async () => {
        load.mockRejectedValue(apiError(404));
        renderPage();

        expect(await screen.findByRole('alert')).toHaveTextContent(NOT_FOUND);
        expect(retryButton()).not.toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Volver' })).toBeInTheDocument();
        expect(await sentBefore()).toBe(0);
    });

    it('should not report a refusal of the API', async () => {
        load.mockRejectedValue(apiError(403));
        renderPage();
        expect(await screen.findByRole('alert')).toHaveTextContent('No tenés permiso');
        expect(retryButton()).toBeInTheDocument();
        expect(await sentBefore()).toBe(0);
    });

    it('should use the same screen for the unnamed component', async () => {
        load.mockRejectedValue(apiError(404));
        const Screen = RouteComponents.Error;
        renderPage({
            page: () => (
                <Screen
                    error={apiError(404)}
                    reset={() => undefined}
                />
            )
        });
        expect(await screen.findByRole('alert')).toHaveTextContent(NOT_FOUND);
    });
});

describe('EntityPageBase without a record to show', () => {
    const page = (state: { readonly entity?: object; readonly canView: boolean }) => () => (
        <EntityPageBase
            entityType="event"
            entityId="1"
            entityData={{
                mode: 'view',
                setMode: () => undefined,
                switchToView: () => undefined,
                switchToEdit: () => undefined,
                isLoading: false,
                error: null,
                canEdit: false,
                userPermissions: [],
                goToList: () => undefined,
                goToView: () => undefined,
                goToEdit: () => undefined,
                updateMutation: { mutateAsync: async () => undefined, isLoading: false },
                entityConfig: { viewSections: [], editSections: [] },
                entity: undefined,
                ...state
            }}
        >
            <p>content</p>
        </EntityPageBase>
    );

    it('should say the record is gone', async () => {
        renderPage({ page: page({ canView: true }) });
        expect(await screen.findByRole('alert')).toHaveTextContent(NOT_FOUND);
        expect(await sentBefore()).toBe(0);
    });

    it('should say the person has no permission', async () => {
        renderPage({ page: page({ entity: { id: '1' }, canView: false }) });
        expect(await screen.findByRole('alert')).toHaveTextContent('No tenés permiso');
        expect(await sentBefore()).toBe(0);
    });
});
