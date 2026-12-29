import { fireEvent, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { pendingResponse, renderPendingWork } from './fixtures';

vi.unmock('@tanstack/react-router');
vi.unmock('@/hooks/use-translations');

afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
});

describe('PendingWorkTable', () => {
    it('shows name, count, age and a filtered link for each actionable queue', async () => {
        vi.stubGlobal(
            'fetch',
            vi.fn().mockResolvedValue(
                pendingResponse({
                    queues: [
                        {
                            key: 'destinationModeration',
                            status: 'ok',
                            count: 3,
                            oldestAt: '2026-01-02T02:45:00Z'
                        },
                        { key: 'postModeration', status: 'ok', count: 2, oldestAt: null }
                    ]
                })
            )
        );
        renderPendingWork();

        const group = await screen.findByRole('region', { name: 'Lo demás' });
        const rows = within(group).getAllByRole('row');
        expect(rows).toHaveLength(3);
        expect(within(rows[1]!).getByRole('rowheader')).toHaveTextContent('Destinos para moderar');
        expect(within(rows[1]!).getByRole('cell', { name: '3' })).toBeVisible();
        expect(within(rows[1]!).getByText('hace 30 minutos')).toHaveAttribute(
            'title',
            expect.stringContaining('23:45:00')
        );
        expect(
            within(rows[1]!).getByRole('link', { name: 'Ver: Destinos para moderar' })
        ).toHaveAttribute('href', '/catalogo/destinos?moderationState=PENDING');
        expect(within(rows[2]!).getByText('sin antigüedad')).toBeVisible();
    });

    it('shows unavailable rows separately from zero and offers to open them', async () => {
        vi.stubGlobal(
            'fetch',
            vi.fn().mockResolvedValue(
                pendingResponse({
                    queues: [
                        {
                            key: 'destinationModeration',
                            status: 'unavailable',
                            count: null,
                            oldestAt: null
                        },
                        { key: 'postModeration', status: 'ok', count: 2, oldestAt: null }
                    ]
                })
            )
        );
        renderPendingWork();

        expect(
            await screen.findByText('Al menos 2. Hay 1 cola que no pudimos leer.')
        ).toBeVisible();
        expect(screen.getByRole('cell', { name: 'sin datos' })).toBeVisible();
        expect(
            screen.getByRole('link', { name: 'Abrir igual: Destinos para moderar' })
        ).toHaveAttribute('href', '/catalogo/destinos?moderationState=PENDING');
        expect(screen.queryByText('Al día')).not.toBeInTheDocument();
    });

    it('puts zero-count queues last in a closed disclosure', async () => {
        vi.stubGlobal(
            'fetch',
            vi.fn().mockResolvedValue(
                pendingResponse({
                    queues: [
                        { key: 'destinationModeration', status: 'ok', count: 0, oldestAt: null },
                        { key: 'postModeration', status: 'ok', count: 2, oldestAt: null }
                    ]
                })
            )
        );
        renderPendingWork();

        const clear = await screen.findByText('Al día');
        const group = screen.getByRole('region', { name: 'Lo demás' });
        const disclosure = clear.closest('details');
        expect(disclosure).not.toHaveAttribute('open');
        expect(group.nextElementSibling).toBe(disclosure);
        expect(
            within(disclosure as HTMLElement).getByText('Destinos para moderar')
        ).toBeInTheDocument();
    });

    it('shows the empty message when all queues are zero', async () => {
        vi.stubGlobal(
            'fetch',
            vi.fn().mockResolvedValue(
                pendingResponse({
                    queues: [
                        { key: 'destinationModeration', status: 'ok', count: 0, oldestAt: null }
                    ]
                })
            )
        );
        renderPendingWork();

        expect(await screen.findByText('No hay nada pendiente')).toBeVisible();
        expect(screen.getByText('Al día')).toBeVisible();
    });

    it('shows an incomplete total instead of an empty inbox when all queues are unreadable', async () => {
        vi.stubGlobal(
            'fetch',
            vi.fn().mockResolvedValue(
                pendingResponse({
                    queues: [
                        {
                            key: 'destinationModeration',
                            status: 'unavailable',
                            count: null,
                            oldestAt: null
                        },
                        {
                            key: 'postModeration',
                            status: 'unavailable',
                            count: null,
                            oldestAt: null
                        }
                    ]
                })
            )
        );
        renderPendingWork();

        expect(
            await screen.findByText('Al menos 0. Hay 2 colas que no pudimos leer.')
        ).toBeVisible();
        expect(screen.queryByText('No hay nada pendiente')).not.toBeInTheDocument();
        expect(screen.queryByText('Al día')).not.toBeInTheDocument();
    });

    it('offers retry after a total failure and renders the recovered response', async () => {
        const request = vi
            .fn()
            .mockResolvedValueOnce(new Response(null, { status: 503 }))
            .mockResolvedValueOnce(pendingResponse({ queues: [] }));
        vi.stubGlobal('fetch', request);
        renderPendingWork();

        expect(await screen.findByRole('alert')).toHaveTextContent(
            'No pudimos cargar los pendientes'
        );
        expect(screen.queryByText('No hay nada pendiente')).not.toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
        expect(await screen.findByText('No hay nada pendiente')).toBeVisible();
        expect(request).toHaveBeenCalledTimes(2);
    });
});
