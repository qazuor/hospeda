import { screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { adminLogger } from '@/utils/logger';
import { pendingResponse, renderPendingWork } from './fixtures';

vi.unmock('@tanstack/react-router');
vi.unmock('@/hooks/use-translations');

afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
});

describe('usePendingWork through the API client', () => {
    it('renders both supported queues and only their lower bound; logs the new key', async () => {
        const warn = vi.spyOn(adminLogger, 'warn').mockImplementation(() => {});
        const request = vi.fn().mockResolvedValue(
            pendingResponse({
                queues: [
                    { key: 'destinationModeration', status: 'ok', count: 2, oldestAt: null },
                    { key: 'futureQueue', status: 'ok', count: 100, oldestAt: null },
                    { key: 'eventModeration', status: 'ok', count: 3, oldestAt: null }
                ]
            })
        );
        vi.stubGlobal('fetch', request);
        renderPendingWork();

        expect(
            await screen.findByText('Al menos 5. Hay 1 cola que no pudimos leer.')
        ).toBeVisible();
        expect(screen.getAllByRole('rowheader').map((cell) => cell.textContent)).toEqual([
            'Destinos para moderar',
            'Eventos para moderar'
        ]);
        expect(request).toHaveBeenCalledWith(
            'http://api.test/api/v1/admin/pending-work',
            expect.objectContaining({ method: 'GET' })
        );
        expect(warn).toHaveBeenCalledWith('Unknown pending work queue', { key: 'futureQueue' });
    });

    it('shows a page error for a malformed known row instead of partial data or zeros', async () => {
        vi.stubGlobal(
            'fetch',
            vi.fn().mockResolvedValue(
                pendingResponse({
                    queues: [
                        { key: 'destinationModeration', status: 'ok', count: 2, oldestAt: null },
                        { key: 'eventModeration', status: 'ok', count: '3', oldestAt: null }
                    ]
                })
            )
        );
        renderPendingWork();

        expect(await screen.findByRole('alert')).toHaveTextContent(
            'No pudimos cargar los pendientes'
        );
        expect(screen.queryByRole('table')).not.toBeInTheDocument();
        expect(screen.queryByText('No hay nada pendiente')).not.toBeInTheDocument();
    });
});
