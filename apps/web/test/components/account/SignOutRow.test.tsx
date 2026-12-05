/**
 * @file SignOutRow.test.tsx
 * @description HOS-2756 AC-23: pressing «Cerrar sesión» in Mi perfil ends the
 * session and ALWAYS lands on `/{lang}/`, even when the sign-out call fails.
 */

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SignOutRow } from '../../../src/components/account/SignOutRow.client';
import {
    PENDING_ITEMS_CACHE_KEY,
    writeCachedPendingItems
} from '../../../src/lib/pending-items-cache';

const mocks = vi.hoisted(() => ({ signOut: vi.fn() }));

vi.mock('../../../src/lib/auth-client', () => ({ signOut: () => mocks.signOut() }));
vi.mock('../../../src/lib/analytics/umami-client', () => ({ resetUser: vi.fn() }));

const originalLocation = window.location;

beforeEach(() => {
    mocks.signOut.mockReset();
    Object.defineProperty(window, 'location', {
        configurable: true,
        value: { href: 'http://localhost/es/mi-cuenta/perfil/' }
    });
});
afterEach(() => {
    Object.defineProperty(window, 'location', { configurable: true, value: originalLocation });
    sessionStorage.clear();
});

describe('SignOutRow', () => {
    it('renders a full-width «Cerrar sesión» button with an icon', () => {
        render(<SignOutRow locale="es" />);
        const button = screen.getByRole('button', { name: 'Cerrar sesión' });
        expect(button.querySelector('svg')).not.toBeNull();
    });

    it('paints the icon in the button foreground, not the duotone brand blue', () => {
        render(<SignOutRow locale="es" />);
        const icon = screen.getByRole('button', { name: 'Cerrar sesión' }).querySelector('svg');
        expect(icon).toHaveAttribute('fill', 'currentColor');
    });

    it('ends the session, clears the pending snapshot and lands on the locale home', async () => {
        mocks.signOut.mockResolvedValue(undefined);
        writeCachedPendingItems({ response: { total: 1, items: [], partial: false } });
        render(<SignOutRow locale="en" />);
        fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
        await waitFor(() => expect(window.location.href).toBe('/en/'));
        expect(mocks.signOut).toHaveBeenCalledTimes(1);
        expect(sessionStorage.getItem(PENDING_ITEMS_CACHE_KEY)).toBeNull();
    });

    it('lands home even when the sign-out call rejects', async () => {
        mocks.signOut.mockRejectedValue(new Error('network'));
        render(<SignOutRow locale="es" />);
        fireEvent.click(screen.getByRole('button', { name: 'Cerrar sesión' }));
        await waitFor(() => expect(window.location.href).toBe('/es/'));
    });

    it('ignores a second press while signing out', async () => {
        mocks.signOut.mockImplementation(() => new Promise(() => {}));
        render(<SignOutRow locale="es" />);
        const button = screen.getByRole('button', { name: 'Cerrar sesión' });
        fireEvent.click(button);
        fireEvent.click(button);
        await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(true));
        expect(mocks.signOut).toHaveBeenCalledTimes(1);
    });
});
