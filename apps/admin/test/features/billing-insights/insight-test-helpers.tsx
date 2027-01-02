import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
    type AnyRoute,
    createMemoryHistory,
    createRootRoute,
    createRoute,
    createRouter,
    RouterProvider
} from '@tanstack/react-router';
import { render } from '@testing-library/react';
import { ToastProvider } from '@/components/ui/ToastProvider';

/** A customer returned directly within the insights rows. */
export const customer = {
    id: 'be7aa24c-8e7b-4c08-93c9-748b552bd002',
    displayName: 'Ana Test',
    email: 'ana@example.test',
    internal: false,
    deleted: false
};

/** Creates a response for the selected page of an insights list. */
export function pageResponse(items: readonly unknown[], total = items.length, page = 1) {
    return {
        status: 200,
        data: {
            items,
            pagination: {
                page,
                pageSize: 20,
                total,
                totalPages: Math.ceil(total / 20),
                hasNextPage: page * 20 < total,
                hasPreviousPage: page > 1
            }
        }
    };
}

/** Mounts the production route in memory with just the required linked destinations. */
export function mountInsight(route: AnyRoute, address: string) {
    const root = createRootRoute();
    const authed = createRoute({ getParentRoute: () => root, id: '_authed' });
    const list = route.update({
        getParentRoute: () => authed,
        path: address.split('?')[0],
        beforeLoad: () => {}
    } as Parameters<AnyRoute['update']>[0]);
    const siblings = [
        '/clientes/suscripciones/$subscriptionId',
        '/clientes/usuarios/$id',
        '/clientes/pagos-manuales',
        '/clientes/cobros'
    ]
        .filter((path) => path !== address.split('?')[0])
        .map((path) => createRoute({ getParentRoute: () => authed, path }));
    const history = createMemoryHistory({ initialEntries: [address] });
    const router = createRouter({
        routeTree: root.addChildren([authed.addChildren([list, ...siblings])]),
        history
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
        <QueryClientProvider client={client}>
            <ToastProvider>
                <RouterProvider router={router} />
            </ToastProvider>
        </QueryClientProvider>
    );
    return history;
}
