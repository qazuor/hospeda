/**
 * HOS-992: the account's saved admin language must drive the panel's copy.
 */
import { useTranslations } from '@repo/i18n';
import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LocaleSettledGate } from '@/components/layout/LocaleSettledGate';
import {
    AdminLocaleProvider,
    LOCALE_SETTLE_TIMEOUT_MS,
    resolveAdminLocale
} from '@/contexts/admin-locale-context';

const profileState = vi.hoisted(() => ({
    data: undefined as { settings?: Record<string, unknown> } | undefined,
    isPending: false
}));

vi.mock('@/hooks/use-user-profile', () => ({
    useUserProfile: () => ({ data: profileState.data, isPending: profileState.isPending })
}));
vi.mock('@/lib/locale', () => ({ getSupportedLocales: () => ['es', 'en', 'pt'] }));
vi.mock('@/env', () => ({ env: { VITE_DEFAULT_LOCALE: 'es' } }));

/** Renders a key from the shared catalog through the argument-less hook. */
function Probe() {
    const { t, locale } = useTranslations();
    return (
        <p
            data-testid="probe"
            data-locale={locale}
        >
            {t('ui.pages.mySettings')}
        </p>
    );
}

const renderProvider = ({ initialLanguage }: { initialLanguage: string | null }) =>
    render(
        <AdminLocaleProvider
            userId="u1"
            initialLanguage={initialLanguage}
        >
            <Probe />
        </AdminLocaleProvider>
    );

describe('AdminLocaleProvider', () => {
    beforeEach(() => {
        profileState.data = undefined;
        profileState.isPending = false;
    });

    it('renders the session language on first paint, before the profile loads', () => {
        renderProvider({ initialLanguage: 'en' });

        expect(screen.getByTestId('probe').textContent).toBe('My Settings');
    });

    it('renders Portuguese when that is the stored preference', () => {
        profileState.data = { settings: { languageAdmin: 'pt' } };
        renderProvider({ initialLanguage: null });

        expect(screen.getByTestId('probe').getAttribute('data-locale')).toBe('pt');
        expect(screen.getByTestId('probe').textContent).not.toBe('Mi Configuración');
    });

    it('switches the rendered copy when the saved profile changes', () => {
        profileState.data = { settings: { languageAdmin: 'es' } };
        const { rerender } = renderProvider({ initialLanguage: 'es' });
        expect(screen.getByTestId('probe').textContent).toBe('Mi Configuración');

        profileState.data = { settings: { languageAdmin: 'en' } };
        rerender(
            <AdminLocaleProvider
                userId="u1"
                initialLanguage="es"
            >
                <Probe />
            </AdminLocaleProvider>
        );

        expect(screen.getByTestId('probe').textContent).toBe('My Settings');
    });

    it('prefers the live profile over a stale session value', () => {
        profileState.data = { settings: { languageAdmin: 'es' } };
        renderProvider({ initialLanguage: 'en' });

        expect(screen.getByTestId('probe').textContent).toBe('Mi Configuración');
    });

    it('keeps <html lang> in sync with the active locale', () => {
        profileState.data = { settings: { languageAdmin: 'pt' } };
        renderProvider({ initialLanguage: null });

        expect(document.documentElement.lang).toBe('pt');
    });

    it('restores <html lang> to the default locale on unmount', () => {
        profileState.data = { settings: { languageAdmin: 'pt' } };
        const { unmount } = renderProvider({ initialLanguage: null });
        expect(document.documentElement.lang).toBe('pt');

        unmount();

        expect(document.documentElement.lang).toBe('es');
    });

    it('stays on the default locale when nothing is stored', () => {
        renderProvider({ initialLanguage: null });

        expect(screen.getByTestId('probe').textContent).toBe('Mi Configuración');
    });
});

describe('LocaleSettledGate (HOS-2788)', () => {
    const renderGated = ({ userId }: { userId: string | undefined }) =>
        render(
            <AdminLocaleProvider
                userId={userId}
                initialLanguage="es"
            >
                <LocaleSettledGate>
                    <Probe />
                </LocaleSettledGate>
            </AdminLocaleProvider>
        );

    beforeEach(() => {
        profileState.data = undefined;
        profileState.isPending = false;
    });

    it('paints nothing in the session language while the profile is still loading', () => {
        profileState.isPending = true;
        renderGated({ userId: 'u1' });

        expect(screen.getByTestId('locale-pending')).toBeTruthy();
        expect(screen.queryByTestId('probe')).toBeNull();
    });

    it('paints the screen straight in the saved language once the profile has loaded', () => {
        profileState.data = { settings: { languageAdmin: 'en' } };
        renderGated({ userId: 'u1' });

        expect(screen.queryByTestId('locale-pending')).toBeNull();
        expect(screen.getByTestId('probe').textContent).toBe('My Settings');
    });

    it('does not wait for a profile that cannot load without a user id', () => {
        profileState.isPending = true;
        renderGated({ userId: undefined });

        expect(screen.queryByTestId('locale-pending')).toBeNull();
        expect(screen.getByTestId('probe')).toBeTruthy();
    });

    describe('when the profile request hangs', () => {
        beforeEach(() => {
            vi.useFakeTimers();
        });
        afterEach(() => {
            vi.useRealTimers();
        });

        it('keeps the placeholder before the ceiling and renders in the session language after it', () => {
            profileState.isPending = true;
            renderGated({ userId: 'u1' });

            act(() => {
                vi.advanceTimersByTime(LOCALE_SETTLE_TIMEOUT_MS - 1);
            });
            expect(screen.getByTestId('locale-pending')).toBeTruthy();

            act(() => {
                vi.advanceTimersByTime(1);
            });
            expect(screen.queryByTestId('locale-pending')).toBeNull();
            expect(screen.getByTestId('probe').textContent).toBe('Mi Configuración');
        });
    });

    it('renders the screen when there is no provider at all', () => {
        render(
            <LocaleSettledGate>
                <Probe />
            </LocaleSettledGate>
        );

        expect(screen.getByTestId('probe')).toBeTruthy();
    });
});

describe('resolveAdminLocale', () => {
    const base = { supportedLocales: ['es', 'en', 'pt'], defaultLocale: 'es' } as const;

    it('falls back to the legacy single `language` field', () => {
        expect(resolveAdminLocale({ ...base, profileSettings: { language: 'pt' } })).toBe('pt');
    });

    it('ignores an unsupported stored value', () => {
        expect(resolveAdminLocale({ ...base, initialLanguage: 'fr' })).toBe('es');
    });
});
