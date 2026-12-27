/**
 * @file ListingActionBarButtons.test.tsx
 * @description HOS-2579 US-9 (§6.10): the icon-only mobile action bar.
 * AC-27 (accommodation order + names + primary), AC-28 (experience: no WhatsApp,
 * no Comparar), AC-29 (venue and experience WhatsApp marker), AC-30 (unit half: the accommodation
 * WhatsApp only asks the panel to open, with no network call; the upsell itself
 * is E2E), AC-31 (absent channels are not rendered), AC-32 (venue «Ver carta»),
 * AC-35 (one event per tap, schema-valid) and AC-36 (favorite synced through the
 * shared store).
 *
 * Widths, tap-target sizes and the dock height (AC-33/34) cannot be computed in
 * jsdom; they are E2E (`apps/e2e/tests/guest/guest-13-listing-detail-standard.spec.ts`).
 */
import { AnalyticsEventSchemas } from '@repo/analytics';
import { BarServiceIcon, DEFAULT_DUOTONE_COLOR, ForkKnifeIcon, WhatsappIcon } from '@repo/icons';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ListingActionBarButtonsProps } from '@/components/listing/contact/ListingActionBarButtons';
import { ListingActionBarButtons } from '@/components/listing/contact/ListingActionBarButtons';
import { markListingContactPanelReady } from '@/components/listing/contact/listing-contact-readiness';
import { FavoriteButton } from '@/components/shared/favorite/FavoriteButton.client';
import { onListingContactPanelOpen } from '@/lib/listing-contact/listing-contact-events';
import { initContactLinkTracking } from '@/lib/listing-contact/track-contact-links';
import { resetFavoritesStore } from '@/store/favorites-store';

const conversation = vi.hoisted(() => ({ conversationId: null as string | null }));
vi.mock('@/store/accommodation-conversation-store', () => ({
    useAccommodationConversation: () => conversation
}));

const { trackEvent, readCachedAuthMe, toggle, checkBulk, compareState } = vi.hoisted(() => ({
    trackEvent: vi.fn(),
    readCachedAuthMe: vi.fn(),
    toggle: vi.fn(),
    checkBulk: vi.fn(),
    compareState: { selected: false, entitled: false }
}));

vi.mock('@/lib/analytics/umami-client', () => ({ trackEvent }));
vi.mock('@/lib/auth-cache', () => ({
    readCachedAuthMe: () => readCachedAuthMe(),
    fetchAuthMe: () => Promise.resolve(readCachedAuthMe()),
    writeCachedAuthMe: () => undefined,
    resetInFlightAuthMe: () => undefined
}));
vi.mock('@/lib/api/endpoints-protected', () => ({
    userBookmarksApi: { toggle, checkBulk }
}));
vi.mock('@/store/toast-store', () => ({ addToast: vi.fn() }));
vi.mock('@/hooks/useCompareGuard', () => ({
    useCompareGuard: () => ({
        isInList: () => compareState.selected,
        isLoading: false,
        canCompare: compareState.entitled,
        count: 2,
        maxItems: 4,
        toggle: () => ({ action: 'added', reason: null })
    })
}));

const accommodation: ListingActionBarButtonsProps = {
    vertical: 'accommodation',
    listingId: 'acc-1',
    listingName: 'Casa del Río',
    locale: 'es',
    panelId: 'listing-contact-panel',
    fallbackHref: '#contact',
    primary: { kind: 'inquire' },
    hasWhatsapp: true,
    whatsapp: null,
    phoneHref: 'tel:+5493442000000',
    shareUrl: 'https://hospeda.test/es/alojamientos/casa-del-rio/',
    compare: { planName: 'Plan del catálogo con nombre largo', planCapacity: 4 }
};

const experience: ListingActionBarButtonsProps = {
    ...accommodation,
    vertical: 'experience',
    listingId: 'exp-1',
    listingName: 'Kayak al atardecer',
    hasWhatsapp: false,
    compare: null,
    fallbackHref: '#experience-contact'
};

it.each([
    ['es', ['Chat', 'WhatsApp', 'Llamar', 'Guardar', 'Compartir', 'Comparar']],
    ['en', ['Chat', 'WhatsApp', 'Call', 'Save', 'Share', 'Compare']],
    ['pt', ['Chat', 'WhatsApp', 'Ligar', 'Salvar', 'Compartilhar', 'Comparar']]
] as const)('labels all accommodation dock actions in %s', (locale, labels) => {
    const { container } = render(
        <ListingActionBarButtons
            {...accommodation}
            locale={locale}
        />
    );

    const visibleLabels = Array.from(container.querySelectorAll('[data-action] > .label')).map(
        (node) => node.textContent
    );

    expect(visibleLabels).toEqual(labels);
});

const venue: ListingActionBarButtonsProps = {
    ...accommodation,
    vertical: 'venue',
    listingId: 'ven-1',
    listingName: 'Bar del Puerto',
    hasWhatsapp: false,
    compare: null,
    phoneHref: null,
    fallbackHref: '#venue-contact'
};

it('keeps one row by moving share and compare under «Más» when they do not fit (P-162)', () => {
    const { container } = render(
        <ListingActionBarButtons
            {...venue}
            primary={{ kind: 'menu', href: '#venue-menu', alsoInquire: true }}
            whatsapp={{ mode: 'LOGGED_IN_ONLY' }}
            phoneHref="tel:+5493442000000"
            compare={{}}
        />
    );

    const rowActions = Array.from(
        container.querySelectorAll<HTMLElement>('[data-action-row] > [data-action]')
    ).map((node) => node.dataset.action);
    expect(rowActions).toEqual(['primary', 'inquire', 'whatsapp', 'call', 'favorite', 'more']);
    const toggle = screen.getByRole('button', { name: 'Más acciones' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    // The page's own carta is an in-page link, not a new tab (P-160).
    expect(screen.getByRole('link', { name: 'Ver carta' })).not.toHaveAttribute('target');
});

/** HOS-3107: a 320px phone, where only five controls fit beside the AI button. */
const stubNarrowViewport = (): void => {
    vi.stubGlobal('matchMedia', (query: string) => ({
        matches: query === '(max-width: 347px)',
        media: query,
        addEventListener: () => undefined,
        removeEventListener: () => undefined
    }));
};

const directActions = (container: HTMLElement): (string | undefined)[] =>
    Array.from(container.querySelectorAll<HTMLElement>('[data-action-row] > [data-action]')).map(
        (node) => node.dataset.action
    );

it('moves compare under «Más» on a 320px phone so the AI button cannot cover it', () => {
    stubNarrowViewport();
    const { container } = render(
        <ListingActionBarButtons
            {...venue}
            primary={{ kind: 'menu', href: '#venue-menu', alsoInquire: true }}
            phoneHref="tel:+5493442000000"
            compare={{}}
        />
    );

    expect(directActions(container)).toEqual(['primary', 'inquire', 'call', 'favorite', 'more']);
    expect(container.querySelector('[data-action="more"] [data-action="compare"]')).not.toBeNull();
});

it('also moves favorite under «Más» on a 320px phone with every channel', () => {
    stubNarrowViewport();
    const { container } = render(
        <ListingActionBarButtons
            {...venue}
            primary={{ kind: 'menu', href: '#venue-menu', alsoInquire: true }}
            whatsapp={{ mode: 'LOGGED_IN_ONLY' }}
            phoneHref="tel:+5493442000000"
            compare={{}}
        />
    );

    expect(directActions(container)).toEqual(['primary', 'inquire', 'whatsapp', 'call', 'more']);
    expect(container.querySelector('[data-action="more"] [data-action="favorite"]')).not.toBeNull();
});

it.each([
    'venue',
    'experience'
] as const)('captions the %s inquiry «Consultar» (P-169)', (vertical) => {
    const { container } = render(
        <ListingActionBarButtons
            {...venue}
            vertical={vertical}
        />
    );

    expect(container.querySelector('[data-action="primary"] > .label')).toHaveTextContent(
        'Consultar'
    );
});

const actionsOf = (container: HTMLElement): string[] =>
    Array.from(container.querySelectorAll<HTMLElement>('[data-action]')).map(
        (node) => node.dataset.action ?? ''
    );

/** jsdom cannot navigate to `tel:`/`https:`; the delegated listener still sees the click. */
const blockNavigation = (): void => {
    document.addEventListener('click', (event) => event.preventDefault(), { once: true });
};

const guest = () => ({
    isAuthenticated: false,
    user: null,
    permissions: [],
    roles: [],
    cachedAt: Date.now()
});
const signedIn = () => ({
    isAuthenticated: true,
    user: { id: 'user-1', name: 'Ana', email: 'ana@example.com' },
    permissions: [],
    roles: ['USER'],
    cachedAt: Date.now()
});

beforeEach(() => {
    conversation.conversationId = null;
    trackEvent.mockClear();
    resetFavoritesStore();
    compareState.selected = false;
    compareState.entitled = false;
    readCachedAuthMe.mockReturnValue(guest());
    checkBulk.mockImplementation(({ entityIds }: { entityIds: readonly string[] }) =>
        Promise.resolve({
            ok: true,
            data: {
                checks: Object.fromEntries(
                    entityIds.map((id) => [id, { isBookmarked: false, bookmarkId: null }])
                )
            }
        })
    );
    toggle.mockResolvedValue({ ok: true, data: { toggled: true, bookmark: { id: 'bm-1' } } });
    document.documentElement.dataset.locale = 'es';
    initContactLinkTracking({ document });
});

afterEach(() => {
    vi.unstubAllGlobals();
});

describe('ListingActionBarButtons: render rules', () => {
    it.each([
        false,
        true
    ])('keeps compare metadata inside the 44px dock control (entitled: %s)', (entitled) => {
        readCachedAuthMe.mockReturnValue(signedIn());
        compareState.entitled = entitled;
        const { container } = render(<ListingActionBarButtons {...accommodation} />);

        const compare = screen.getByRole('button', { name: /^Agregar a la comparación/ });
        const island = container.querySelector('[data-action="compare"]');
        expect(island?.firstElementChild?.children).toHaveLength(1);
        expect(island?.firstElementChild?.firstElementChild).toBe(compare);
        expect(island?.lastElementChild).toHaveTextContent('Comparar');
        if (entitled) {
            // HOS-2761: an account that already compares sees its usage, not a plan crown.
            expect(compare.querySelector('.compactUsage')).toHaveTextContent('2/4');
            expect(compare.querySelector('.compactBadge')).toBeNull();
        } else {
            expect(compare.querySelector('.compactBadge')).not.toBeNull();
            expect(compare).toHaveAccessibleName(/Plan del catálogo con nombre largo/);
            fireEvent.click(compare);
            expect(screen.getByRole('dialog')).toHaveTextContent(
                /hasta 4 alojamientos.*Plan del catálogo con nombre largo/
            );
        }
    });

    it('invites a guest to sign up from the dock, with no plan crown (HOS-2761)', async () => {
        render(<ListingActionBarButtons {...accommodation} />);

        const compare = screen.getByRole('button', { name: /^Agregar a la comparación/ });
        await vi.waitFor(() =>
            expect(compare).toHaveAccessibleName(/Iniciá sesión para comparar alojamientos\.$/)
        );
        expect(compare.querySelector('.compactBadge')).toBeNull();
        fireEvent.click(compare);
        const dialog = screen.getByRole('dialog');
        expect(dialog).toHaveTextContent('Iniciá sesión para comparar alojamientos.');
        expect(dialog).not.toHaveTextContent('Plan del catálogo con nombre largo');
    });

    it('links to an existing thread instead of opening the contact panel', () => {
        conversation.conversationId = 'thread-1';
        const receive = vi.fn();
        const unsubscribe = onListingContactPanelOpen(receive);
        const clearReady = markListingContactPanelReady({ panelId: accommodation.panelId });
        try {
            render(<ListingActionBarButtons {...accommodation} />);
            const link = screen.getByRole('link', { name: 'Ver conversación' });
            expect(link).toHaveAttribute('href', '/es/mi-cuenta/consultas/thread-1/');
            expect(link).not.toHaveAttribute('aria-haspopup');
            blockNavigation();
            fireEvent.click(link);
            expect(receive).not.toHaveBeenCalled();
        } finally {
            unsubscribe();
            act(clearReady);
        }
    });
    it('AC-27: accommodation renders the six actions in order, named, with Consultar primary', () => {
        const { container } = render(<ListingActionBarButtons {...accommodation} />);

        expect(actionsOf(container)).toEqual([
            'primary',
            'whatsapp',
            'call',
            'favorite',
            'share',
            'compare'
        ]);
        const consultar = screen.getByRole('link', { name: 'Consultar' });
        expect(consultar).toHaveAttribute('data-action', 'primary');
        // HOS-2607: white with orange, never the orange gradient on the dock.
        expect(consultar.className).not.toContain('btn-gradient');
        expect(consultar.className).toMatch(/primary/);
        expect(screen.getByRole('link', { name: 'Escribir por WhatsApp' })).toBeInTheDocument();
        expect(screen.getByRole('link', { name: 'Llamar' })).toHaveAttribute(
            'href',
            'tel:+5493442000000'
        );
        expect(screen.getByRole('button', { name: 'Compartir' })).toBeInTheDocument();
        expect(
            screen.getByRole('button', { name: /Agregar a la comparación/ })
        ).toBeInTheDocument();
        for (const control of container.querySelectorAll('a, button')) {
            const name = control.getAttribute('aria-label') ?? control.textContent?.trim() ?? '';
            expect(name.length).toBeGreaterThan(0);
        }
    });

    it('AC-27: favorite and compare labels follow their pressed state', async () => {
        compareState.selected = true;
        render(<ListingActionBarButtons {...accommodation} />);

        const compare = screen.getByRole('button', { name: /Quitar de la comparación/ });
        expect(compare).toHaveAttribute('aria-pressed', 'true');
        const favorite = await screen.findByRole('button', { name: 'Guardar en favoritos' });
        expect(favorite).toHaveAttribute('aria-pressed', 'false');
    });

    it('AC-28: an experience shows Consultar, Llamar, Favorito and Compartir, never WhatsApp or Comparar', () => {
        const { container } = render(<ListingActionBarButtons {...experience} />);

        expect(actionsOf(container)).toEqual(['primary', 'call', 'favorite', 'share']);
        expect(screen.queryByRole('link', { name: /WhatsApp/ })).not.toBeInTheDocument();
        expect(container.innerHTML).not.toMatch(/wa\.me|whatsapp/i);
    });

    it('AC-28: an experience ignores the accommodation-only flag and shows WhatsApp only from its own marker (HOS-2709)', () => {
        const { container, rerender } = render(
            <ListingActionBarButtons
                {...experience}
                hasWhatsapp
            />
        );

        expect(actionsOf(container)).not.toContain('whatsapp');

        rerender(
            <ListingActionBarButtons
                {...experience}
                whatsapp={{ mode: 'LOGGED_IN_ONLY' }}
            />
        );
        expect(actionsOf(container)).toContain('whatsapp');
    });

    it('AC-29: the bar never builds a wa.me link, even for a legacy PUBLIC block (HOS-2709)', () => {
        const { container } = render(
            <ListingActionBarButtons
                {...venue}
                whatsapp={{ mode: 'LOGGED_IN_ONLY' }}
            />
        );

        expect(container.innerHTML).not.toMatch(/wa\.me|\+54 9|5493442111111/);
        expect(screen.getByRole('link', { name: 'Escribir por WhatsApp' })).not.toHaveAttribute(
            'target'
        );
    });

    it('HOS-314: the bar WhatsApp glyph is inked by the channel foreground (currentColor)', () => {
        render(<ListingActionBarButtons {...accommodation} />);

        const link = screen.getByRole('link', { name: 'Escribir por WhatsApp' });
        expect(link.className).toContain('whatsapp');
        expect(link.querySelector('svg')).toHaveAttribute('fill', 'currentColor');
    });

    it('AC-29: a venue WhatsApp opens the channels panel on the WhatsApp row', () => {
        const receive = vi.fn();
        const unsubscribe = onListingContactPanelOpen(receive);
        const clearReady = markListingContactPanelReady({ panelId: venue.panelId });
        try {
            render(
                <ListingActionBarButtons
                    {...venue}
                    whatsapp={{ mode: 'LOGGED_IN_ONLY' }}
                />
            );
            const button = screen.getByRole('link', { name: 'Escribir por WhatsApp' });
            expect(button).toHaveAttribute('href', '#venue-contact');
            expect(button).not.toHaveAttribute('data-contact-channel');
            fireEvent.click(button);

            expect(receive).toHaveBeenCalledWith({ origin: 'bar', focus: 'whatsapp' });
        } finally {
            unsubscribe();
            act(clearReady);
        }
    });

    it('AC-29: a venue with no WhatsApp state has no WhatsApp button', () => {
        const { container } = render(<ListingActionBarButtons {...venue} />);

        expect(actionsOf(container)).not.toContain('whatsapp');
    });

    it('AC-30: the accommodation WhatsApp asks the panel to open on WhatsApp and makes no request', () => {
        const fetchSpy = vi.fn();
        vi.stubGlobal('fetch', fetchSpy);
        const receive = vi.fn();
        const unsubscribe = onListingContactPanelOpen(receive);
        const clearReady = markListingContactPanelReady({ panelId: accommodation.panelId });
        try {
            render(<ListingActionBarButtons {...accommodation} />);
            fireEvent.click(screen.getByRole('link', { name: 'Escribir por WhatsApp' }));

            expect(receive).toHaveBeenCalledWith({ origin: 'bar', focus: 'whatsapp' });
            expect(fetchSpy).not.toHaveBeenCalledWith(
                expect.stringMatching(/\/protected\/accommodations\/.+\/whatsapp/),
                expect.anything()
            );
            expect(fetchSpy.mock.calls.some(([url]) => String(url).includes('/whatsapp'))).toBe(
                false
            );
        } finally {
            unsubscribe();
            act(clearReady);
        }
    });

    it('AC-31: without a phone there is no Llamar; without any channel there is no Consultar', () => {
        const { container } = render(
            <ListingActionBarButtons
                {...experience}
                primary={null}
                phoneHref={null}
            />
        );

        expect(actionsOf(container)).toEqual(['favorite', 'share']);
        expect(screen.queryByRole('link', { name: 'Llamar' })).not.toBeInTheDocument();
        expect(screen.queryByRole('link', { name: 'Consultar' })).not.toBeInTheDocument();
    });

    it('AC-31: no bar-owned control is disabled or aria-disabled', () => {
        const { container } = render(<ListingActionBarButtons {...accommodation} />);

        const owned = container.querySelectorAll(
            '[data-action="primary"], [data-action="whatsapp"], [data-action="call"]'
        );
        expect(owned).toHaveLength(3);
        for (const control of owned) {
            expect(control).not.toHaveAttribute('disabled');
            expect(control).not.toHaveAttribute('aria-disabled');
        }
    });

    it('AC-32: a venue with a menu has «Ver carta» in position 1, primary and tagged as the menu', () => {
        const { container } = render(
            <ListingActionBarButtons
                {...venue}
                primary={{ kind: 'menu', href: 'https://bar.test/carta' }}
            />
        );

        expect(actionsOf(container)[0]).toBe('primary');
        const menu = screen.getByRole('link', { name: 'Ver carta' });
        expect(menu).toHaveAttribute('data-action', 'primary');
        expect(menu.className).not.toContain('btn-gradient');
        expect(menu.className).toMatch(/primary/);
        expect(menu).toHaveAttribute('data-contact-channel', 'menu');
        expect(menu).toHaveAttribute('href', 'https://bar.test/carta');
        expect(screen.queryByRole('link', { name: 'Consultar' })).not.toBeInTheDocument();
    });

    it('owner counters: every venue bar link carries the channel and kind the page block uses', () => {
        render(
            <ListingActionBarButtons
                {...venue}
                primary={{ kind: 'menu', href: 'https://bar.test/carta' }}
                whatsapp={{ mode: 'LOGGED_IN_ONLY' }}
                phoneHref="tel:+5493442222222"
            />
        );

        const call = screen.getByRole('link', { name: 'Llamar' });
        expect(call).toHaveAttribute('data-contact-channel', 'phone');
        expect(call).toHaveAttribute('data-interaction-kind', 'PHONE_CLICK');
        // HOS-2709: WhatsApp opens the panel, where the resolved link carries the
        // counter attributes; the bar link itself is never a contact attempt.
        const whatsapp = screen.getByRole('link', { name: 'Escribir por WhatsApp' });
        expect(whatsapp).not.toHaveAttribute('data-contact-channel');
        expect(whatsapp).not.toHaveAttribute('data-interaction-kind');
        // The page's menu button carries no interaction kind (no MENU counter exists).
        const menu = screen.getByRole('link', { name: 'Ver carta' });
        expect(menu).toHaveAttribute('data-contact-channel', 'menu');
        expect(menu).not.toHaveAttribute('data-interaction-kind');
    });

    it('owner counters: every vertical marks its call link as a PHONE_CLICK (HOS-2187)', () => {
        for (const props of [accommodation, experience]) {
            const { unmount } = render(<ListingActionBarButtons {...props} />);
            expect(screen.getByRole('link', { name: 'Llamar' })).toHaveAttribute(
                'data-interaction-kind',
                'PHONE_CLICK'
            );
            unmount();
        }
    });
});

describe('ListingActionBarButtons: analytics (AC-35)', () => {
    const lastPayload = (event: string): unknown =>
        trackEvent.mock.calls.filter(([name]) => name === event).at(-1)?.[1];

    it.each([
        ['Consultar', 'form_open'],
        ['Escribir por WhatsApp', 'whatsapp']
    ] as const)('%s emits exactly one listing_contact_clicked with origin bar', (name, channel) => {
        const clearReady = markListingContactPanelReady({ panelId: accommodation.panelId });
        try {
            render(<ListingActionBarButtons {...accommodation} />);
            fireEvent.click(screen.getByRole('link', { name }));

            expect(trackEvent).toHaveBeenCalledTimes(1);
            const payload = lastPayload('listing_contact_clicked');
            expect(payload).toEqual({
                listing_id: 'acc-1',
                vertical: 'accommodation',
                channel,
                origin: 'bar',
                locale: 'es'
            });
            expect(AnalyticsEventSchemas.listing_contact_clicked.safeParse(payload).success).toBe(
                true
            );
        } finally {
            act(clearReady);
        }
    });

    it('Llamar is reported once, by the delegated listener', () => {
        render(<ListingActionBarButtons {...accommodation} />);
        blockNavigation();
        fireEvent.click(screen.getByRole('link', { name: 'Llamar' }));

        expect(trackEvent).toHaveBeenCalledTimes(1);
        const payload = lastPayload('listing_contact_clicked');
        expect(payload).toEqual({
            listing_id: 'acc-1',
            vertical: 'accommodation',
            channel: 'phone',
            origin: 'bar',
            locale: 'es'
        });
        expect(AnalyticsEventSchemas.listing_contact_clicked.safeParse(payload).success).toBe(true);
    });

    it('a venue WhatsApp tap on the bar opens the panel and reports no channel by itself (HOS-2709)', () => {
        const clearReady = markListingContactPanelReady({ panelId: venue.panelId });
        try {
            render(
                <ListingActionBarButtons
                    {...venue}
                    whatsapp={{ mode: 'LOGGED_IN_ONLY' }}
                />
            );
            blockNavigation();
            fireEvent.click(screen.getByRole('link', { name: 'Escribir por WhatsApp' }));

            const payload = lastPayload('listing_contact_clicked');
            expect(payload).toMatchObject({
                vertical: 'venue',
                channel: 'whatsapp',
                origin: 'bar'
            });
            expect(AnalyticsEventSchemas.listing_contact_clicked.safeParse(payload).success).toBe(
                true
            );
        } finally {
            act(clearReady);
        }
    });

    it('a channel-only Consultar opens the panel without reporting a channel', () => {
        const clearReady = markListingContactPanelReady({ panelId: experience.panelId });
        try {
            render(<ListingActionBarButtons {...experience} />);
            fireEvent.click(screen.getByRole('link', { name: 'Consultar' }));

            expect(trackEvent).not.toHaveBeenCalled();
        } finally {
            act(clearReady);
        }
    });

    it('Favorito emits favorite_added with origin bar', async () => {
        readCachedAuthMe.mockReturnValue(signedIn());
        render(<ListingActionBarButtons {...accommodation} />);

        const favorite = await screen.findByRole('button', { name: 'Guardar en favoritos' });
        await waitFor(() => expect(favorite).not.toBeDisabled());
        fireEvent.click(favorite);

        await waitFor(() => expect(lastPayload('favorite_added')).toBeDefined());
        expect(trackEvent.mock.calls.filter(([name]) => name === 'favorite_added')).toHaveLength(1);
        const payload = lastPayload('favorite_added');
        expect(payload).toMatchObject({
            entity_id: 'acc-1',
            entity_type: 'ACCOMMODATION',
            origin: 'bar'
        });
        expect(AnalyticsEventSchemas.favorite_added.safeParse(payload).success).toBe(true);
    });

    it('Compartir emits listing_shared with origin bar after a native share', async () => {
        const share = vi.fn().mockResolvedValue(undefined);
        vi.stubGlobal('navigator', { ...navigator, share });
        const width = window.innerWidth;
        window.innerWidth = 390;
        try {
            render(<ListingActionBarButtons {...accommodation} />);
            fireEvent.click(screen.getByRole('button', { name: 'Compartir' }));

            await waitFor(() => expect(lastPayload('listing_shared')).toBeDefined());
            expect(trackEvent).toHaveBeenCalledTimes(1);
            const payload = lastPayload('listing_shared');
            expect(payload).toEqual({
                listing_id: 'acc-1',
                vertical: 'accommodation',
                origin: 'bar',
                method: 'native',
                locale: 'es'
            });
            expect(AnalyticsEventSchemas.listing_shared.safeParse(payload).success).toBe(true);
        } finally {
            window.innerWidth = width;
        }
    });
});

describe('ListingActionBarButtons: favorite sync (AC-36)', () => {
    it('toggling the bar heart updates the gallery heart of the same entity without a reload', async () => {
        readCachedAuthMe.mockReturnValue(signedIn());
        render(
            <>
                <div data-testid="gallery">
                    <FavoriteButton
                        entityId="acc-1"
                        entityType="ACCOMMODATION"
                        locale="es"
                        origin="gallery"
                    />
                </div>
                <div data-testid="bar">
                    <ListingActionBarButtons {...accommodation} />
                </div>
            </>
        );

        const gallery = within(screen.getByTestId('gallery')).getByRole('button');
        const bar = await within(screen.getByTestId('bar')).findByRole('button', {
            name: 'Guardar en favoritos'
        });
        await waitFor(() => expect(bar).not.toBeDisabled());
        expect(gallery).toHaveAttribute('aria-pressed', 'false');

        fireEvent.click(bar);

        await waitFor(() => expect(gallery).toHaveAttribute('aria-pressed', 'true'));
        expect(bar).toHaveAttribute('aria-pressed', 'true');
        expect(bar).toHaveAccessibleName('Quitar de favoritos');
    });
});

describe('ListingActionBarButtons: HOS-2607 glyphs', () => {
    /** Markup of an icon exactly as the bar draws it, for a byte comparison. */
    const markupOf = (node: Parameters<typeof renderToStaticMarkup>[0]): string => {
        const host = document.createElement('div');
        host.innerHTML = renderToStaticMarkup(node);
        return host.innerHTML;
    };

    it.each([
        ['food', ForkKnifeIcon],
        ['nightlife', BarServiceIcon]
    ] as const)('a %s venue menu draws its own glyph in «Ver carta»', (glyph, Icon) => {
        // Arrange
        render(
            <ListingActionBarButtons
                {...venue}
                primary={{ kind: 'menu', href: 'https://bar.test/carta', glyph }}
            />
        );

        // Act
        const menu = screen.getByRole('link', { name: 'Ver carta' });

        // Assert
        expect(menu).toHaveAttribute('data-menu-glyph', glyph);
        expect(menu.querySelector('svg')?.outerHTML).toBe(
            markupOf(
                <Icon
                    size={22}
                    weight="bold"
                    aria-hidden="true"
                />
            )
        );
    });

    it('a menu without a glyph keeps the fork and knife', () => {
        render(
            <ListingActionBarButtons
                {...venue}
                primary={{ kind: 'menu', href: 'https://bar.test/carta' }}
            />
        );

        const menu = screen.getByRole('link', { name: 'Ver carta' });
        expect(menu).toHaveAttribute('data-menu-glyph', 'food');
        expect(menu.querySelector('svg')?.outerHTML).toBe(
            markupOf(
                <ForkKnifeIcon
                    size={22}
                    weight="bold"
                    aria-hidden="true"
                />
            )
        );
    });

    it.each([
        ['accommodation (panel)', accommodation],
        ['venue (panel)', { ...venue, whatsapp: { mode: 'LOGGED_IN_ONLY' } } as const]
    ] as const)('WhatsApp on %s is the brand mark, logo-only (white ink depends on it)', (_name, props) => {
        render(<ListingActionBarButtons {...props} />);

        const link = screen.getByRole('link', { name: 'Escribir por WhatsApp' });
        expect(link.querySelector('svg')?.outerHTML).toBe(
            markupOf(
                <WhatsappIcon
                    size={22}
                    aria-hidden="true"
                />
            )
        );
        // No visible text: `--channel-whatsapp-logo` is white, 1.98:1 on the green.
        // (The brand mark's own SVG <title> is not painted, and the svg is aria-hidden.)
        const outsideSvg = link.cloneNode(true) as HTMLElement;
        for (const svg of outsideSvg.querySelectorAll('svg')) svg.remove();
        expect(outsideSvg.textContent?.trim()).toBe('WhatsApp');
        expect(link.querySelector('svg text')).toBeNull();
        expect(link.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
    });

    it('no secondary glyph is duotone: call, favorite, share and compare share one ink', () => {
        render(<ListingActionBarButtons {...accommodation} />);

        const secondaries = ['call', 'favorite', 'share', 'compare'].map((action) => {
            const node = document.querySelector(`[data-action="${action}"]`);
            if (!node) throw new Error(`missing ${action}`);
            return node;
        });
        for (const node of secondaries) {
            const svgs = Array.from(node.querySelectorAll('svg'));
            expect(svgs.length).toBeGreaterThan(0);
            for (const svg of svgs) {
                // The duotone default paints the whole glyph in a fixed blue.
                expect(svg.getAttribute('fill')).toBe('currentColor');
                expect(svg.getAttribute('fill')).not.toBe(DEFAULT_DUOTONE_COLOR);
            }
        }
    });
});
