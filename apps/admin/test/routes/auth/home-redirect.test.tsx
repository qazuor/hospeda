/**
 * AC-F6-3.8 (F6.3y / HOS-4206, F6.3i / HOS-4193): every entry point that sends
 * the operator to the panel home takes it from one
 * place — `ADMIN_HOME_PATH` (`lib/nav/admin-home-path.ts`).
 *
 * The constant is pinned to `/pendientes` once; the other expectations read it
 * instead of naming an address. `../panel-home.test.tsx` walks the same home
 * over the real route tree, including the retired address.
 * Covered: the `/` entry, the OAuth callback landing, the login page (which
 * keeps honouring a valid `?redirect=` and discards an external one), and a
 * static check that no home literal is left in the touched files.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ComponentType, ReactElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const routeSearch = vi.hoisted(() => ({ current: {} as { redirect?: string } }));
const sessionHolder = vi.hoisted(() => ({ current: { session: true } as { session: boolean } }));
const navigateMock = vi.hoisted(() => vi.fn());

vi.mock('@tanstack/react-router', () => ({
    createFileRoute:
        (_path: string) =>
        <T extends Record<string, unknown>>(options: T) => ({
            ...options,
            useSearch: () => routeSearch.current
        }),
    redirect: (options: { readonly to: string }) => options,
    useRouter: () => ({ navigate: navigateMock })
}));

vi.mock('@repo/i18n', async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    useTranslations: () => ({
        t: (key: string) => key,
        tPlural: (key: string) => key,
        locale: 'es'
    })
}));

const capturedRedirect = vi.hoisted(() => ({ current: '' }));
const adminFetchMock = vi.hoisted(() => vi.fn(async () => ({ ok: true })));

vi.mock('@repo/auth-ui', () => ({
    SignInForm: ({ redirectTo }: { readonly redirectTo: string }): ReactElement => {
        capturedRedirect.current = redirectTo;
        return <div>sign-in-form</div>;
    }
}));

vi.mock('@/lib/api/admin-fetch', () => ({
    adminFetch: adminFetchMock
}));

vi.mock('@/lib/auth-client', () => ({
    signIn: { email: vi.fn(), social: vi.fn() },
    useSession: () => ({
        data: sessionHolder.current.session ? { user: { id: 'u1' } } : null,
        isPending: false
    })
}));

import { ADMIN_HOME_PATH } from '@/lib/nav/admin-home-path';
import {
    DEFAULT_SIGNIN_REDIRECT,
    sanitizeSigninRedirect
} from '../../../src/lib/auth-signin-redirect';
import { Route as CallbackRoute } from '../../../src/routes/auth/callback';
import { Route as ChangePasswordRoute } from '../../../src/routes/auth/change-password';
import { Route as SignInRoute } from '../../../src/routes/auth/signin';
import { Route as RootRoute } from '../../../src/routes/index';

const CallbackPage = (CallbackRoute as unknown as { readonly component: ComponentType }).component;
const SignInPage = (SignInRoute as unknown as { readonly component: ComponentType }).component;
const ChangePasswordPage = (ChangePasswordRoute as unknown as { readonly component: ComponentType })
    .component;
const rootBeforeLoad = (RootRoute as unknown as { readonly beforeLoad?: () => unknown }).beforeLoad;

describe('the admin entry points take the home from one place (HOS-4206)', () => {
    beforeEach(() => {
        routeSearch.current = {};
        sessionHolder.current = { session: true };
        navigateMock.mockReset();
        capturedRedirect.current = '';
    });

    it('the `/` entry redirects to the panel home constant', () => {
        expect.assertions(2);
        if (!rootBeforeLoad) throw new Error('missing beforeLoad');
        try {
            rootBeforeLoad();
            expect.unreachable('beforeLoad must throw its redirect');
        } catch (thrown) {
            expect((thrown as { readonly to?: string }).to).toBe(ADMIN_HOME_PATH);
        }
        expect(ADMIN_HOME_PATH).toBe('/pendientes');
    });

    it('the OAuth callback lands on the panel home with a session', async () => {
        const replace = vi.fn();
        const original = window.location;
        Object.defineProperty(window, 'location', {
            configurable: true,
            writable: true,
            value: { ...original, replace, href: '' }
        });
        try {
            render(<CallbackPage />);
            await waitFor(() => {
                expect(window.location.href).toBe(ADMIN_HOME_PATH);
            });
        } finally {
            Object.defineProperty(window, 'location', {
                configurable: true,
                writable: true,
                value: original
            });
        }
    });

    it('the OAuth callback without a session goes to the admin root, not the home', async () => {
        sessionHolder.current = { session: false };
        render(<CallbackPage />);
        await waitFor(() => {
            expect(navigateMock).toHaveBeenCalledWith({ to: '/' });
        });
    });

    it('changing the password lands on the panel home (M1)', async () => {
        const replace = vi.fn();
        const original = window.location;
        Object.defineProperty(window, 'location', {
            configurable: true,
            writable: true,
            value: { ...original, replace, href: '' }
        });
        try {
            render(<ChangePasswordPage />);
            const user = userEvent.setup({ delay: null });
            await user.type(
                screen.getByLabelText('admin-pages.me.changePassword.currentPassword'),
                'Clave-Actual1'
            );
            await user.type(
                screen.getByLabelText('admin-pages.me.changePassword.newPassword'),
                'Nueva-Clave1'
            );
            await user.type(
                screen.getByLabelText('admin-pages.me.changePassword.confirmPassword'),
                'Nueva-Clave1'
            );
            fireEvent.click(
                screen.getByRole('button', { name: 'admin-pages.me.changePassword.submit' })
            );
            await waitFor(() => {
                expect(window.location.href).toBe(ADMIN_HOME_PATH);
            });
        } finally {
            Object.defineProperty(window, 'location', {
                configurable: true,
                writable: true,
                value: original
            });
        }
    });

    it('the login page without a destination hands the form the panel home', async () => {
        render(<SignInPage />);
        await screen.findByText('sign-in-form');
        expect(capturedRedirect.current).toBe(ADMIN_HOME_PATH);
        expect(DEFAULT_SIGNIN_REDIRECT).toBe(ADMIN_HOME_PATH);
    });

    it('the login page hands a valid ?redirect through, and discards an external one', async () => {
        routeSearch.current = { redirect: '/catalogo/alojamientos?tab=2' };
        const view = render(<SignInPage />);
        await screen.findByText('sign-in-form');
        expect(capturedRedirect.current).toBe('/catalogo/alojamientos?tab=2');
        view.unmount();

        routeSearch.current = { redirect: 'https://evil.com/pendientes' };
        const second = render(<SignInPage />);
        await screen.findByText('sign-in-form');
        expect(capturedRedirect.current).toBe(ADMIN_HOME_PATH);
        second.unmount();

        expect(sanitizeSigninRedirect({ redirect: '//evil.com' })).toBe(ADMIN_HOME_PATH);
    });

    it('no touched entry point names the home address as a literal', () => {
        const sources: readonly string[] = [
            'src/routes/index.tsx',
            'src/routes/auth/callback.tsx',
            'src/routes/auth/change-password.tsx',
            'src/components/tour/TourAutoTrigger.tsx',
            'src/lib/tour/decide-auto-trigger.ts'
        ];
        for (const source of sources) {
            const content = readFileSync(resolve(import.meta.dirname, '../../../', source), 'utf8');
            expect(content, source).toMatch(/ADMIN_HOME_PATH/);
            expect(content, source).not.toMatch(/(['"`])\/(?:dashboard|pendientes)\1/);
        }
    });
});
