/**
 * @file ProfileCompletion.client.test.tsx
 * @description Regression tests for ProfileCompletion's HOS-190 slice 3
 * migration from the hand-rolled `validateProfileCompletionFields` to the
 * shared `useZodForm` primitive validating the real API payload against
 * `CompleteProfileBodySchema`. The old validator never checked
 * `socialNetworks.*` (the server requires `.url()` per platform) or
 * `displayName` length bounds — both are exercised below since they were
 * the actual gap this migration closed.
 */

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { ProfileCompletion } from '../../../src/components/account/ProfileCompletion.client';

// ─── Module mocks ─────────────────────────────────────────────────────────────

vi.mock('../../../src/components/account/ProfileCompletion.module.css', () => ({
    default: new Proxy({} as Record<string, string>, { get: (_t, prop) => String(prop) })
}));

vi.mock('../../../src/lib/i18n', async () => {
    const { tFromCatalog } = await import('../../helpers/i18n-catalog');
    return { createTranslations: () => ({ t: tFromCatalog }), createT: () => tFromCatalog };
});

vi.mock('../../../src/lib/auth-client', () => ({
    refreshBetterAuthSession: vi.fn().mockResolvedValue(undefined)
}));

// Mirrors CompleteProfileBodySchema's shape/bounds (HOS-190 slice 3) without
// pulling in the full `@repo/schemas` package for a component test.
vi.mock('@repo/schemas', async (importOriginal) => {
    const SUPPORTED_LOCALES = ['es', 'en', 'pt'] as const;
    const CompleteProfileBodySchema = z
        .object({
            firstName: z.string().min(1).max(50),
            lastName: z.string().min(1).max(50),
            displayName: z.string().min(2).max(50).optional(),
            birthDate: z.string().date().optional(),
            imageUrl: z.string().url().optional(),
            phone: z
                .string()
                .regex(/^\+[1-9]\d{1,14}(?:\s\d{1,15})*$/)
                .optional(),
            locale: z.enum(SUPPORTED_LOCALES).optional(),
            theme: z.enum(['system', 'light', 'dark']).optional(),
            newsletterOptIn: z.boolean().optional(),
            bio: z.string().min(10).max(300).optional(),
            website: z.string().url().optional(),
            occupation: z.string().min(2).max(100).optional(),
            socialNetworks: z
                .object({
                    facebook: z.string().url().optional(),
                    instagram: z.string().url().optional(),
                    twitter: z.string().url().optional(),
                    linkedIn: z.string().url().optional(),
                    tiktok: z.string().url().optional(),
                    youtube: z.string().url().optional()
                })
                .optional(),
            location: z
                .object({
                    country: z.string().min(2).max(100),
                    region: z.string().min(1).max(100).optional(),
                    city: z.string().min(1).max(100).optional()
                })
                .optional(),
            acceptedTerms: z.literal(true)
        })
        .strict();
    return {
        ...(await importOriginal<typeof import('@repo/schemas')>()),
        CompleteProfileBodySchema
    };
});

// ─── Helpers ──────────────────────────────────────────────────────────────────

function renderForm({
    returnUrl = '/es/mi-cuenta/',
    setPasswordUrl = '/es/mi-cuenta/agregar-contrasena/',
    canChooseNewsletter = true,
    termsAccepted = false
}: {
    returnUrl?: string;
    setPasswordUrl?: string;
    canChooseNewsletter?: boolean;
    termsAccepted?: boolean;
} = {}) {
    return render(
        <ProfileCompletion
            locale="es"
            apiUrl="http://localhost:3001"
            returnUrl={returnUrl}
            setPasswordUrl={setPasswordUrl}
            canChooseNewsletter={canChooseNewsletter}
            termsAccepted={termsAccepted}
        />
    );
}

function fillRequiredFields(): void {
    fireEvent.change(document.getElementById('pc-firstName') as HTMLInputElement, {
        target: { value: 'Maria' }
    });
    fireEvent.change(document.getElementById('pc-lastName') as HTMLInputElement, {
        target: { value: 'Fernanda' }
    });
    const terms = screen.queryByRole('checkbox', { name: /acepto los/i });
    if (terms) fireEvent.click(terms);
}

function submit(): void {
    fireEvent.click(screen.getByRole('button', { name: /completar perfil/i }));
}

// ─── Tests ────────────────────────────────────────────────────────────────────

describe('ProfileCompletion (HOS-190 slice 3 — useZodForm migration)', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        globalThis.fetch = vi.fn().mockResolvedValue(
            new Response(
                JSON.stringify({
                    data: { profileCompleted: true, requiresSetPassword: false }
                }),
                { status: 200, headers: { 'Content-Type': 'application/json' } }
            )
        );
    });

    it('blocks submission and shows a field error when firstName is empty', () => {
        renderForm();
        fireEvent.click(screen.getByRole('checkbox', { name: /acepto los/i }));

        submit();

        expect(document.getElementById('pc-firstName-error')?.textContent).toBeTruthy();
        expect(globalThis.fetch).not.toHaveBeenCalled();
    });

    it('rejects an invalid social network URL and blocks submit (closes the socialNetworks.* gap)', async () => {
        renderForm();
        fillRequiredFields();

        fireEvent.click(screen.getByRole('button', { name: /más detalles/i }));

        const facebookInput = document.getElementById('pc-social-facebook') as HTMLInputElement;
        fireEvent.change(facebookInput, { target: { value: 'not-a-url' } });

        submit();

        await waitFor(() => {
            expect(document.getElementById('pc-social-facebook-error')?.textContent).toBeTruthy();
        });
        expect(globalThis.fetch).not.toHaveBeenCalled();
    });

    it('accepts a valid social network URL', async () => {
        renderForm();
        fillRequiredFields();

        fireEvent.click(screen.getByRole('button', { name: /más detalles/i }));

        const facebookInput = document.getElementById('pc-social-facebook') as HTMLInputElement;
        fireEvent.change(facebookInput, { target: { value: 'https://facebook.com/maria' } });

        submit();

        await waitFor(() => {
            expect(globalThis.fetch).toHaveBeenCalledTimes(1);
        });
        expect(document.getElementById('pc-social-facebook-error')?.textContent).toBeFalsy();
    });

    it('rejects a too-short displayName override (closes the displayName length gap)', () => {
        renderForm();
        fillRequiredFields();

        fireEvent.change(document.getElementById('pc-displayName') as HTMLInputElement, {
            target: { value: 'A' }
        });

        submit();

        expect(document.getElementById('pc-displayName-error')?.textContent).toBeTruthy();
        expect(globalThis.fetch).not.toHaveBeenCalled();
    });

    it('shows a terms error when the checkbox is left unchecked', () => {
        renderForm();
        fireEvent.change(document.getElementById('pc-firstName') as HTMLInputElement, {
            target: { value: 'Maria' }
        });
        fireEvent.change(document.getElementById('pc-lastName') as HTMLInputElement, {
            target: { value: 'Fernanda' }
        });

        submit();

        expect(document.getElementById('pc-terms-error')?.textContent).toBeTruthy();
        expect(globalThis.fetch).not.toHaveBeenCalled();
    });

    it('submits the schema-validated payload and redirects on success', async () => {
        const hrefAssignSpy = vi.fn();
        const originalLocation = window.location;
        // jsdom's window.location is non-configurable for assignment; redefine
        // it with a setter so the component's `window.location.href = ...` is
        // observable without triggering a real jsdom navigation.
        Object.defineProperty(window, 'location', {
            configurable: true,
            writable: true,
            value: {
                ...originalLocation,
                set href(v: string) {
                    hrefAssignSpy(v);
                }
            } as Location
        });

        renderForm();
        fillRequiredFields();

        expect(screen.getByRole('checkbox', { name: /novedades/i })).toBeChecked();
        submit();

        await waitFor(() => {
            expect(globalThis.fetch).toHaveBeenCalledTimes(1);
        });

        const [url, init] = (globalThis.fetch as ReturnType<typeof vi.fn>).mock
            .calls[0] as unknown as [string, RequestInit];
        expect(url).toBe('http://localhost:3001/api/v1/protected/profile/complete');
        const body = JSON.parse(init.body as string);
        expect(body.firstName).toBe('Maria');
        expect(body.lastName).toBe('Fernanda');
        expect(body.acceptedTerms).toBe(true);
        expect(body.newsletterOptIn).toBe(true);
        // The `.strict()` mocked schema would have thrown/failed safeParse if
        // an unexpected key leaked in — asserting the exact key set catches
        // payload drift (e.g. a leftover `terms` key from the old validator).
        expect(Object.keys(body).sort()).toEqual(
            [
                'acceptedTerms',
                'displayName',
                'firstName',
                'lastName',
                'locale',
                'newsletterOptIn',
                'theme'
            ].sort()
        );
        // HOS-1966: defaults to the theme the visitor is already seeing
        // ('light' when nothing is stored), never a hard-coded 'system'.
        expect(body.theme).toBe('light');

        await waitFor(() => {
            expect(hrefAssignSpy).toHaveBeenCalledWith('/es/mi-cuenta/');
        });

        window.location = originalLocation;
    });

    it('hides the newsletter checkbox and omits consent when signup already recorded a choice', async () => {
        const fetchMock = vi.fn().mockResolvedValue({ ok: false, json: async () => ({}) });
        vi.stubGlobal('fetch', fetchMock);
        renderForm({ canChooseNewsletter: false });
        fillRequiredFields();

        expect(screen.queryByRole('checkbox', { name: /novedades/i })).not.toBeInTheDocument();
        submit();

        await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
        expect(JSON.parse(fetchMock.mock.calls[0]?.[1].body)).not.toHaveProperty('newsletterOptIn');
    });

    it('HOS-354: does not ask again for terms accepted when claiming the account', async () => {
        const fetchMock = vi.fn().mockResolvedValue({ ok: false, json: async () => ({}) });
        vi.stubGlobal('fetch', fetchMock);
        renderForm({ canChooseNewsletter: false, termsAccepted: true });
        fillRequiredFields();

        expect(screen.queryByRole('checkbox', { name: /acepto los/i })).not.toBeInTheDocument();
        expect(screen.queryByText('Para terminar')).not.toBeInTheDocument();
        submit();

        await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
        expect(JSON.parse(fetchMock.mock.calls[0]?.[1].body)).toMatchObject({
            acceptedTerms: true
        });
    });

    it('HOS-354: requires the terms from everybody else', () => {
        renderForm();

        expect(screen.getByRole('checkbox', { name: /acepto los/i })).not.toBeChecked();
    });
});

describe('ProfileCompletion — HOS-838: the destination survives the gate', () => {
    /**
     * Replaces `window.location` with a proxy that records `href` assignments,
     * so a redirect is observable without a real jsdom navigation.
     */
    function spyOnHrefAssignment(): ReturnType<typeof vi.fn> {
        const hrefAssignSpy = vi.fn();
        const originalLocation = window.location;
        Object.defineProperty(window, 'location', {
            configurable: true,
            writable: true,
            value: {
                ...originalLocation,
                set href(v: string) {
                    hrefAssignSpy(v);
                }
            } as Location
        });
        return hrefAssignSpy;
    }

    /** Mocks the completion endpoint with the given `requiresSetPassword`. */
    function mockCompleteResponse({ requiresSetPassword }: { requiresSetPassword: boolean }): void {
        globalThis.fetch = vi.fn().mockResolvedValue(
            new Response(
                JSON.stringify({ data: { profileCompleted: true, requiresSetPassword } }),
                {
                    status: 200,
                    headers: { 'Content-Type': 'application/json' }
                }
            )
        );
    }

    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('lands on the interrupted destination when no further gate applies', async () => {
        // Arrange
        mockCompleteResponse({ requiresSetPassword: false });
        const hrefAssignSpy = spyOnHrefAssignment();
        renderForm({ returnUrl: '/es/mi-cuenta/comercios/nuevo/' });
        fillRequiredFields();

        // Act
        submit();

        // Assert
        await waitFor(() => {
            expect(hrefAssignSpy).toHaveBeenCalledWith('/es/mi-cuenta/comercios/nuevo/');
        });
    });

    it('hands off to the set-password step, which carries the destination on', async () => {
        // Arrange
        mockCompleteResponse({ requiresSetPassword: true });
        const hrefAssignSpy = spyOnHrefAssignment();
        renderForm({
            returnUrl: '/es/mi-cuenta/comercios/nuevo/',
            setPasswordUrl:
                '/es/mi-cuenta/agregar-contrasena/?returnUrl=%2Fes%2Fmi-cuenta%2Fcomercios%2Fnuevo%2F'
        });
        fillRequiredFields();

        // Act
        submit();

        // Assert — the island navigates to the URL the server built; it must
        // never assemble that URL itself.
        await waitFor(() => {
            expect(hrefAssignSpy).toHaveBeenCalledWith(
                '/es/mi-cuenta/agregar-contrasena/?returnUrl=%2Fes%2Fmi-cuenta%2Fcomercios%2Fnuevo%2F'
            );
        });
        expect(hrefAssignSpy).not.toHaveBeenCalledWith('/es/mi-cuenta/');
    });
});

/**
 * HOS-313: theme selector must NOT apply live. Selecting a value only
 * updates local form state; `document.documentElement`'s `data-theme` is
 * touched ONLY after a successful save, never on `onChange` and never on a
 * failed save.
 */
describe('ProfileCompletion — HOS-313: theme applies only after a successful save', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        document.documentElement.removeAttribute('data-theme');
        try {
            localStorage.removeItem('theme');
        } catch {
            // ignore — not relevant to these assertions
        }
    });

    it('does not touch data-theme when the select changes (no live apply)', () => {
        renderForm();

        const themeSelect = document.getElementById('pc-theme') as HTMLSelectElement;
        fireEvent.change(themeSelect, { target: { value: 'dark' } });

        expect(document.documentElement.getAttribute('data-theme')).toBeNull();
    });

    it('applies the selected theme to data-theme only after a successful submit', async () => {
        globalThis.fetch = vi.fn().mockResolvedValue(
            new Response(
                JSON.stringify({
                    data: { profileCompleted: true, requiresSetPassword: false }
                }),
                { status: 200, headers: { 'Content-Type': 'application/json' } }
            )
        );

        renderForm();
        fillRequiredFields();

        const themeSelect = document.getElementById('pc-theme') as HTMLSelectElement;
        fireEvent.change(themeSelect, { target: { value: 'dark' } });

        // Not applied yet — still local state.
        expect(document.documentElement.getAttribute('data-theme')).toBeNull();

        submit();

        await waitFor(() => {
            expect(globalThis.fetch).toHaveBeenCalledTimes(1);
        });

        // Applied only after the POST resolved successfully.
        await waitFor(() => {
            expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
        });
    });

    it('does not apply the theme when the submit fails', async () => {
        globalThis.fetch = vi.fn().mockResolvedValue(
            new Response(JSON.stringify({ error: { message: 'boom' } }), {
                status: 500,
                headers: { 'Content-Type': 'application/json' }
            })
        );

        renderForm();
        fillRequiredFields();

        const themeSelect = document.getElementById('pc-theme') as HTMLSelectElement;
        fireEvent.change(themeSelect, { target: { value: 'dark' } });

        submit();

        await waitFor(() => {
            expect(globalThis.fetch).toHaveBeenCalledTimes(1);
        });

        expect(document.documentElement.getAttribute('data-theme')).toBeNull();
    });
});

/**
 * HOS-1966 regression: saving the profile without touching the theme select
 * must not change the theme. The old default ('system') flipped a light
 * visitor on a dark OS to dark and rewrote `localStorage.theme`.
 */
describe('ProfileCompletion — HOS-1966: an untouched theme select never changes the theme', () => {
    const matchMediaOriginal = window.matchMedia;

    beforeEach(() => {
        vi.clearAllMocks();
        document.documentElement.removeAttribute('data-theme');
        localStorage.removeItem('theme');
        // OS reports dark: the exact condition under which 'system' flipped it.
        window.matchMedia = ((query: string) => ({
            matches: query.includes('dark'),
            media: query,
            addEventListener: vi.fn(),
            removeEventListener: vi.fn()
        })) as unknown as typeof window.matchMedia;
    });

    afterEach(() => {
        window.matchMedia = matchMediaOriginal;
        localStorage.removeItem('theme');
        document.documentElement.removeAttribute('data-theme');
    });

    async function saveWithoutTouchingTheme(): Promise<void> {
        const hrefAssignSpy = vi.fn();
        const originalLocation = window.location;
        Object.defineProperty(window, 'location', {
            configurable: true,
            writable: true,
            value: {
                ...originalLocation,
                set href(v: string) {
                    hrefAssignSpy(v);
                }
            } as Location
        });
        globalThis.fetch = vi.fn().mockResolvedValue(
            new Response(
                JSON.stringify({
                    data: { profileCompleted: true, requiresSetPassword: false }
                }),
                { status: 200, headers: { 'Content-Type': 'application/json' } }
            )
        );
        renderForm();
        fillRequiredFields();
        submit();
        await waitFor(() => {
            expect(globalThis.fetch).toHaveBeenCalledTimes(1);
        });
        // Let the post-save code run to completion.
        await waitFor(() => {
            expect(hrefAssignSpy).toHaveBeenCalled();
        });
    }

    it('keeps a visitor with no stored theme light on a dark OS', async () => {
        await saveWithoutTouchingTheme();

        expect(document.documentElement.getAttribute('data-theme')).toBeNull();
        expect(localStorage.getItem('theme')).toBeNull();
    });

    it('preselects and keeps the stored theme', async () => {
        localStorage.setItem('theme', 'dark');
        await saveWithoutTouchingTheme();

        const themeSelect = document.getElementById('pc-theme') as HTMLSelectElement;
        expect(themeSelect.value).toBe('dark');
        expect(localStorage.getItem('theme')).toBe('dark');
    });
});

describe('ProfileCompletion layout on the kit (HOS-2501)', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('renders one h1 (the kit PageHeader) and one flat Section per group', () => {
        renderForm();

        expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
        const sections = document.querySelectorAll('[data-kit-section]');
        expect(sections).toHaveLength(4);
    });

    it('shows no stepper: the form is one page, so no step can be claimed as done (HOS-2601)', () => {
        // The audit's case: names prefilled from the session made the old
        // stepper read «Step 3 of 3 · Confirm» over an untouched form.
        renderForm();
        fireEvent.change(document.getElementById('pc-firstName') as HTMLInputElement, {
            target: { value: 'Maria' }
        });
        fireEvent.change(document.getElementById('pc-lastName') as HTMLInputElement, {
            target: { value: 'Fernanda' }
        });

        expect(document.querySelector('li[data-state]')).toBeNull();
        expect(document.querySelector('[aria-current="step"]')).toBeNull();
        expect(screen.queryByRole('navigation')).toBeNull();
        expect(screen.queryByText(/paso \d+ de \d+/i)).toBeNull();
    });
});
