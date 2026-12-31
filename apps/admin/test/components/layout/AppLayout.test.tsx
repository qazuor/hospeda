/**
 * The news button of the header keeps opening the panel and each entry after the
 * old board, which had its own copy of both, was deleted (HOS-4193, AC-F6-3.8).
 * The layout, the header and the news components are real.
 */

import type { WhatsNewGetResponse } from '@repo/schemas';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppLayout } from '@/components/layout/AppLayout';

const fetchApi = vi.hoisted(() => vi.fn());

vi.mock('@/lib/api/client', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@/lib/api/client')>()),
    fetchApi
}));
vi.mock('@/lib/whats-new/render-markdown', () => ({
    renderMarkdownToHtml: (markdown: string) => `<p>${markdown}</p>`
}));
// Neighbours of the news button with data and tests of their own.
vi.mock('@/components/layout/main-menu/MainMenu', () => ({ MainMenu: () => null }));
vi.mock('@/components/layout/mobile-nav/BottomNav', () => ({ BottomNav: () => null }));
vi.mock('@/components/layout/sidebar', () => ({ Sidebar: () => null }));
vi.mock('@/components/layout/quick-create/QuickCreate', () => ({ QuickCreate: () => null }));
vi.mock('@/components/search/CommandPalette', () => ({ CommandPalette: () => null }));
vi.mock('@/features/pending-work/components/PendingWorkBell', () => ({
    PendingWorkBell: () => null
}));
vi.mock('@/features/whatsapp-spend', () => ({ WhatsAppSpendBanner: () => null }));
vi.mock('@/integrations/clerk/header-user', () => ({ HeaderUser: () => null }));
vi.mock('@/components/tour/TourAutoTrigger', () => ({ TourAutoTrigger: () => null }));

const news: WhatsNewGetResponse = {
    items: [
        {
            id: 'entry-1',
            publishedAt: '2026-12-01T00:00:00Z',
            highlight: false,
            title: 'Nueva bandeja de pendientes',
            body: 'Todo lo que espera una respuesta, junto.',
            section: 'editor',
            seen: false
        }
    ],
    unseenCount: 1
};

beforeEach(() => {
    // jsdom has none; the tour context asks for reduced motion.
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
    fetchApi.mockReset();
    fetchApi.mockImplementation(async ({ path }: { readonly path: string }) => ({
        data: { success: true, data: path.includes('/whats-new') ? news : {} },
        status: 200
    }));
});

afterEach(() => vi.unstubAllGlobals());

describe('AppLayout', () => {
    it('shows the page, and the news button opens the list and then the entry', async () => {
        render(
            <QueryClientProvider
                client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
            >
                <AppLayout>
                    <p>Contenido de la pantalla</p>
                </AppLayout>
            </QueryClientProvider>
        );
        expect(screen.getByText('Contenido de la pantalla')).toBeInTheDocument();
        expect(screen.queryByText('Nueva bandeja de pendientes')).toBeNull();

        fireEvent.click(await screen.findByRole('button', { name: /whats-new\.badge\.label/ }));
        const list = await screen.findByRole('dialog');
        fireEvent.click(within(list).getByText('Nueva bandeja de pendientes'));

        expect(
            await screen.findByText('Todo lo que espera una respuesta, junto.')
        ).toBeInTheDocument();
    });
});
