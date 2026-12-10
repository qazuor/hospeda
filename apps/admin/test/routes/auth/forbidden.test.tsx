/**
 * Admin `/auth/forbidden` page (HOS-2766 T-068, D-8, AC-19).
 *
 * A user whose admin session lacks `ACCESS_PANEL_ADMIN` lands here. The page
 * shows the email of the ADMIN session (the loader reads it through
 * `fetchAuthSession`, which reads the admin instance) and "switch account"
 * signs out of the admin session only, then goes to the admin login.
 */

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ComponentType } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const loaderData = vi.hoisted(() => ({
    current: {
        authState: {
            userId: 'b-id',
            isAuthenticated: true,
            roles: ['USER'],
            permissions: [],
            passwordChangeRequired: false,
            displayName: 'Bea',
            email: 'bea@example.com',
            avatar: null,
            emailVerified: true,
            languageWeb: null,
            languageAdmin: null
        }
    }
}));
const signOutMock = vi.hoisted(() => vi.fn());

vi.mock('@tanstack/react-router', () => ({
    createFileRoute:
        (_path: string) =>
        <T extends Record<string, unknown>>(options: T) => ({
            ...options,
            useSearch: () => ({}),
            useLoaderData: () => loaderData.current
        })
}));

// Render params next to the key so the email the page passes is visible.
vi.mock('@/hooks/use-translations', () => ({
    useTranslations: () => ({
        t: (key: string, params?: Record<string, unknown>) =>
            params ? `${key} ${JSON.stringify(params)}` : key,
        locale: 'es'
    })
}));

vi.mock('@/lib/auth-client', () => ({ signOut: signOutMock }));
vi.mock('@/lib/auth-session', () => ({ fetchAuthSession: vi.fn() }));

const { Route } = await import('../../../src/routes/auth/forbidden');
const Page = (Route as unknown as { component: ComponentType }).component;

describe('/auth/forbidden', () => {
    const originalLocation = window.location;

    beforeEach(() => {
        signOutMock.mockReset();
        Object.defineProperty(window, 'location', {
            configurable: true,
            writable: true,
            value: { ...originalLocation, href: '' }
        });
    });

    afterEach(() => {
        Object.defineProperty(window, 'location', {
            configurable: true,
            writable: true,
            value: originalLocation
        });
    });

    it('shows the email of the admin session', async () => {
        render(<Page />);

        expect(await screen.findByTestId('forbidden-email')).toHaveTextContent('bea@example.com');
    });

    it('signs out through the admin client and lands on the admin signin', async () => {
        signOutMock.mockImplementation(
            async ({ fetchOptions }: { fetchOptions: { onSuccess: () => void } }) => {
                fetchOptions.onSuccess();
            }
        );
        render(<Page />);

        fireEvent.click(await screen.findByTestId('forbidden-switch-account'));

        await waitFor(() => {
            expect(window.location.href).toBe('/auth/signin');
        });
        expect(signOutMock).toHaveBeenCalledTimes(1);
    });

    it('still lands on the admin signin when the sign-out call throws', async () => {
        signOutMock.mockRejectedValue(new Error('network'));
        render(<Page />);

        fireEvent.click(await screen.findByTestId('forbidden-switch-account'));

        await waitFor(() => {
            expect(window.location.href).toBe('/auth/signin');
        });
    });
});
