/**
 * @file GroupJoin.test.tsx
 * @description The "Confirmar que voy" island of /grupo/[token]/ (HOS-2277): every state it
 * can be in (ready, joining, joined, already confirmed, full, unavailable, needs sign-in),
 * and that the group name is rendered as text.
 */

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GroupJoin } from '@/components/venue/group/GroupJoin.client';
import type { GroupInvite } from '@/lib/venue-reservations/group-view';

const api = vi.hoisted(() => ({ joinGroup: vi.fn() }));
vi.mock('@/lib/venue-reservations/group-api', () => api);
vi.mock('@/components/venue/group/GroupJoin.module.css', () => ({
    default: new Proxy({}, { get: (_t, prop) => String(prop) })
}));

const TOKEN = '0123456789abcdef0123456789abcdef';
const INVITE: GroupInvite = {
    groupName: 'Despedida de Sofi',
    venueName: 'La Parrilla',
    date: '2026-12-31',
    time: '22:00:00',
    full: false
};

const assign = vi.fn();

function renderJoin(invite: GroupInvite = INVITE) {
    return render(
        <GroupJoin
            locale="es"
            token={TOKEN}
            invite={invite}
        />
    );
}

const confirm = () => fireEvent.click(screen.getByRole('button', { name: 'Confirmar que voy' }));

beforeEach(() => {
    api.joinGroup.mockReset();
    assign.mockReset();
    Object.defineProperty(window, 'location', {
        value: { assign, origin: 'http://localhost', pathname: '/', hash: '' },
        writable: true
    });
});
afterEach(() => cleanup());

describe('GroupJoin', () => {
    it('shows the group, the venue and the night, and the confirm button', () => {
        renderJoin();
        expect(screen.getByRole('heading', { name: 'Despedida de Sofi' })).toBeInTheDocument();
        expect(screen.getByText('En La Parrilla')).toBeInTheDocument();
        // The date is written the way the locale does, never as the raw `2026-12-31 22:00`.
        expect(screen.getByText(/jueves, 31 de diciembre, 22:00/)).toBeInTheDocument();
        expect(screen.queryByText(/2026-12-31/)).toBeNull();
        expect(screen.getByRole('button', { name: 'Confirmar que voy' })).toBeEnabled();
    });

    it('joins and says so, offering the way to the account', async () => {
        api.joinGroup.mockResolvedValue({ ok: true, data: { membership: { id: 'm1' } } });
        renderJoin();
        confirm();

        expect(await screen.findByText('Listo, confirmaste que vas.')).toBeInTheDocument();
        expect(api.joinGroup).toHaveBeenCalledWith({ token: TOKEN });
        expect(screen.queryByRole('button', { name: 'Confirmar que voy' })).toBeNull();
        expect(screen.getByRole('link', { name: /Ver mis reservas y grupos/ })).toHaveAttribute(
            'href',
            '/es/mi-cuenta/reservas/'
        );
    });

    it('sends an anonymous visitor to sign in and back to this very link', async () => {
        api.joinGroup.mockResolvedValue({ ok: false, error: { status: 401, message: 'no' } });
        renderJoin();
        confirm();

        await waitFor(() => expect(assign).toHaveBeenCalledTimes(1));
        const target = String(assign.mock.calls[0]?.[0]);
        expect(target).toContain('/es/auth/signin/');
        expect(decodeURIComponent(target)).toContain(`/es/grupo/${TOKEN}/`);
    });

    it.each([
        [{ status: 409, reason: 'GROUP_FULL', message: 'x' }, 'Este grupo ya está completo.'],
        [
            { status: 409, details: { reason: 'ALREADY_MEMBER' }, message: 'x' },
            'Ya confirmaste que vas a este grupo.'
        ],
        [{ status: 404, message: 'x' }, 'Este link ya no está disponible.']
    ])('answers one clear state for %j', async (error, text) => {
        api.joinGroup.mockResolvedValue({ ok: false, error });
        renderJoin();
        confirm();
        expect(await screen.findByText(text)).toBeInTheDocument();
    });

    it('starts in the full state, with no button, when the invite says it is full', () => {
        renderJoin({ ...INVITE, full: true });
        expect(screen.getByText('Este grupo ya está completo.')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Confirmar que voy' })).toBeNull();
    });

    it('lets the visitor retry after an unexpected failure', async () => {
        api.joinGroup.mockResolvedValue({ ok: false, error: { status: 500, message: 'boom' } });
        renderJoin();
        confirm();
        expect(await screen.findByRole('alert')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Confirmar que voy' })).toBeEnabled();
    });

    it('renders the group name as text, never as markup', () => {
        renderJoin({ ...INVITE, groupName: '<img src=x onerror=alert(1)>' });
        expect(screen.getByRole('heading')).toHaveTextContent('<img src=x onerror=alert(1)>');
        expect(document.querySelector('img[src="x"]')).toBeNull();
    });
});
