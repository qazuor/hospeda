/**
 * @file ActAsBar.test.tsx
 * @description The fixed notice of a stay in a customer's account (HOS-354, AC-12).
 */

import { readFileSync } from 'node:fs';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ActAsBar } from '@/components/shared/act-as/ActAsBar.client';
import { ActAsBlocked } from '@/components/shared/act-as/ActAsBlocked.client';
import { ACT_AS_MARKER_KEY } from '@/lib/act-as/act-as-state';
import type { AuthMeSnapshot } from '@/lib/auth-cache';

const { fetchAuthMe, leaveAccount } = vi.hoisted(() => ({
    fetchAuthMe: vi.fn(),
    leaveAccount: vi.fn()
}));

vi.mock('@/lib/auth-cache', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@/lib/auth-cache')>()),
    fetchAuthMe
}));
vi.mock('@/lib/act-as/act-as-actions', () => ({ leaveAccount }));

const snapshot = (over: Partial<AuthMeSnapshot> = {}): AuthMeSnapshot => ({
    isAuthenticated: true,
    user: { id: 'c1', name: 'Ana Cliente', email: 'ana@example.com' },
    permissions: [],
    roles: [],
    cachedAt: Date.now(),
    ...over
});
const inside = (minutes = 42) =>
    snapshot({
        actingAs: {
            name: 'Ana Cliente',
            email: 'ana@example.com',
            expiresAt: new Date(Date.now() + minutes * 60_000 - 1000).toISOString()
        }
    });
const root = document.documentElement;

describe('ActAsBar', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        sessionStorage.clear();
        localStorage.clear();
        leaveAccount.mockResolvedValue(null);
    });
    afterEach(() => {
        root.removeAttribute('data-act-as-bar');
        root.removeAttribute('data-acting-as');
        vi.useRealTimers();
    });

    // Static check only: it does not prove the name is visually complete.
    it('never truncates the name of the account holder', () => {
        const css = readFileSync('src/components/shared/act-as/ActAsBar.module.css', 'utf8');
        const rule = css.match(/\n\.name \{([^}]*)\}/)?.[1] ?? '';
        expect(rule).toContain('overflow-wrap: anywhere;');
        expect(rule).not.toMatch(/nowrap|ellipsis|overflow: hidden/);
    });

    it('renders nothing for an ordinary session', async () => {
        fetchAuthMe.mockResolvedValue(snapshot());
        const { container } = render(<ActAsBar locale="es" />);
        await waitFor(() => expect(fetchAuthMe).toHaveBeenCalled());

        expect(container).toBeEmptyDOMElement();
        expect(root.hasAttribute('data-act-as-bar')).toBe(false);
    });

    it('says whose account it is, how long is left, and cannot be closed', async () => {
        fetchAuthMe.mockResolvedValue(inside());
        render(<ActAsBar locale="es" />);

        expect(await screen.findByText('Estás en la cuenta de Ana Cliente')).toBeInTheDocument();
        expect(screen.getByText('Quedan 42 minutos')).toBeInTheDocument();
        expect(screen.getAllByRole('button').map((button) => button.textContent)).toEqual([
            'Salir'
        ]);
        // An effect marks the page, and it can run after the text is painted.
        await waitFor(() => {
            expect(root.hasAttribute('data-act-as-bar')).toBe(true);
            expect(root.hasAttribute('data-acting-as')).toBe(true);
        });
    });

    it('leaves the account, and says so when it could not', async () => {
        fetchAuthMe.mockResolvedValue(inside());
        leaveAccount.mockResolvedValueOnce({ status: 500, message: 'x' });
        const user = userEvent.setup({ delay: null });
        render(<ActAsBar locale="es" />);

        await user.click(await screen.findByRole('button', { name: 'Salir' }));
        expect(await screen.findByRole('alert')).toHaveTextContent('No pudimos salir');

        await user.click(screen.getByRole('button', { name: 'Salir' }));
        expect(leaveAccount).toHaveBeenCalledTimes(2);
        expect(leaveAccount).toHaveBeenLastCalledWith({ locale: 'es' });
    });

    it('offers the way back once the stay ended', async () => {
        fetchAuthMe.mockResolvedValue(
            snapshot({ isAuthenticated: false, user: null, canReturnToOwnAccount: true })
        );
        render(<ActAsBar locale="es" />);

        expect(await screen.findByRole('button', { name: 'Volver a mi cuenta' })).toBeEnabled();
        expect(screen.getByText('Ya no estás en la cuenta del cliente.')).toBeInTheDocument();
    });

    it('asks the server again when the hour is over', async () => {
        vi.useFakeTimers({ shouldAdvanceTime: true });
        fetchAuthMe
            .mockResolvedValueOnce(inside(1))
            .mockResolvedValue(
                snapshot({ isAuthenticated: false, user: null, canReturnToOwnAccount: true })
            );
        render(<ActAsBar locale="es" />);
        await screen.findByText('Queda 1 minuto');
        // The countdown starts in an effect of the same render that marks the page.
        await waitFor(() => expect(root.hasAttribute('data-act-as-bar')).toBe(true));

        await act(async () => {
            await vi.advanceTimersByTimeAsync(75_000);
        });

        expect(
            await screen.findByRole('button', { name: 'Volver a mi cuenta' })
        ).toBeInTheDocument();
    });

    it('reloads a tab that still shows the previous account', async () => {
        const reload = vi.fn();
        vi.stubGlobal('location', { ...window.location, reload });
        fetchAuthMe.mockResolvedValue(snapshot());
        render(<ActAsBar locale="es" />);
        await waitFor(() => expect(fetchAuthMe).toHaveBeenCalled());

        // Another tab entered an account.
        localStorage.setItem(ACT_AS_MARKER_KEY, '123');
        window.dispatchEvent(new Event('focus'));
        window.dispatchEvent(new Event('focus'));

        expect(reload).toHaveBeenCalledTimes(1);
        vi.unstubAllGlobals();
    });
});

describe('ActAsBlocked', () => {
    afterEach(() => root.removeAttribute('data-acting-as'));

    const blocked = (
        <ActAsBlocked locale="es">
            <button type="button">Eliminar</button>
        </ActAsBlocked>
    );

    it('leaves the control alone for its owner', () => {
        render(blocked);
        expect(screen.getByRole('button', { name: 'Eliminar' })).toBeEnabled();
    });

    it('disables the control inside the account and says why', () => {
        root.setAttribute('data-acting-as', '');
        render(blocked);
        expect(screen.getByRole('button', { name: 'Eliminar' })).toBeDisabled();
        expect(screen.getByText('Sólo el cliente puede hacer esto.')).toBeInTheDocument();
    });
});
