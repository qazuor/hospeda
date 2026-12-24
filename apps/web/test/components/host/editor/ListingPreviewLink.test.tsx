/**
 * @file ListingPreviewLink.test.tsx
 * @description The «Copiar link de vista previa» block of the listing hub (HOS-354).
 */

import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ListingPreviewLink } from '@/components/host/editor/ListingPreviewLink.client';

const { status, issue, revoke } = vi.hoisted(() => ({
    status: vi.fn(),
    issue: vi.fn(),
    revoke: vi.fn()
}));

vi.mock('@/lib/api/endpoints-listing-preview', () => ({
    listingPreviewLinkApi: { status, issue, revoke }
}));

const REF = { vertical: 'venue', id: 'listing-1' };
const EXPIRES = '2027-01-07T12:00:00.000Z';
const INACTIVE = { ok: true, data: { active: false, expiresAt: null } };
const ACTIVE = { ok: true, data: { active: true, expiresAt: EXPIRES } };
const ISSUED = { ok: true, data: { token: 'TOKEN', slug: 'mi-bar', expiresAt: EXPIRES } };
const FAILED = { ok: false, error: { status: 500, message: 'x' } };
const LINK = `${window.location.origin}/es/comer-y-salir/mi-bar/preview/?t=TOKEN`;

const setup = () => {
    const user = userEvent.setup({ delay: null });
    const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined);
    render(
        <ListingPreviewLink
            listingId="listing-1"
            vertical="venue"
            locale="es"
        />
    );
    return { user, writeText };
};

describe('ListingPreviewLink', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        status.mockResolvedValue(INACTIVE);
        issue.mockResolvedValue(ISSUED);
        revoke.mockResolvedValue({ ok: true, data: { revoked: true } });
    });
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('creates the link and copies it in one click', async () => {
        const { user, writeText } = setup();

        await user.click(screen.getByRole('button', { name: 'Copiar link de vista previa' }));

        expect(await screen.findByDisplayValue(LINK)).toBeInTheDocument();
        expect(issue).toHaveBeenCalledWith(REF);
        expect(writeText).toHaveBeenCalledWith(LINK);
        expect(await screen.findByText(/Link copiado/)).toBeInTheDocument();
    });

    it('leaves the link on screen when the clipboard is refused', async () => {
        const { user, writeText } = setup();
        writeText.mockRejectedValue(new Error('denied'));

        await user.click(screen.getByRole('button', { name: 'Copiar link de vista previa' }));

        expect(await screen.findByDisplayValue(LINK)).toBeInTheDocument();
        expect(await screen.findByText(/Copiá este link/)).toBeInTheDocument();
    });

    it('warns that a new link voids the live one, which it cannot show', async () => {
        status.mockResolvedValue(ACTIVE);
        setup();

        expect(await screen.findByText(/el anterior deja de funcionar/)).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Crear un link nuevo' })).toBeInTheDocument();
        expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    });

    it('revokes the link and stops showing it', async () => {
        const { user } = setup();
        await user.click(screen.getByRole('button', { name: 'Copiar link de vista previa' }));

        await user.click(await screen.findByRole('button', { name: 'Anular link' }));

        expect(revoke).toHaveBeenCalledWith(REF);
        expect(await screen.findByText(/Link anulado/)).toBeInTheDocument();
        expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    });

    it('says so when the API fails, and shows no link', async () => {
        issue.mockResolvedValue(FAILED);
        const { user } = setup();

        await user.click(screen.getByRole('button', { name: 'Copiar link de vista previa' }));

        expect(await screen.findByText(/No pudimos completar la acción/)).toBeInTheDocument();
        expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    });
});
