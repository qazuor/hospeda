/**
 * @file ProviderContactStatsPanel.test.tsx
 * @description HOS-920 (delivered by HOS-2187): the provider's «Estadísticas» tab shows
 * the total contact attempts and when counting began, with honest copy (taps, not
 * confirmed contacts) and an explicit empty state instead of a bare zero.
 */

import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ProviderContactStatsPanel } from '../../../../src/components/host/host-trades/ProviderContactStatsPanel';

describe('ProviderContactStatsPanel', () => {
    it('shows the total, the measurement start and the "taps, not contacts" note', () => {
        render(
            <ProviderContactStatsPanel
                locale="es"
                total={12345}
                measuredSince="2026-12-02T12:00:00.000Z"
            />
        );

        expect(screen.getByText('intentos de contacto')).toBeInTheDocument();
        expect(screen.getByText(/12\.345|12,345/)).toBeInTheDocument();
        expect(screen.getByText(/No asegura que se haya comunicado/)).toBeInTheDocument();
        expect(screen.getByText(/Medimos desde el/)).toBeInTheDocument();
    });

    it('says nobody has tapped yet instead of implying a measured period when there is no start', () => {
        render(
            <ProviderContactStatsPanel
                locale="es"
                total={0}
                measuredSince={null}
            />
        );

        expect(screen.getByText(/Todavía nadie tocó tu contacto/)).toBeInTheDocument();
        expect(screen.queryByText(/Medimos desde el/)).not.toBeInTheDocument();
    });
});
