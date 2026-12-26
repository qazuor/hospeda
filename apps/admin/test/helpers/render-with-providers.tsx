import { QueryClientProvider } from '@tanstack/react-query';
import { type RenderOptions, render } from '@testing-library/react';
import type { ReactNode } from 'react';
import { ToastProvider } from '@/components/ui/ToastProvider';
import { createTestQueryClient } from './create-test-query-client';

interface WrapperProps {
    readonly children: ReactNode;
}

/**
 * Renders a component wrapped in QueryClientProvider and ToastProvider.
 * Returns the render result plus the queryClient instance for test assertions.
 *
 * The ToastProvider mounts sonner's `<Toaster />`, whose toast list is global: an
 * error toast stays until dismissed, so a later test in the file still sees it.
 */
export function renderWithProviders(
    ui: React.ReactElement,
    options?: Omit<RenderOptions, 'wrapper'>
) {
    const queryClient = createTestQueryClient();

    function Wrapper({ children }: WrapperProps) {
        return (
            <QueryClientProvider client={queryClient}>
                <ToastProvider>{children}</ToastProvider>
            </QueryClientProvider>
        );
    }

    return {
        ...render(ui, { wrapper: Wrapper, ...options }),
        queryClient
    };
}
