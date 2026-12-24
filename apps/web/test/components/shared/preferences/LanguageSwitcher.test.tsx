/**
 * @file LanguageSwitcher.test.tsx
 * @description Tests the segmented locale switcher.
 */

import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { usePhotoAltWarningGuard } from '@/components/host/editor/use-photo-alt-warning-guard';
import { clearCachedAuthMe, writeCachedAuthMe } from '@/lib/auth-cache';
import { __resetLeaveWarningRegistry } from '@/lib/forms/leave-warning-registry';
import { useUnsavedChangesGuard } from '@/lib/forms/use-unsaved-changes-guard';
import { LISTING_PREVIEW_ATTRIBUTE } from '@/lib/listing-preview/read-only.snippet';
import {
    readAccountLocale,
    readGuestLocaleChoice,
    readPreferredLocale,
    rememberAccountLocale
} from '@/lib/locale-preference';
import { clearToasts, getToasts } from '@/store/toast-store';
import { LanguageSwitcher } from '../../../../src/components/shared/preferences/LanguageSwitcher.client';
import { ACTING_AS, buildAuthSnapshot } from '../../../helpers/auth-session';
import { clearPreferredLocaleCookie } from '../../../helpers/visitor-language';

const { showConfirmationDialogMock } = vi.hoisted(() => ({
    showConfirmationDialogMock: vi.fn<(options: unknown) => Promise<boolean>>()
}));

vi.mock('@/lib/forms/show-confirmation-dialog', () => ({
    showConfirmationDialog: showConfirmationDialogMock
}));

const hardNavigateMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/hard-navigate', () => ({ hardNavigate: hardNavigateMock }));
vi.mock('@/lib/env', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@/lib/env')>()),
    getApiUrl: () => 'https://api.test'
}));

/** A visitor `/auth/me` already confirmed as signed out. */
function signInAsGuest(): void {
    writeCachedAuthMe(buildAuthSnapshot({ isAuthenticated: false }));
}

describe('LanguageSwitcher', () => {
    beforeEach(() => {
        localStorage.clear();
        sessionStorage.clear();
        clearPreferredLocaleCookie();
        hardNavigateMock.mockReset();
        document.documentElement.removeAttribute('data-user-authenticated');
        signInAsGuest();
    });

    afterEach(() => {
        localStorage.clear();
    });

    it('renders ES, EN, PT options', () => {
        render(
            <LanguageSwitcher
                locale="es"
                currentPath="/es/"
            />
        );
        expect(screen.getByRole('link', { name: 'ES Español' })).toBeInTheDocument();
        expect(screen.getByRole('link', { name: 'EN English' })).toBeInTheDocument();
        expect(screen.getByRole('link', { name: 'PT Português' })).toBeInTheDocument();
    });

    it('keeps the visible label inside the accessible name (WCAG 2.5.3)', () => {
        // Arrange
        render(
            <LanguageSwitcher
                locale="es"
                currentPath="/es/"
            />
        );

        // Act
        const links = screen.getAllByRole('link');

        // Assert: an aria-label would override the visible "EN" with "English"
        // and trip axe's label-content-name-mismatch rule.
        expect(links).toHaveLength(3);
        for (const link of links) {
            expect(link).not.toHaveAttribute('aria-label');
            const visible = link.firstChild?.textContent ?? '';
            expect(visible).toMatch(/^(ES|EN|PT)$/);
            expect(link).toHaveAccessibleName(new RegExp(`^${visible} `));
        }
    });

    it('marks the active locale with aria-current="true"', () => {
        render(
            <LanguageSwitcher
                locale="en"
                currentPath="/en/alojamientos/"
            />
        );
        const en = screen.getByRole('link', { name: 'EN English' });
        const es = screen.getByRole('link', { name: 'ES Español' });
        expect(en).toHaveAttribute('aria-current', 'true');
        expect(es).not.toHaveAttribute('aria-current');
    });

    it('builds locale-swap URLs that preserve the current pathname', () => {
        render(
            <LanguageSwitcher
                locale="es"
                currentPath="/es/destinos/colon/"
            />
        );
        expect(screen.getByRole('link', { name: 'EN English' })).toHaveAttribute(
            'href',
            '/en/destinos/colon/'
        );
        expect(screen.getByRole('link', { name: 'PT Português' })).toHaveAttribute(
            'href',
            '/pt/destinos/colon/'
        );
    });

    describe('query string (HOS-2559)', () => {
        afterEach(() => {
            window.history.replaceState(null, '', '/');
        });

        it('keeps the current query on every locale link after hydration', async () => {
            // Arrange: a user with both verticals on the experiences list.
            window.history.replaceState(null, '', '/es/mi-cuenta/comercio/?vertical=experience');

            // Act
            render(
                <LanguageSwitcher
                    locale="es"
                    currentPath="/es/mi-cuenta/comercio/"
                />
            );

            // Assert
            await waitFor(() =>
                expect(screen.getByRole('link', { name: 'EN English' })).toHaveAttribute(
                    'href',
                    '/en/mi-cuenta/comercio/?vertical=experience'
                )
            );
            expect(screen.getByRole('link', { name: 'PT Português' })).toHaveAttribute(
                'href',
                '/pt/mi-cuenta/comercio/?vertical=experience'
            );
        });

        it('follows a query rewritten after mount when the link is clicked', async () => {
            // Arrange
            window.history.replaceState(null, '', '/es/mi-cuenta/comercio/');
            render(
                <LanguageSwitcher
                    locale="es"
                    currentPath="/es/mi-cuenta/comercio/"
                />
            );
            const link = screen.getByRole('link', { name: 'EN English' });
            await waitFor(() => expect(link).toHaveAttribute('href', '/en/mi-cuenta/comercio/'));
            window.history.replaceState(null, '', '/es/mi-cuenta/comercio/?vertical=experience');

            // Act
            fireEvent.click(link);

            // Assert
            expect(link).toHaveAttribute('href', '/en/mi-cuenta/comercio/?vertical=experience');
        });
    });

    it('remembers a guest choice in the cookie and lets the link navigate', () => {
        render(
            <LanguageSwitcher
                locale="es"
                currentPath="/es/"
            />
        );
        // Prevent navigation
        const link = screen.getByRole('link', { name: 'EN English' });
        // On document (bubble) so it runs after React's root listener; a listener on
        // the link itself would mark the event prevented before the component sees it.
        const preventNavigation = (event: Event): void => event.preventDefault();
        document.addEventListener('click', preventNavigation);
        fireEvent.click(link);
        document.removeEventListener('click', preventNavigation);
        expect(readPreferredLocale()).toBe('en');
        expect(readGuestLocaleChoice()).toBe('en');
        expect(localStorage.getItem('preferredLocale')).toBeNull();
        expect(hardNavigateMock).not.toHaveBeenCalled();
    });

    it('dispatches a preferences:change event when a non-active locale is clicked', () => {
        const listener = vi.fn();
        window.addEventListener('preferences:change', listener);

        render(
            <LanguageSwitcher
                locale="es"
                currentPath="/es/"
            />
        );
        const link = screen.getByRole('link', { name: 'EN English' });
        const preventNavigation = (event: Event): void => event.preventDefault();
        document.addEventListener('click', preventNavigation);
        fireEvent.click(link);
        document.removeEventListener('click', preventNavigation);

        expect(listener).toHaveBeenCalledTimes(1);
        const event = listener.mock.calls[0]?.[0] as CustomEvent;
        expect(event.detail).toEqual({ kind: 'locale', value: 'en' });

        window.removeEventListener('preferences:change', listener);
    });

    it('does NOT dispatch the event when clicking the already-active locale', () => {
        const listener = vi.fn();
        window.addEventListener('preferences:change', listener);

        render(
            <LanguageSwitcher
                locale="es"
                currentPath="/es/"
            />
        );
        const link = screen.getByRole('link', { name: 'ES Español' });
        link.addEventListener('click', (event) => event.preventDefault());
        fireEvent.click(link);

        expect(listener).not.toHaveBeenCalled();
        window.removeEventListener('preferences:change', listener);
    });

    describe('signed in (HOS-3226, 6.7)', () => {
        const fetchMock = vi.fn();

        beforeEach(() => {
            clearToasts();
            fetchMock.mockReset();
            vi.stubGlobal('fetch', fetchMock);
            rememberAccountLocale({ locale: 'es' });
            writeCachedAuthMe(buildAuthSnapshot({ isAuthenticated: true, id: 'u1' }));
            window.history.replaceState(null, '', '/es/destinos/?a=1#mapa');
            render(
                <LanguageSwitcher
                    locale="es"
                    currentPath="/es/destinos/"
                />
            );
        });

        afterEach(() => {
            vi.unstubAllGlobals();
            window.history.replaceState(null, '', '/');
        });

        const clickEnglish = () =>
            fireEvent.click(screen.getByRole('link', { name: 'EN English' }));

        it('navigates only after the account accepted the language (AC-11)', async () => {
            let release: (value: Response) => void = () => undefined;
            fetchMock.mockReturnValue(
                new Promise<Response>((resolve) => {
                    release = resolve;
                })
            );

            // `false` means the default action (following the link) was prevented.
            expect(clickEnglish()).toBe(false);
            await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
            clickEnglish();
            expect(hardNavigateMock).not.toHaveBeenCalled();
            expect(readAccountLocale()).toBe('es');

            release(new Response('{}'));
            await waitFor(() =>
                expect(hardNavigateMock).toHaveBeenCalledExactlyOnceWith({
                    href: '/en/destinos/?a=1#mapa'
                })
            );
            expect(fetchMock).toHaveBeenCalledTimes(1);
            const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
            expect(url).toBe('https://api.test/api/v1/protected/users/u1');
            expect(JSON.parse(init.body as string)).toEqual({ settings: { languageWeb: 'en' } });
            expect(readAccountLocale()).toBe('en');
            expect(readPreferredLocale()).toBe('en');
        });

        it.each([
            ['the API refuses', () => Promise.resolve(new Response('{}', { status: 500 }))],
            ['the network fails', () => Promise.reject(new Error('down'))]
        ])('shows an error and stays when %s', async (_name, answer) => {
            fetchMock.mockImplementation(answer);
            clickEnglish();
            await waitFor(() => expect(getToasts()).toHaveLength(1));
            expect(getToasts()[0]).toMatchObject({
                type: 'error',
                message: 'No pudimos guardar el idioma en tu cuenta. Intentá de nuevo.'
            });
            expect(hardNavigateMock).not.toHaveBeenCalled();
            expect(readAccountLocale()).toBe('es');
        });

        it("only navigates for an operator inside a customer's account (HOS-354)", async () => {
            writeCachedAuthMe({
                ...buildAuthSnapshot({ isAuthenticated: true, id: 'customer' }),
                actingAs: ACTING_AS
            });

            expect(clickEnglish()).toBe(false);

            await waitFor(() =>
                expect(hardNavigateMock).toHaveBeenCalledExactlyOnceWith({
                    href: '/en/destinos/?a=1#mapa'
                })
            );
            expect(fetchMock).not.toHaveBeenCalled();
            // The next page finds no account language, so nothing sends them back.
            expect(readAccountLocale()).toBeNull();
            expect(readPreferredLocale()).toBe('es');
            expect(readGuestLocaleChoice()).toBeNull();
        });

        it('only follows the link on a listing preview, where nothing can be saved', async () => {
            const band = document.createElement('p');
            band.setAttribute(LISTING_PREVIEW_ATTRIBUTE, '');
            document.body.append(band);
            const isLinkFollowed = vi.fn((event: Event) => {
                const followed = !event.defaultPrevented;
                event.preventDefault();
                return followed;
            });
            document.addEventListener('click', isLinkFollowed);

            clickEnglish();

            document.removeEventListener('click', isLinkFollowed);
            band.remove();
            expect(isLinkFollowed).toHaveReturnedWith(true);
            expect(fetchMock).not.toHaveBeenCalled();
            expect(readAccountLocale()).toBe('es');
        });

        it('treats an unanswered session as signed in when an account language is stored', async () => {
            clearCachedAuthMe();
            fetchMock.mockRejectedValue(new Error('down'));
            clickEnglish();
            await waitFor(() => expect(getToasts()).toHaveLength(1));
            expect(hardNavigateMock).not.toHaveBeenCalled();
        });

        it('asks /auth/me when another tab signed in after this tab cached a guest', async () => {
            signInAsGuest();
            fetchMock.mockImplementation(async (url: string) =>
                url.endsWith('/auth/me')
                    ? Response.json({
                          data: {
                              isAuthenticated: true,
                              actor: { id: 'u1', roles: [], permissions: [] },
                              languageWeb: 'es'
                          }
                      })
                    : new Response('{}')
            );
            expect(clickEnglish()).toBe(false);
            await waitFor(() => expect(hardNavigateMock).toHaveBeenCalledTimes(1));
            expect(fetchMock.mock.calls.map(([url]) => url)).toContain(
                'https://api.test/api/v1/protected/users/u1'
            );
            expect(readAccountLocale()).toBe('en');
        });

        it.each([
            ['ctrl', { ctrlKey: true }],
            ['cmd', { metaKey: true }],
            ['shift', { shiftKey: true }],
            ['alt', { altKey: true }],
            ['middle button', { button: 1 }]
        ])('leaves a %s click to the browser', async (_name, init) => {
            let wasPrevented: boolean | null = null;
            const probe = (event: Event) => {
                wasPrevented = event.defaultPrevented;
                event.preventDefault();
            };
            document.addEventListener('click', probe);
            fireEvent.click(screen.getByRole('link', { name: 'EN English' }), init);
            document.removeEventListener('click', probe);
            await new Promise((resolve) => setTimeout(resolve, 10));
            expect(wasPrevented).toBe(false);
            expect(fetchMock).not.toHaveBeenCalled();
            expect(hardNavigateMock).not.toHaveBeenCalled();
        });

        it('works again after a navigation that did not leave, and after the bfcache', async () => {
            fetchMock.mockImplementation(async () => new Response('{}'));
            clickEnglish();
            await waitFor(() => expect(hardNavigateMock).toHaveBeenCalledTimes(1));
            clickEnglish();
            await waitFor(() => expect(hardNavigateMock).toHaveBeenCalledTimes(2));

            // Frozen by the bfcache while the save was pending.
            fetchMock.mockImplementation(() => new Promise(() => undefined));
            clickEnglish();
            await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
            act(() => {
                window.dispatchEvent(new Event('pageshow'));
            });
            expect(screen.getByRole('group')).not.toHaveAttribute('aria-busy');
            clickEnglish();
            await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(4));
        });

        describe('with unsaved edits', () => {
            /** `true` when the native prompt would appear. */
            const raisesNativePrompt = () =>
                !window.dispatchEvent(new Event('beforeunload', { cancelable: true }));

            beforeEach(() => {
                __resetLeaveWarningRegistry();
                showConfirmationDialogMock.mockReset();
                fetchMock.mockImplementation(async () => new Response('{}'));
                renderHook(() =>
                    useUnsavedChangesGuard({
                        isDirty: true,
                        message: 'm',
                        title: 't',
                        confirmLabel: 'y',
                        cancelLabel: 'n'
                    })
                );
            });
            afterEach(() => __resetLeaveWarningRegistry());

            it('changes nothing when the host stays, and can be used again', async () => {
                showConfirmationDialogMock.mockResolvedValue(false);
                clickEnglish();
                await waitFor(() => expect(showConfirmationDialogMock).toHaveBeenCalledTimes(1));
                await new Promise((resolve) => setTimeout(resolve, 10));
                expect(fetchMock).not.toHaveBeenCalled();
                expect(hardNavigateMock).not.toHaveBeenCalled();
                expect(readAccountLocale()).toBe('es');

                clickEnglish();
                await waitFor(() => expect(showConfirmationDialogMock).toHaveBeenCalledTimes(2));
            });

            it('asks once: the native prompt stays quiet for the confirmed departure', async () => {
                showConfirmationDialogMock.mockResolvedValue(true);
                const prompts: boolean[] = [];
                hardNavigateMock.mockImplementation(() => prompts.push(raisesNativePrompt()));
                expect(raisesNativePrompt()).toBe(true);

                clickEnglish();
                await waitFor(() => expect(hardNavigateMock).toHaveBeenCalledTimes(1));

                expect(showConfirmationDialogMock).toHaveBeenCalledTimes(1);
                expect(prompts).toEqual([false]);
                // The silence expires, so a page that stayed is guarded again.
                vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 1001);
                expect(raisesNativePrompt()).toBe(true);
                vi.restoreAllMocks();
            });

            it('does not ask again for a click the registry already confirmed', async () => {
                showConfirmationDialogMock.mockResolvedValue(true);
                renderHook(() =>
                    useUnsavedChangesGuard({
                        isDirty: true,
                        includeBeforeUnload: false,
                        kind: 'photo-alt',
                        message: 'm',
                        title: 't',
                        confirmLabel: 'y',
                        cancelLabel: 'n'
                    })
                );
                clickEnglish();
                await waitFor(() => expect(hardNavigateMock).toHaveBeenCalledTimes(1));
                expect(showConfirmationDialogMock).toHaveBeenCalledTimes(1);
            });
        });

        it('waits for a session it does not know yet, then follows a guest', async () => {
            clearCachedAuthMe();
            fetchMock.mockResolvedValue(Response.json({ data: { isAuthenticated: false } }));
            clickEnglish();
            await waitFor(() => expect(hardNavigateMock).toHaveBeenCalledTimes(1));
            expect(readPreferredLocale()).toBe('en');
        });
    });

    describe('on the Fotos page with photos missing alt text (HOS-2032)', () => {
        const mountGuard = (): void => {
            renderHook(() =>
                usePhotoAltWarningGuard({
                    locale: 'es',
                    accommodationId: 'acc-language-switch',
                    featuredItem: null,
                    galleryItems: [
                        {
                            id: 'g1',
                            url: 'https://example.com/g1.jpg',
                            publicId: 'g1',
                            isFeatured: false,
                            alt: ''
                        }
                    ]
                })
            );
        };

        beforeEach(() => {
            showConfirmationDialogMock.mockReset();
            window.sessionStorage.clear();
            signInAsGuest();
            __resetLeaveWarningRegistry();
            // jsdom cannot navigate; swallow the default action of the replayed click.
            document.addEventListener('click', swallowNavigation);
        });

        afterEach(() => {
            document.removeEventListener('click', swallowNavigation);
            __resetLeaveWarningRegistry();
            window.sessionStorage.clear();
        });

        function swallowNavigation(event: Event): void {
            if (!event.defaultPrevented) event.preventDefault();
        }

        it('asks before switching language and changes nothing when the host stays', async () => {
            showConfirmationDialogMock.mockResolvedValue(false);
            mountGuard();
            render(
                <LanguageSwitcher
                    locale="es"
                    currentPath="/es/"
                />
            );

            fireEvent.click(screen.getByRole('link', { name: 'EN English' }));
            await waitFor(() => expect(showConfirmationDialogMock).toHaveBeenCalledTimes(1));

            expect(readPreferredLocale()).toBeNull();
        });

        it('persists the locale once the host confirms leaving', async () => {
            showConfirmationDialogMock.mockResolvedValue(true);
            mountGuard();
            render(
                <LanguageSwitcher
                    locale="es"
                    currentPath="/es/"
                />
            );

            fireEvent.click(screen.getByRole('link', { name: 'EN English' }));

            await waitFor(() => expect(readPreferredLocale()).toBe('en'));
            expect(showConfirmationDialogMock).toHaveBeenCalledTimes(1);
        });
    });
});
