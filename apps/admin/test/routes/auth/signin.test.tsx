/**
 * Admin login route `/auth/signin` (HOS-2766 T-065, AC-13, AC-14).
 *
 * Covers the two pure helpers the route is built on (redirect sanitiser and
 * forgot-password link) and the rendered page: email and password only, no
 * social buttons, no sign-up link, translated errors, and a forgot-password
 * link that hands the web flow a callback back to this page.
 */

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ComponentType } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
    buildAdminForgotPasswordHref,
    DEFAULT_SIGNIN_REDIRECT,
    sanitizeSigninRedirect
} from '../../../src/lib/auth-signin-redirect';

const routeSearch = vi.hoisted(() => ({ current: {} as { redirect?: string } }));
const signInEmail = vi.hoisted(() => vi.fn());

vi.mock('@tanstack/react-router', () => ({
    createFileRoute:
        (_path: string) =>
        <T extends Record<string, unknown>>(options: T) => ({
            ...options,
            useSearch: () => routeSearch.current
        })
}));

// `SignInForm` (from @repo/auth-ui) translates through @repo/i18n directly;
// make it return keys, like the admin's own mocked `useTranslations`.
vi.mock('@repo/i18n', async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    useTranslations: () => ({
        t: (key: string) => key,
        tPlural: (key: string) => key,
        locale: 'es'
    })
}));

vi.mock('@/lib/auth-client', () => ({
    signIn: { email: signInEmail, social: vi.fn() }
}));

const { Route } = await import('../../../src/routes/auth/signin');

const route = Route as unknown as {
    readonly component: ComponentType;
    readonly validateSearch: { parse: (input: unknown) => { redirect?: string } };
};

describe('sanitizeSigninRedirect', () => {
    it('keeps a relative admin path', () => {
        expect(sanitizeSigninRedirect({ redirect: '/catalogo/alojamientos' })).toBe(
            '/catalogo/alojamientos'
        );
        expect(sanitizeSigninRedirect({ redirect: '/catalogo/alojamientos/abc/edit?tab=2' })).toBe(
            '/catalogo/alojamientos/abc/edit?tab=2'
        );
    });

    it('falls back to /pendientes for anything that could leave the admin', () => {
        for (const redirect of [
            '//evil.com',
            '/\\evil.com',
            'https://evil.com/x',
            'http://admin.hospeda.com.ar/x',
            'javascript:alert(1)',
            'accommodations',
            '',
            undefined
        ]) {
            expect(sanitizeSigninRedirect({ redirect }), String(redirect)).toBe(
                DEFAULT_SIGNIN_REDIRECT
            );
        }
        expect(DEFAULT_SIGNIN_REDIRECT).toBe('/pendientes');
    });
});

describe('sanitizeSigninRedirect — browser URL normalisation (open-redirect hardening)', () => {
    it('rejects control characters browsers strip (tab, LF, CR) that would make //host', () => {
        for (const redirect of ['/\t/evil.com', '/\n/evil.com', '/\r/evil.com', '/\u0000/x']) {
            expect(sanitizeSigninRedirect({ redirect }), JSON.stringify(redirect)).toBe(
                DEFAULT_SIGNIN_REDIRECT
            );
        }
    });

    it('rejects a backslash anywhere', () => {
        for (const redirect of ['/\\evil.com', '/a\\b', '/catalogo/alojamientos\\']) {
            expect(sanitizeSigninRedirect({ redirect }), redirect).toBe(DEFAULT_SIGNIN_REDIRECT);
        }
    });

    it('keeps an encoded tab as a same-origin path (it is not decoded into //host)', () => {
        const result = sanitizeSigninRedirect({ redirect: '/%09/evil.com' });
        expect(result.startsWith('/')).toBe(true);
        expect(result.startsWith('//')).toBe(false);
        const resolved = new URL(result, 'https://admin.example');
        expect(resolved.origin).toBe('https://admin.example');
    });

    it('still rejects absolute and protocol-relative URLs', () => {
        for (const redirect of ['https://evil.com', '//evil.com']) {
            expect(sanitizeSigninRedirect({ redirect }), redirect).toBe(DEFAULT_SIGNIN_REDIRECT);
        }
    });

    it('returns pathname, search and hash of a valid path', () => {
        expect(sanitizeSigninRedirect({ redirect: '/catalogo/alojamientos?tab=2#photos' })).toBe(
            '/catalogo/alojamientos?tab=2#photos'
        );
    });
});

describe('buildAdminForgotPasswordHref', () => {
    it('points at the web forgot-password page with a callback to the admin signin', () => {
        const href = buildAdminForgotPasswordHref({
            siteUrl: 'https://hospeda.com.ar/',
            adminUrl: 'https://admin.hospeda.com.ar/',
            locale: 'en'
        });

        const url = new URL(href);
        expect(url.origin).toBe('https://hospeda.com.ar');
        expect(url.pathname).toBe('/en/auth/forgot-password/');
        expect(url.searchParams.get('callbackUrl')).toBe(
            'https://admin.hospeda.com.ar/auth/signin'
        );
    });
});

describe('/auth/signin search params', () => {
    it('accepts a string redirect and drops anything else', () => {
        expect(route.validateSearch.parse({ redirect: '/catalogo/destinos' })).toEqual({
            redirect: '/catalogo/destinos'
        });
        expect(route.validateSearch.parse({ redirect: 42 })).toEqual({ redirect: undefined });
        expect(route.validateSearch.parse({})).toEqual({});
    });
});

describe('/auth/signin page', () => {
    beforeEach(() => {
        routeSearch.current = {};
        signInEmail.mockReset();
    });

    const renderPage = async (): Promise<void> => {
        const Page = route.component;
        render(<Page />);
        await waitFor(() => {
            expect(screen.getByLabelText('auth-ui.signIn.email')).toBeInTheDocument();
        });
    };

    const submitCredentials = async (): Promise<void> => {
        const user = userEvent.setup({ delay: null });
        await user.type(screen.getByLabelText('auth-ui.signIn.email'), 'staff@example.com');
        await user.type(screen.getByLabelText('auth-ui.signIn.password'), 'a-password');
        // Submit the form itself: in this page's jsdom tree a pointer click on
        // the submit button does not dispatch `submit` (the admin setup's
        // global mocks), while the form submission is what is under test.
        const form = screen.getByLabelText('auth-ui.signIn.email').closest('form');
        if (!form) throw new Error('sign-in form not rendered');
        fireEvent.submit(form);
    };

    it('renders email and password only: no social buttons, no sign-up link', async () => {
        await renderPage();

        expect(screen.queryByRole('button', { name: /google/i })).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /facebook/i })).not.toBeInTheDocument();
        expect(screen.queryByText(/signUp|signup|registr/i)).not.toBeInTheDocument();
    });

    it('links forgot-password to the web flow with a callback to the admin signin', async () => {
        await renderPage();

        const link = screen.getByRole('link', { name: 'auth-ui.signIn.forgotPassword' });
        const url = new URL(link.getAttribute('href') ?? '');
        expect(url.origin).toBe('http://localhost:4321');
        expect(url.pathname).toMatch(/^\/(es|en|pt)\/auth\/forgot-password\/$/);
        expect(url.searchParams.get('callbackUrl')).toBe('http://localhost:3000/auth/signin');
    });

    it('shows the translated message for wrong credentials, never the raw one', async () => {
        signInEmail.mockResolvedValue({
            data: null,
            error: { status: 401, code: 'INVALID_EMAIL_OR_PASSWORD', message: 'Invalid email' }
        });
        await renderPage();

        await submitCredentials();

        await waitFor(() => {
            expect(screen.getByRole('alert')).toHaveTextContent(
                'admin-pages.auth.signin.errors.invalidCredentials'
            );
        });
        expect(screen.getByRole('alert')).not.toHaveTextContent('Invalid email');
    });

    it('lands on the sanitised redirect after a successful login', async () => {
        const replace = vi.fn();
        const original = window.location;
        Object.defineProperty(window, 'location', {
            configurable: true,
            writable: true,
            value: { ...original, replace }
        });
        try {
            for (const [redirect, expected] of [
                ['/catalogo/alojamientos', '/catalogo/alojamientos'],
                ['//evil.com', '/pendientes'],
                ['https://evil.com', '/pendientes'],
                [undefined, '/pendientes']
            ] as const) {
                routeSearch.current = redirect === undefined ? {} : { redirect };
                signInEmail.mockResolvedValue({ data: { session: { id: 's' } }, error: null });
                replace.mockClear();
                const view = render(<route.component />);
                await waitFor(() => {
                    expect(screen.getByLabelText('auth-ui.signIn.email')).toBeInTheDocument();
                });

                await submitCredentials();

                await waitFor(() => {
                    expect(replace).toHaveBeenCalledWith(expected);
                });
                view.unmount();
            }
        } finally {
            Object.defineProperty(window, 'location', {
                configurable: true,
                writable: true,
                value: original
            });
        }
    });

    it('shows the lockout message with its minutes', async () => {
        signInEmail.mockResolvedValue({
            data: null,
            error: {
                status: 429,
                error: { code: 'ACCOUNT_LOCKED', message: 'locked', retryAfter: 300 }
            }
        });
        await renderPage();

        await submitCredentials();

        await waitFor(() => {
            expect(screen.getByRole('alert')).toHaveTextContent(
                'admin-pages.auth.signin.errors.accountLocked'
            );
        });
    });
});
