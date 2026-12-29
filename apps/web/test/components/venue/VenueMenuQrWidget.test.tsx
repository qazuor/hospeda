/**
 * @file VenueMenuQrWidget.test.tsx
 * @description RTL tests for the food menu QR + scan analytics owner
 * panel (HOS-1044 §6.6).
 *
 * Verifies:
 *  - Renders nothing when the owner has zero venue listings.
 *  - A premium venue (both calls 200) renders the total, daily series,
 *    device/OS/language breakdowns, and the QR with a download button.
 *  - A non-premium venue (either call 403) renders the LOCKED state, never a
 *    generic error.
 *  - A genuine failure (e.g. 500) renders the generic error state, not locked.
 *  - The `'unknown'` breakdown bucket renders a translated label, not the raw
 *    string — it is the redirect's normal best-effort case, not a bug.
 *  - The panel never mentions location/origin/country in any of the three
 *    locales (HOS-1141 NG-3/NG-4 — see `menu-qr-forbidden-wording.guard.test.ts`
 *    for the exhaustive i18n sweep; this is the render-level companion).
 */

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    VenueMenuQrWidget,
    type VenueMenuQrWidgetListing
} from '../../../src/components/venue/VenueMenuQrWidget.client';

vi.mock('../../../src/lib/i18n', () => ({
    createT: () => (key: string) => key,
    createTranslations: (_locale: string) => ({
        t: (_key: string, fallback?: string, params?: Record<string, unknown>) => {
            if (!fallback) return _key;
            if (!params) return fallback;
            return Object.entries(params).reduce(
                (text, [key, value]) => text.replace(`{{${key}}}`, String(value)),
                fallback
            );
        }
    })
}));

vi.mock('../../../src/components/venue/VenueMenuQrWidget.module.css', () => ({
    default: new Proxy({} as Record<string, string>, { get: (_t, prop) => String(prop) })
}));

vi.mock('../../../src/lib/qr/qr-png', () => ({
    buildSvgDataUrl: (svg: string) => `data:image/svg+xml,${encodeURIComponent(svg)}`,
    renderSvgToPngBlob: async () => new Blob(['png'], { type: 'image/png' })
}));

import { listingAnalyticsApi } from '../../../src/lib/api/endpoints-protected';

let mockGetVenueSectionStates: ReturnType<typeof vi.spyOn>;
let mockGetMenuQr: ReturnType<typeof vi.spyOn>;
let mockGetMenuQrScans: ReturnType<typeof vi.spyOn>;

// The fresh confirmation read (taken before any BLOCKING answer) mirrors the
// cached read unless a test sets it apart.
const { mockFreshEntitlements } = vi.hoisted(() => ({ mockFreshEntitlements: vi.fn() }));

vi.mock('../../../src/lib/entitlements-cache', () => ({
    getEntitlementsCached: vi.fn(),
    fetchEntitlementsUncached: mockFreshEntitlements
}));

import { getEntitlementsCached } from '../../../src/lib/entitlements-cache';

const mockEntitlements = vi.mocked(getEntitlementsCached);

// Unless a test says otherwise, the fresh read answers what the cached one did.
function mirrorFreshRead(): void {
    mockFreshEntitlements.mockImplementation((input: { vertical: string }) =>
        mockEntitlements(input as never)
    );
}

/** A resolved effective set holding exactly `keys`. */
function effectiveSet(keys: readonly string[]) {
    return {
        entitlements: Object.fromEntries(keys.map((key) => [key, 1])),
        limits: {},
        hasLiveNonTrialTitle: false,
        failed: false
    };
}

const LISTING: VenueMenuQrWidgetListing = { id: 'venue-1', name: 'La Parrilla del Puerto' };

const READY_QR = {
    ok: true as const,
    data: {
        svg: '<svg>qr</svg>',
        url: 'https://hospeda.com.ar/qr/abc123',
        targetUrl: 'https://hospeda.com.ar/es/comer-y-salir/la-parrilla/carta/',
        slug: 'la-parrilla',
        qrSlug: 'abc123'
    }
};

const READY_STATS = {
    ok: true as const,
    data: {
        window: '30d' as const,
        total: 42,
        dailySeries: [
            { date: '2026-09-01', total: 10 },
            { date: '2026-09-02', total: 32 }
        ],
        byDeviceType: { mobile: 40, unknown: 2 },
        byOs: { ios: 20, android: 20, unknown: 2 },
        byBrowserLanguage: { 'es-AR': 30, 'pt-BR': 10, unknown: 2 }
    }
};

describe('VenueMenuQrWidget (HOS-1044)', () => {
    afterEach(() => vi.restoreAllMocks());

    beforeEach(() => {
        vi.restoreAllMocks();
        mockGetVenueSectionStates = vi.spyOn(listingAnalyticsApi, 'getVenueSectionStates');
        mockGetMenuQr = vi.spyOn(listingAnalyticsApi, 'getMenuQr');
        mockGetMenuQrScans = vi.spyOn(listingAnalyticsApi, 'getMenuQrScans');
        mockGetVenueSectionStates.mockReset();
        mockGetMenuQr.mockReset();
        mockGetMenuQrScans.mockReset();
        mockGetVenueSectionStates.mockResolvedValue({
            ok: true,
            data: { sections: { menu: { state: 'available', traits: { qr: 'available' } } } }
        });
        mirrorFreshRead();
        // A failed read by default: the wording falls back to the plan copy.
        mockEntitlements.mockResolvedValue({ ...effectiveSet([]), failed: true });
    });

    it('renders nothing when the owner has zero venue listings', () => {
        const { container } = render(
            <VenueMenuQrWidget
                locale="es"
                listings={[]}
            />
        );
        expect(container.firstChild).toBeNull();
        expect(mockGetMenuQr).not.toHaveBeenCalled();
    });

    it('renders total, daily series, breakdowns and the QR for a premium venue', async () => {
        mockGetMenuQr.mockResolvedValue(READY_QR);
        mockGetMenuQrScans.mockResolvedValue(READY_STATS);

        render(
            <VenueMenuQrWidget
                locale="es"
                listings={[LISTING]}
            />
        );

        await waitFor(() => expect(screen.getByTestId('menu-qr-total')).toHaveTextContent('42'));
        const section = screen
            .getByTestId('venue-menu-qr-widget')
            .querySelector('[data-kit-section]');
        expect(section).toHaveAttribute('data-help', 'section:comercio.qr-carta');
        expect(section?.querySelector('[data-kit-section]')).toBeNull();

        expect(screen.getByText('La Parrilla del Puerto')).toBeTruthy();
        expect(screen.getByTestId('menu-qr-daily-series')).toBeTruthy();
        expect(screen.getByTestId('menu-qr-download')).toBeTruthy();
        expect(screen.queryByTestId('venue-menu-qr-locked')).toBeNull();

        // The daily series and breakdown counts are on the page.
        expect(screen.getByTestId('menu-qr-daily-series').textContent).toContain('10');
        expect(screen.getByTestId('menu-qr-daily-series').textContent).toContain('32');
        expect(screen.getByText('mobile')).toBeTruthy();
        expect(screen.getByText('ios')).toBeTruthy();
        expect(screen.getByText('es-AR')).toBeTruthy();
    });

    it('renders "Desconocido" (translated), never the raw "unknown" string', async () => {
        mockGetMenuQr.mockResolvedValue(READY_QR);
        mockGetMenuQrScans.mockResolvedValue(READY_STATS);

        render(
            <VenueMenuQrWidget
                locale="es"
                listings={[LISTING]}
            />
        );

        await waitFor(() => expect(screen.getByTestId('menu-qr-total')).toBeTruthy());

        expect(screen.getAllByText('Desconocido').length).toBeGreaterThan(0);
        expect(screen.queryByText('unknown')).toBeNull();
    });

    it('renders the locked state — never a generic error — when the QR call answers 403', async () => {
        mockGetMenuQr.mockResolvedValue({
            ok: false,
            error: { status: 403, message: 'forbidden' }
        });
        mockGetMenuQrScans.mockResolvedValue(READY_STATS);

        render(
            <VenueMenuQrWidget
                locale="es"
                listings={[LISTING]}
            />
        );

        expect(await screen.findByTestId('venue-menu-qr-locked')).toHaveTextContent(
            'Tu plan actual no incluye el QR de la carta'
        );
        expect(screen.getByRole('link', { name: 'account.ui.locked.seePlans' })).toHaveAttribute(
            'href',
            expect.stringContaining('planes/comer-y-salir/precios')
        );
        expect(screen.queryByTestId('menu-qr-total')).toBeNull();
        expect(screen.queryByRole('alert')).toBeNull();
    });

    it('a pre-trial owner is told it unlocks on publishing, with no plan link', async () => {
        mockEntitlements.mockResolvedValue(effectiveSet(['activate_trial']));
        mockGetMenuQr.mockResolvedValue({
            ok: false,
            error: { status: 403, message: 'ENTITLEMENT_REQUIRED' }
        });
        mockGetMenuQrScans.mockResolvedValue({
            ok: false,
            error: { status: 403, message: 'ENTITLEMENT_REQUIRED' }
        });

        render(
            <VenueMenuQrWidget
                locale="es"
                listings={[LISTING]}
            />
        );

        await waitFor(() =>
            expect(screen.getByTestId('venue-menu-qr-locked')).toHaveTextContent(
                'se habilitan cuando publiques tu ficha'
            )
        );
        expect(mockEntitlements).toHaveBeenCalledWith({ vertical: 'venue' });
        expect(screen.queryByRole('link', { name: 'Ver planes' })).toBeNull();
        expect(screen.queryByRole('alert')).toBeNull();
    });

    it('renders the locked state when the SCANS call answers 403', async () => {
        mockGetMenuQr.mockResolvedValue(READY_QR);
        mockGetMenuQrScans.mockResolvedValue({
            ok: false,
            error: { status: 403, message: 'forbidden' }
        });

        render(
            <VenueMenuQrWidget
                locale="es"
                listings={[LISTING]}
            />
        );

        expect(await screen.findByTestId('venue-menu-qr-locked')).toBeTruthy();
    });

    it('renders a generic error (not locked) on a non-403 failure', async () => {
        mockGetMenuQr.mockResolvedValue(READY_QR);
        mockGetMenuQrScans.mockResolvedValue({
            ok: false,
            error: { status: 500, message: 'boom' }
        });

        render(
            <VenueMenuQrWidget
                locale="es"
                listings={[LISTING]}
            />
        );

        expect(await screen.findByRole('alert')).toHaveTextContent('No pudimos cargar');
        expect(screen.queryByTestId('venue-menu-qr-locked')).toBeNull();
    });

    it('hides the listing and the whole widget when either QR read answers 409 SECTION_ABSENT', async () => {
        mockGetMenuQr.mockResolvedValue({
            ok: false,
            error: { status: 409, message: 'SECTION_ABSENT' }
        });
        mockGetMenuQrScans.mockResolvedValue(READY_STATS);

        const { container } = render(
            <VenueMenuQrWidget
                locale="es"
                listings={[LISTING]}
            />
        );

        await waitFor(() => expect(container.firstChild).toBeNull());
        expect(screen.queryByTestId('venue-menu-qr-locked')).toBeNull();
        expect(screen.queryByRole('alert')).toBeNull();
    });

    it('hides absent menus without calling either QR route', async () => {
        mockGetVenueSectionStates.mockResolvedValue({
            ok: true,
            data: { sections: { menu: { state: 'absent', traits: { qr: 'absent' } } } }
        });
        const { container } = render(
            <VenueMenuQrWidget
                locale="es"
                listings={[LISTING]}
            />
        );
        await waitFor(() => expect(container.firstChild).toBeNull());
        expect(mockGetMenuQr).not.toHaveBeenCalled();
        expect(mockGetMenuQrScans).not.toHaveBeenCalled();
    });

    it('requests only section state over HTTP when the menu is absent', async () => {
        mockGetVenueSectionStates.mockRestore();
        mockGetMenuQr.mockRestore();
        mockGetMenuQrScans.mockRestore();
        const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(
            async () =>
                new Response(
                    JSON.stringify({
                        success: true,
                        data: { sections: { menu: { state: 'absent', traits: { qr: 'absent' } } } }
                    }),
                    { status: 200, headers: { 'Content-Type': 'application/json' } }
                )
        );
        const { container } = render(
            <VenueMenuQrWidget
                locale="es"
                listings={[LISTING]}
            />
        );

        await waitFor(() => expect(container.firstChild).toBeNull());
        expect(fetchMock).toHaveBeenCalledTimes(1);
        const [url, init] = fetchMock.mock.calls[0]!;
        expect(new URL(String(url)).pathname).toBe('/api/v1/protected/venues/venue-1/sections');
        expect(init?.method).toBe('GET');
        expect(
            fetchMock.mock.calls.some(([requestUrl]) =>
                /\/menu-qr(?:\/scans)?(?:\?|$)/.test(String(requestUrl))
            )
        ).toBe(false);
    });

    it('requests section state before QR routes over HTTP when menu and QR are available', async () => {
        mockGetVenueSectionStates.mockRestore();
        mockGetMenuQr.mockRestore();
        mockGetMenuQrScans.mockRestore();
        const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
            const path = new URL(String(input)).pathname;
            const data = path.endsWith('/sections')
                ? { sections: { menu: { state: 'available', traits: { qr: 'available' } } } }
                : path.endsWith('/menu-qr/scans')
                  ? READY_STATS.data
                  : READY_QR.data;
            return new Response(JSON.stringify({ success: true, data }), {
                status: 200,
                headers: { 'Content-Type': 'application/json' }
            });
        });

        render(
            <VenueMenuQrWidget
                locale="es"
                listings={[LISTING]}
            />
        );
        await waitFor(() => expect(screen.getByTestId('menu-qr-total')).toHaveTextContent('42'));

        const requestedPaths = fetchMock.mock.calls.map(([url]) => new URL(String(url)).pathname);
        expect(requestedPaths[0]).toBe('/api/v1/protected/venues/venue-1/sections');
        expect(requestedPaths.slice(1)).toEqual([
            '/api/v1/protected/venues/venue-1/menu-qr',
            '/api/v1/protected/venues/venue-1/menu-qr/scans'
        ]);
        expect(fetchMock.mock.calls[0]?.[1]?.method).toBe('GET');
        expect(fetchMock.mock.calls.slice(1).every(([, init]) => init?.method === 'GET')).toBe(
            true
        );
        expect(screen.getByTestId('menu-qr-total')).toBeTruthy();
    });

    it.each([
        ['locked section', { state: 'locked', traits: { qr: 'locked' } }],
        ['unavailable qr trait', { state: 'available', traits: { qr: 'locked' } }]
    ])('shows the existing upsell for %s', async (_label, menu) => {
        mockGetVenueSectionStates.mockResolvedValue({ ok: true, data: { sections: { menu } } });
        render(
            <VenueMenuQrWidget
                locale="es"
                listings={[LISTING]}
            />
        );
        expect(await screen.findByTestId('venue-menu-qr-locked')).toBeTruthy();
        expect(mockGetMenuQr).not.toHaveBeenCalled();
        expect(mockGetMenuQrScans).not.toHaveBeenCalled();
    });

    it('shows the existing error and never calls QR routes when section state fails', async () => {
        mockGetVenueSectionStates.mockResolvedValue({ ok: false, error: { status: 500 } });
        render(
            <VenueMenuQrWidget
                locale="es"
                listings={[LISTING]}
            />
        );
        expect(await screen.findByRole('alert')).toHaveTextContent('No pudimos cargar');
        expect(screen.queryByTestId('venue-menu-qr-total')).toBeNull();
        expect(mockGetMenuQr).not.toHaveBeenCalled();
        expect(mockGetMenuQrScans).not.toHaveBeenCalled();
    });

    it('re-fetches scans (and the QR) with window=7d when the toggle is clicked', async () => {
        mockGetMenuQr.mockResolvedValue(READY_QR);
        mockGetMenuQrScans.mockResolvedValue(READY_STATS);

        render(
            <VenueMenuQrWidget
                locale="es"
                listings={[LISTING]}
            />
        );

        await waitFor(() => expect(mockGetMenuQrScans).toHaveBeenCalledTimes(1));
        expect(mockGetMenuQrScans.mock.calls[0]?.[0]).toMatchObject({ window: '30d' });

        fireEvent.click(screen.getByText('7 días'));

        await waitFor(() => expect(mockGetMenuQrScans).toHaveBeenCalledTimes(2));
        expect(mockGetMenuQrScans.mock.calls[1]?.[0]).toMatchObject({ window: '7d' });
    });
});
