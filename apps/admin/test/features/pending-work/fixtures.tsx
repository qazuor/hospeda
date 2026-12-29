import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
    createMemoryHistory,
    createRootRoute,
    createRouter,
    RouterProvider
} from '@tanstack/react-router';
import { render } from '@testing-library/react';
import { vi } from 'vitest';
import { PendingWorkTable } from '@/features/pending-work/components/PendingWorkTable';

export function pendingResponse({ queues }: { readonly queues: readonly unknown[] }) {
    return Response.json({ success: true, data: { queues, generatedAt: '2026-01-02T03:15:00Z' } });
}

export function renderPendingWork() {
    vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    vi.stubEnv('VITE_API_URL', 'http://api.test');
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const router = createRouter({
        routeTree: createRootRoute({ component: PendingWorkTable }),
        history: createMemoryHistory({ initialEntries: ['/'] })
    });
    return render(
        <QueryClientProvider client={queryClient}>
            <RouterProvider router={router} />
        </QueryClientProvider>
    );
}
