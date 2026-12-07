/**
 * @file ProviderContactStatsPanel.client.test.tsx
 * @description HOS-920 (delivered by HOS-2187): the provider's «Estadísticas» tab is a
 * client island that reads the PRIVATE total from the protected endpoint in the browser
 * (never in page frontmatter), with honest copy (taps, not confirmed contacts) and an
 * explicit empty state instead of a bare zero.
 */

import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { contactStats } = vi.hoisted(() => ({ contactStats: vi.fn() }));
vi.mock('@/lib/api/endpoints-protected', () => ({ hostTradesApi: { contactStats } }));

import { ProviderContactStatsPanel } from '../../../../src/components/host/host-trades/ProviderContactStatsPanel.client';

beforeEach(() => {
    contactStats.mockReset();
});

describe('ProviderContactStatsPanel', () => {
    it('fetches the total from the protected endpoint and shows it with the "taps, not contacts" note', async () => {
        contactStats.mockResolvedValue({
            ok: true,
            data: { total: 12345, measuredSince: '2026-12-02T12:00:00.000Z' }
        });

        render(<ProviderContactStatsPanel locale="es" />);

        expect(await screen.findByText('intentos de contacto')).toBeInTheDocument();
        expect(contactStats).toHaveBeenCalledOnce();
        expect(screen.getByText(/12\.345|12,345/)).toBeInTheDocument();
        expect(screen.getByText(/No asegura que se haya comunicado/)).toBeInTheDocument();
        expect(screen.getByText(/Medimos desde el/)).toBeInTheDocument();
    });

    it('says nobody has tapped yet when there is no measurement start', async () => {
        contactStats.mockResolvedValue({ ok: true, data: { total: 0, measuredSince: null } });

        render(<ProviderContactStatsPanel locale="es" />);

        expect(await screen.findByText(/Todavía nadie tocó tu contacto/)).toBeInTheDocument();
        expect(screen.queryByText(/Medimos desde el/)).not.toBeInTheDocument();
    });

    it('shows an error, not a zero, when the read fails or the caller is not a provider (404)', async () => {
        contactStats.mockResolvedValue({ ok: false, error: { status: 404 } });

        render(<ProviderContactStatsPanel locale="es" />);

        expect(await screen.findByRole('alert')).toHaveTextContent('No pudimos cargar');
        expect(screen.queryByText('intentos de contacto')).not.toBeInTheDocument();
    });
});
