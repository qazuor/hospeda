/**
 * @file LanguageNotice.test.tsx
 * @description The guest language notice (HOS-3226, 6.9, AC-9).
 */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const resolveSessionMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/auth-cache', () => ({
    resolveSession: resolveSessionMock,
    resetInFlightAuthMe: () => undefined
}));

import {
    LANGUAGE_NOTICE_DISMISSED_KEY,
    LanguageNotice
} from '@/components/shared/preferences/LanguageNotice.client';
import { buildLanguageNoticeCopy } from '@/lib/language-notice-copy';
import {
    readGuestLocaleChoice,
    readPreferredLocale,
    rememberPreferredLocale
} from '@/lib/locale-preference';
import { clearPreferredLocaleCookie, setBrowserLanguages } from '../../../helpers/visitor-language';

const copy = buildLanguageNoticeCopy();
const GUEST = { isAuthenticated: false, isConfirmed: true };

/** Head of a page translated into these languages. */
function setHead({
    alternates = ['es', 'en', 'pt'],
    canonical
}: {
    alternates?: string[];
    canonical?: string;
} = {}) {
    document.head.innerHTML =
        alternates
            .map((l) => `<link rel="alternate" hreflang="${l}" href="https://x/${l}/">`)
            .join('') +
        (canonical ? `<link rel="canonical" href="https://hospeda.com.ar${canonical}">` : '');
}

async function renderNotice(locale: 'es' | 'en' | 'pt' = 'pt') {
    const view = render(
        <LanguageNotice
            locale={locale}
            copy={copy}
        />
    );
    await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
    });
    return view;
}

beforeEach(() => {
    localStorage.clear();
    clearPreferredLocaleCookie();
    resolveSessionMock.mockReset().mockResolvedValue(GUEST);
    window.history.replaceState(null, '', '/pt/destinos/?a=1#mapa');
    setHead();
    setBrowserLanguages(['es-AR']);
});
afterEach(() => {
    vi.restoreAllMocks();
    document.head.innerHTML = '';
    window.history.replaceState(null, '', '/');
});

describe('LanguageNotice', () => {
    it('is absent from the server HTML', () => {
        expect(
            renderToString(
                <LanguageNotice
                    locale="pt"
                    copy={copy}
                />
            )
        ).toBe('');
    });

    it("offers the same page in the visitor's language, written in it", async () => {
        await renderNotice();
        expect(screen.getByText('Esta página está disponible en español')).toBeInTheDocument();
        const link = screen.getByRole('link', { name: 'Ver en español' });
        expect(link).toHaveAttribute('href', '/es/destinos/?a=1#mapa');
        expect(screen.getByRole('region')).toHaveAttribute('lang', 'es');
    });

    it.each([
        ['en-US', 'View in English'],
        ['pt-BR', 'Ver em português']
    ])('speaks to a %s browser', async (language, name) => {
        window.history.replaceState(null, '', '/es/destinos/');
        setBrowserLanguages([language]);
        await renderNotice('es');
        expect(screen.getByRole('link', { name })).toBeInTheDocument();
    });

    it('remembers the choice when accepted', async () => {
        await renderNotice();
        const swallow = (event: Event) => event.preventDefault();
        document.addEventListener('click', swallow);
        fireEvent.click(screen.getByRole('link'));
        document.removeEventListener('click', swallow);
        expect(readPreferredLocale()).toBe('es');
        expect(readGuestLocaleChoice()).toBe('es');
    });

    it('never comes back once dismissed (AC-9)', async () => {
        const { unmount } = await renderNotice();
        fireEvent.click(screen.getByRole('button', { name: 'Cerrar el aviso de idioma' }));
        expect(screen.queryByRole('region')).toBeNull();
        expect(localStorage.getItem(LANGUAGE_NOTICE_DISMISSED_KEY)).not.toBeNull();
        unmount();
        await renderNotice();
        expect(screen.queryByRole('region')).toBeNull();
    });

    it('announces itself politely after the empty live region is mounted', async () => {
        await renderNotice();
        const status = screen.getByRole('status');
        expect(status).toBeEmptyDOMElement();
        await waitFor(() =>
            expect(status).toHaveTextContent('Esta página está disponible en español')
        );
        expect(screen.getByRole('region')).toHaveAccessibleName(
            'Esta página está disponible en español'
        );
    });

    it('returns the focus to where the visitor was when dismissed', async () => {
        render(<button type="button">before</button>);
        await renderNotice();
        const before = screen.getByRole('button', { name: 'before' });
        before.focus();
        screen.getByRole('link').focus();
        const close = screen.getByRole('button', { name: 'Cerrar el aviso de idioma' });
        close.focus();
        fireEvent.click(close);
        expect(before).toHaveFocus();
    });

    it('moves the focus to the main content when there is nowhere to return', async () => {
        render(<main id="main-content" />);
        await renderNotice();
        fireEvent.click(screen.getByRole('button', { name: 'Cerrar el aviso de idioma' }));
        expect(screen.getByRole('main')).toHaveFocus();
    });

    it('waits for the session, then shows', async () => {
        let release: (value: unknown) => void = () => undefined;
        resolveSessionMock.mockReturnValue(
            new Promise((resolve) => {
                release = resolve;
            })
        );
        await renderNotice();
        expect(screen.queryByRole('region')).toBeNull();
        release(GUEST);
        await waitFor(() => expect(screen.getByRole('region')).toBeInTheDocument());
    });

    it.each([
        ['a signed-in user', { isAuthenticated: true, isConfirmed: true }],
        ['an unanswered session', { isAuthenticated: false, isConfirmed: false }]
    ])('is not shown to %s', async (_name, session) => {
        resolveSessionMock.mockResolvedValue(session);
        await renderNotice();
        expect(screen.queryByRole('region')).toBeNull();
    });

    it('is not shown when the visitor chose this language in the switcher', async () => {
        rememberPreferredLocale({ locale: 'pt' });
        await renderNotice();
        expect(screen.queryByRole('region')).toBeNull();
    });

    it('is not shown on a page with no translation', async () => {
        setHead({ alternates: [], canonical: '/pt/destinos/' });
        await renderNotice();
        expect(screen.queryByRole('region')).toBeNull();
    });

    it('is not shown on a Spanish-only page', async () => {
        window.history.replaceState(null, '', '/es/presentacion/');
        setBrowserLanguages(['en']);
        await renderNotice('es');
        expect(screen.queryByRole('region')).toBeNull();
    });

    it('is shown on an untranslated variant whose original is in the visitor language', async () => {
        setHead({ alternates: [], canonical: '/es/destinos/' });
        await renderNotice();
        expect(screen.getByRole('region')).toBeInTheDocument();
    });
});
