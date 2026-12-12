/**
 * @file CalendarExportSection.test.tsx
 * @description Tests for the owner iCal export block (HOS-2588).
 *
 * Covers:
 * - No active link: only "Generate link" shows, and issuing reveals the URL once.
 * - The status read never supplies the URL; a reload (remount) never shows it.
 * - Copy writes the URL to the clipboard and falls back to selecting it.
 * - Regeneration asks for confirmation first; cancelling calls nothing.
 * - Confirming regeneration issues a new URL; revoke deactivates and hides the URL.
 * - API failures surface a message instead of a URL.
 */

import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CalendarExportSection } from '@/components/host/editor/CalendarExportSection.client';

const { mockStatus, mockIssue, mockRevoke } = vi.hoisted(() => ({
    mockStatus: vi.fn(),
    mockIssue: vi.fn(),
    mockRevoke: vi.fn()
}));

vi.mock('@/lib/i18n', () => ({
    createTranslations: () => ({
        t: (key: string, fallback?: string) => fallback ?? key
    })
}));

vi.mock('@/components/host/editor/CalendarExportSection.module.css', () => ({
    default: new Proxy({} as Record<string, string>, { get: (_t, prop) => String(prop) })
}));

vi.mock('@/lib/format-utils', () => ({
    formatDate: () => '6 de diciembre de 2026'
}));

vi.mock('@/lib/api/endpoints-protected', () => ({
    accommodationCalendarExportApi: {
        status: mockStatus,
        issue: mockIssue,
        revoke: mockRevoke
    }
}));

const ACC_ID = 'acc-uuid-123';
const URL_ONE = 'https://api.example.com/api/v1/public/calendar-exports/AAAA.ics';
const URL_TWO = 'https://api.example.com/api/v1/public/calendar-exports/BBBB.ics';
const AT = '2026-12-06T10:00:00.000Z';

const inactive = { ok: true as const, data: { active: false, issuedAt: null, rotatedAt: null } };
const active = { ok: true as const, data: { active: true, issuedAt: AT, rotatedAt: AT } };
const issued = (url: string) => ({
    ok: true as const,
    data: { url, issuedAt: AT, rotatedAt: AT }
});

const renderSection = () =>
    render(
        <CalendarExportSection
            locale="es"
            accommodationId={ACC_ID}
        />
    );

describe('CalendarExportSection', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('offers to generate a link when none is active and reveals the URL once issued', async () => {
        mockStatus.mockResolvedValue(inactive);
        mockIssue.mockResolvedValue(issued(URL_ONE));
        const user = userEvent.setup({ delay: null });
        renderSection();

        expect(await screen.findByText('Sin link activo')).toBeInTheDocument();
        expect(screen.queryByDisplayValue(URL_ONE)).not.toBeInTheDocument();

        await user.click(screen.getByRole('button', { name: 'Generar link' }));

        expect(await screen.findByDisplayValue(URL_ONE)).toBeInTheDocument();
        expect(mockIssue).toHaveBeenCalledWith({ id: ACC_ID });
        expect(screen.getByText('Link activo', { exact: false })).toBeInTheDocument();
        expect(screen.getByText(/no lo vamos a mostrar de nuevo/)).toBeInTheDocument();
    });

    it('never shows the URL of an already active link: the status read does not carry it', async () => {
        mockStatus.mockResolvedValue(active);
        renderSection();

        expect(await screen.findByText('Link activo', { exact: false })).toBeInTheDocument();
        expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Generar link nuevo' })).toBeInTheDocument();
    });

    it('copies the URL to the clipboard', async () => {
        mockStatus.mockResolvedValue(inactive);
        mockIssue.mockResolvedValue(issued(URL_ONE));
        const user = userEvent.setup({ delay: null });
        const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined);
        renderSection();

        await user.click(await screen.findByRole('button', { name: 'Generar link' }));
        await user.click(await screen.findByRole('button', { name: 'Copiar link' }));

        expect(writeText).toHaveBeenCalledWith(URL_ONE);
        expect(await screen.findByText('Link copiado.')).toBeInTheDocument();
    });

    it('selects the URL for a manual copy when the clipboard is refused', async () => {
        mockStatus.mockResolvedValue(inactive);
        mockIssue.mockResolvedValue(issued(URL_ONE));
        const user = userEvent.setup({ delay: null });
        vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('denied'));
        renderSection();

        await user.click(await screen.findByRole('button', { name: 'Generar link' }));
        await user.click(await screen.findByRole('button', { name: 'Copiar link' }));

        expect(await screen.findByText(/copialo con Ctrl\+C/)).toBeInTheDocument();
    });

    it('asks for confirmation before regenerating and calls nothing when cancelled', async () => {
        mockStatus.mockResolvedValue(active);
        const user = userEvent.setup({ delay: null });
        renderSection();

        await user.click(await screen.findByRole('button', { name: 'Generar link nuevo' }));

        expect(screen.getByText(/el anterior deja de funcionar/)).toBeInTheDocument();
        expect(mockIssue).not.toHaveBeenCalled();

        await user.click(screen.getByRole('button', { name: 'Cancelar' }));

        expect(mockIssue).not.toHaveBeenCalled();
        expect(screen.getByRole('button', { name: 'Generar link nuevo' })).toBeInTheDocument();
    });

    it('regenerates after confirmation and shows the new URL', async () => {
        mockStatus.mockResolvedValue(active);
        mockIssue.mockResolvedValue(issued(URL_TWO));
        const user = userEvent.setup({ delay: null });
        renderSection();

        await user.click(await screen.findByRole('button', { name: 'Generar link nuevo' }));
        await user.click(screen.getByRole('button', { name: 'Sí, generar link nuevo' }));

        expect(await screen.findByDisplayValue(URL_TWO)).toBeInTheDocument();
        expect(mockIssue).toHaveBeenCalledTimes(1);
    });

    it('revokes the link and hides any URL', async () => {
        mockStatus.mockResolvedValue(inactive);
        mockIssue.mockResolvedValue(issued(URL_ONE));
        mockRevoke.mockResolvedValue({ ok: true, data: { revoked: true } });
        const user = userEvent.setup({ delay: null });
        renderSection();

        await user.click(await screen.findByRole('button', { name: 'Generar link' }));
        await screen.findByDisplayValue(URL_ONE);
        await user.click(screen.getByRole('button', { name: 'Desactivar link' }));

        await waitFor(() => expect(screen.queryByDisplayValue(URL_ONE)).not.toBeInTheDocument());
        expect(mockRevoke).toHaveBeenCalledWith({ id: ACC_ID });
        expect(screen.getByText('Sin link activo')).toBeInTheDocument();
        expect(screen.getByText(/dejan de actualizarse/)).toBeInTheDocument();
    });

    it('shows an error and no URL when issuing fails', async () => {
        mockStatus.mockResolvedValue(inactive);
        mockIssue.mockResolvedValue({
            ok: false,
            error: { code: 'INTERNAL_ERROR', message: 'boom', status: 500 }
        });
        const user = userEvent.setup({ delay: null });
        renderSection();

        await user.click(await screen.findByRole('button', { name: 'Generar link' }));

        expect(await screen.findByText(/No pudimos generar el link/)).toBeInTheDocument();
        expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    });

    it('explains manual-only export, platform lag and the import loop', async () => {
        mockStatus.mockResolvedValue(inactive);
        renderSection();

        expect(await screen.findByText(/fechas que bloqueaste a mano/)).toBeInTheDocument();
        expect(screen.getByText(/Airbnb: Calendario/)).toBeInTheDocument();
        expect(screen.getByText(/Booking.com: Tarifas/)).toBeInTheDocument();
        expect(screen.getByText(/Google Calendar: Otros calendarios/)).toBeInTheDocument();
        expect(screen.getByText(/varias horas/)).toBeInTheDocument();
        expect(screen.getByText(/No importes este mismo link/)).toBeInTheDocument();
    });

    it('without the entitlement shows the status and revoke but no issue or regenerate', async () => {
        mockStatus.mockResolvedValue(active);
        mockRevoke.mockResolvedValue({ ok: true, data: { revoked: true } });
        const user = userEvent.setup({ delay: null });
        render(
            <CalendarExportSection
                locale="es"
                accommodationId={ACC_ID}
                canIssue={false}
            />
        );

        expect(await screen.findByText('Link activo', { exact: false })).toBeInTheDocument();
        expect(
            screen.queryByRole('button', { name: 'Generar link nuevo' })
        ).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Generar link' })).not.toBeInTheDocument();

        await user.click(screen.getByRole('button', { name: 'Desactivar link' }));

        await waitFor(() => expect(mockRevoke).toHaveBeenCalledWith({ id: ACC_ID }));
        expect(mockIssue).not.toHaveBeenCalled();
    });

    it('without the entitlement and without a link offers nothing to issue', async () => {
        mockStatus.mockResolvedValue(inactive);
        render(
            <CalendarExportSection
                locale="es"
                accommodationId={ACC_ID}
                canIssue={false}
            />
        );

        expect(await screen.findByText('Sin link activo')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Generar link' })).not.toBeInTheDocument();
    });
});
