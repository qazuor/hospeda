import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
    createMemoryHistory,
    createRootRoute,
    createRoute,
    createRouter,
    RouterProvider
} from '@tanstack/react-router';
import { render } from '@testing-library/react';
import { ToastProvider } from '@/components/ui/ToastProvider';
import type { MailRow } from '@/features/outgoing-mail/hooks';
import { Route } from '@/routes/_authed/comunicacion/correo-saliente';

/** A real wire-shape queued mail. */
export const queuedMail: MailRow = {
    id: 'outbox:be7aa24c-8e7b-4c08-93c9-748b552bd001',
    source: 'queue',
    templateId: 'welcome',
    templateName: 'Bienvenida',
    recipient: 'ana@example.test',
    recipientUserId: null,
    subject: null,
    status: 'waiting',
    attempts: 0,
    createdAt: '2026-04-01T12:00:00Z',
    sentAt: null,
    deliveryEvent: null,
    deliveryAt: null,
    deliveryReason: null,
    errorMarker: null,
    resendable: false,
    resendBlockedReason: 'still_queued',
    resentFromId: null
};

/** Mounts the real route on an isolated history with stub auth. */
export function mountMail({ search = '' }: { readonly search?: string } = {}) {
    const root = createRootRoute();
    const authed = createRoute({ getParentRoute: () => root, id: '_authed' });
    const list = Route.update({
        getParentRoute: () => authed,
        path: '/comunicacion/correo-saliente',
        beforeLoad: () => {}
    } as Parameters<typeof Route.update>[0]);
    const preview = createRoute({
        getParentRoute: () => authed,
        path: '/comunicacion/vista-previa'
    });
    const history = createMemoryHistory({
        initialEntries: [`/comunicacion/correo-saliente${search}`]
    });
    const router = createRouter({
        routeTree: root.addChildren([authed.addChildren([list, preview])]),
        history
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const view = render(
        <QueryClientProvider client={client}>
            <ToastProvider>
                <RouterProvider router={router as never} />
            </ToastProvider>
        </QueryClientProvider>
    );
    return { history, ...view };
}

/** Response for a page of mail. */
export function mailPage({
    rows = [],
    page = 1,
    total = rows.length
}: {
    readonly rows?: readonly MailRow[];
    readonly page?: number;
    readonly total?: number;
} = {}) {
    return {
        status: 200,
        data: {
            items: rows,
            pagination: {
                page,
                pageSize: 25,
                total,
                totalPages: Math.ceil(total / 25),
                hasNextPage: page * 25 < total,
                hasPreviousPage: page > 1
            }
        }
    };
}
