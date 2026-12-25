/**
 * HOS-3217 F2: the entry gate of the stats page. The token leaves the address bar
 * before any request, travels only in a POST body, a refused token falls back to
 * the public view, and a valid one opens the detailed mode with exact figures.
 */
import es from '@repo/i18n/locales/es/public-stats.json';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
    ACCESS_HANDOFF_KEY,
    PublicStatsAccessGate
} from '../../../src/components/stats/PublicStatsAccessGate.client';
import type { PublicStatsCopy } from '../../../src/components/stats/StatsScopeView';

vi.mock('../../../src/components/stats/PublicStatsDashboard.module.css', () => ({
    default: new Proxy({} as Record<string, string>, { get: (_t, prop) => String(prop) })
}));

const copy = es as unknown as PublicStatsCopy;
const detail = es.detail as never;
const TOKEN = 'hst_abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG';
const fetchMock = vi.fn();

const session = {
    label: 'Hotel Sol',
    expiresAt: '2027-01-20T10:00:00.000Z',
    today: '2026-12-24',
    ranges: [
        { key: 'last30d', from: '2026-11-24', to: '2026-12-23' },
        { key: 'yesterday', from: '2026-12-23', to: '2026-12-23' }
    ]
};
const detailView = {
    scope: 'all',
    from: '2026-11-24',
    to: '2026-12-23',
    unit: 'day',
    generatedAt: '2026-12-24T15:00:00.000Z',
    degraded: false,
    trackingModeHistory: [],
    metrics: {
        visitors: { value: 2347, points: [{ t: '2026-12-01', value: 80 }] },
        pages: { rows: [{ key: '/es/alojamientos/casa/', value: 55, sharePct: 40 }] },
        bounceRate: { value: 37 }
    }
};
const publicView = {
    snapshotDate: '2026-12-23',
    generatedAt: '2026-12-24T05:50:00.000Z',
    range: { key: 'last30d', from: '2026-11-24', to: '2026-12-23' },
    trackingModeHistory: [],
    scopes: { all: { visitors: { value: 2300, approximate: true } } }
};

const reply = (status: number, data?: unknown) => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => ({ data })
});

/** Routes by URL: session, query, public snapshot. */
function serve({ sessionStatus = 200 }: { sessionStatus?: number } = {}) {
    fetchMock.mockImplementation(async (url: string) => {
        if (url.endsWith('/stats-access/session')) {
            return reply(sessionStatus, sessionStatus === 200 ? session : undefined);
        }
        if (url.endsWith('/stats-access/query')) return reply(200, detailView);
        if (url.includes('/stats-snapshot')) return reply(200, publicView);
        throw new Error(`unexpected ${url}`);
    });
}

const renderGate = () =>
    render(
        <>
            <p id="stats-lede">{es.lede}</p>
            <p id="stats-footer-note">{es.footerNote}</p>
            <PublicStatsAccessGate
                locale="es"
                copy={copy}
                detail={detail}
                apiUrl="https://api.test"
                whatsappUrl="https://wa.me/1?text=hola"
            />
        </>
    );

beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
    delete (window as unknown as Record<string, unknown>)[ACCESS_HANDOFF_KEY];
    window.history.replaceState(null, '', '/es/estadisticas/');
});

describe('PublicStatsAccessGate', () => {
    it('stops claiming the figures are rounded while the detailed mode is open', async () => {
        serve();
        window.history.replaceState(null, '', `/es/estadisticas/#acceso=${TOKEN}`);
        renderGate();
        await screen.findByTestId('detail-banner');
        await waitFor(() =>
            expect(document.getElementById('stats-lede')?.textContent).toBe(es.detail.lede)
        );

        const lede = document.getElementById('stats-lede')?.textContent ?? '';
        const note = document.getElementById('stats-footer-note')?.textContent ?? '';
        expect(lede).toBe(es.detail.lede);
        expect(note).toBe(es.detail.footerNote);
        expect(`${lede} ${note}`.toLowerCase()).not.toContain('redondeadas');
        expect(`${lede} ${note}`.toLowerCase()).not.toContain('cifras significativas');
    });

    it('explains that the detailed contacts card counts more than WhatsApp and phone', async () => {
        serve();
        const base = fetchMock.getMockImplementation();
        fetchMock.mockImplementation(async (url: string) =>
            url.endsWith('/stats-access/query')
                ? reply(200, {
                      ...detailView,
                      metrics: { ...detailView.metrics, contactClicks: { value: 18 } }
                  })
                : base?.(url)
        );
        window.history.replaceState(null, '', `/es/estadisticas/#acceso=${TOKEN}`);
        renderGate();
        const card = await screen.findByTestId('stats-card-contactClicks');
        expect(card).toHaveTextContent(es.detail.contactClicksHelp);
        expect(card).not.toHaveTextContent(es.cards.contactClicks.help);
    });

    it('keeps the rounding copy in the public view', async () => {
        serve();
        renderGate();
        await screen.findByTestId('stats-cta');

        expect(document.getElementById('stats-lede')?.textContent).toBe(es.lede);
        expect(document.getElementById('stats-footer-note')?.textContent).toBe(es.footerNote);
    });

    it('strips #acceso= from the address bar before the first request, keeping the rest', async () => {
        const seenAtFirstFetch: string[] = [];
        fetchMock.mockImplementation(async (url: string) => {
            seenAtFirstFetch.push(window.location.href);
            return url.endsWith('/session') ? reply(200, session) : reply(200, detailView);
        });
        window.history.replaceState(null, '', `/es/estadisticas/?rango=last7d#acceso=${TOKEN}&x=1`);

        renderGate();
        await screen.findByTestId('detail-banner');

        expect(new URL(seenAtFirstFetch[0] ?? '').hash).toBe('#x=1');
        expect(seenAtFirstFetch[0]).not.toContain(TOKEN);
        expect(window.location.search).toBe('?rango=last7d');
        expect(window.location.href).not.toContain(TOKEN);
    });

    it('takes the token from the handoff the head script left, once, and deletes it', async () => {
        serve();
        (window as unknown as Record<string, unknown>)[ACCESS_HANDOFF_KEY] = TOKEN;
        renderGate();

        expect(await screen.findByTestId('detail-banner')).toBeInTheDocument();
        expect((window as unknown as Record<string, unknown>)[ACCESS_HANDOFF_KEY]).toBeUndefined();
    });

    it('does not accept the query form: ?acceso= is no link', async () => {
        serve();
        window.history.replaceState(null, '', `/es/estadisticas/?acceso=${TOKEN}`);
        renderGate();

        expect(await screen.findByTestId('stats-cta')).toBeInTheDocument();
        expect(screen.queryByTestId('detail-banner')).not.toBeInTheDocument();
        expect(fetchMock.mock.calls.every(([u]) => String(u).includes('stats-snapshot'))).toBe(
            true
        );
    });

    it('sends the token only in a POST body: never in a URL, a header or the Referer', async () => {
        serve();
        window.history.replaceState(null, '', `/es/estadisticas/#acceso=${TOKEN}`);
        renderGate();
        await screen.findByTestId('stats-value-visitors');

        expect(fetchMock.mock.calls.length).toBeGreaterThanOrEqual(2);
        for (const [url, init] of fetchMock.mock.calls as [string, RequestInit][]) {
            expect(url).not.toContain(TOKEN);
            expect(init.method).toBe('POST');
            expect(init.credentials).toBe('omit');
            expect(init.referrerPolicy).toBe('no-referrer');
            expect(JSON.stringify(init.headers)).not.toContain(TOKEN);
            expect(String(init.body)).toContain(TOKEN);
        }
        // The public snapshot is never requested for a link holder.
        expect(fetchMock.mock.calls.some(([u]) => String(u).includes('stats-snapshot'))).toBe(
            false
        );
    });

    it('opens the detailed mode: banner, exact values, extra cards, no CTA', async () => {
        serve();
        window.history.replaceState(null, '', `/es/estadisticas/#acceso=${TOKEN}`);
        renderGate();

        expect(await screen.findByTestId('detail-banner')).toHaveTextContent('Hotel Sol');
        expect(await screen.findByTestId('stats-value-visitors')).toHaveTextContent('2.347');
        expect(screen.getByTestId('stats-value-visitors').textContent).not.toContain('+');
        expect(screen.getByTestId('stats-card-pages')).toBeInTheDocument();
        expect(screen.getByTestId('stats-value-bounceRate')).toHaveTextContent('37%');
        expect(screen.queryByTestId('stats-cta')).not.toBeInTheDocument();
    });

    it('keeps the token nowhere: a reload of the tab needs the link again', async () => {
        serve();
        window.history.replaceState(null, '', `/es/estadisticas/#acceso=${TOKEN}`);
        const { unmount } = renderGate();
        await screen.findByTestId('detail-banner');
        unmount();

        expect(window.sessionStorage.length).toBe(0);
        expect(window.localStorage.length).toBe(0);
        renderGate();
        expect(await screen.findByTestId('stats-cta')).toBeInTheDocument();
    });

    it('queries a free range from the calendar, and never past today', async () => {
        serve();
        window.history.replaceState(null, '', `/es/estadisticas/#acceso=${TOKEN}`);
        renderGate();
        await screen.findByTestId('detail-banner');

        const to = screen.getByTestId('detail-to') as HTMLInputElement;
        expect(to.max).toBe('2026-12-24');
        fireEvent.change(screen.getByTestId('detail-from'), { target: { value: '2026-12-01' } });
        fireEvent.change(to, { target: { value: '2026-12-10' } });
        fireEvent.click(screen.getByTestId('detail-apply'));

        await waitFor(() => {
            const bodies = fetchMock.mock.calls
                .filter(([u]) => String(u).endsWith('/query'))
                .map(([, init]) => JSON.parse(String((init as RequestInit).body)));
            expect(bodies.at(-1)).toMatchObject({ from: '2026-12-01', to: '2026-12-10' });
        });
        fireEvent.change(to, { target: { value: '2027-01-05' } });
        expect(screen.getByTestId('detail-apply')).toBeDisabled();
        // More than 366 days is refused on the client too, not only by the API.
        fireEvent.change(to, { target: { value: '2026-12-24' } });
        fireEvent.change(screen.getByTestId('detail-from'), { target: { value: '2025-12-23' } });
        expect(screen.getByTestId('detail-apply')).toBeDisabled();
        fireEvent.change(screen.getByTestId('detail-from'), { target: { value: '2025-12-24' } });
        expect(screen.getByTestId('detail-apply')).toBeEnabled();
    });

    it('falls back to the public view with a neutral notice on a refused token and forgets it', async () => {
        serve({ sessionStatus: 404 });
        window.history.replaceState(null, '', `/es/estadisticas/#acceso=${TOKEN}`);
        renderGate();

        expect(await screen.findByTestId('detail-invalid')).toHaveTextContent(es.detail.invalid);
        expect(await screen.findByTestId('stats-cta')).toBeInTheDocument();
        expect(document.body.textContent).not.toMatch(/vencid|revocad|expired|revoked/i);
    });

    it('ends the session when a query answers 404 mid-session: public view, notice, no retry loop', async () => {
        let queries = 0;
        fetchMock.mockImplementation(async (url: string) => {
            if (url.endsWith('/stats-access/session')) return reply(200, session);
            if (url.endsWith('/stats-access/query')) {
                queries += 1;
                return reply(404);
            }
            if (url.includes('/stats-snapshot')) return reply(200, publicView);
            throw new Error(`unexpected ${url}`);
        });
        window.history.replaceState(null, '', `/es/estadisticas/#acceso=${TOKEN}`);
        renderGate();

        expect(await screen.findByTestId('detail-invalid')).toHaveTextContent(es.detail.invalid);
        expect(await screen.findByTestId('stats-cta')).toBeInTheDocument();
        expect(screen.queryByTestId('detail-banner')).not.toBeInTheDocument();
        expect(queries).toBe(1);
        expect(document.body.textContent).not.toMatch(/vencid|revocad|expired|revoked/i);
    });

    it('shows a retry, not the public view, when the session call fails with a server error', async () => {
        serve({ sessionStatus: 503 });
        window.history.replaceState(null, '', `/es/estadisticas/#acceso=${TOKEN}`);
        renderGate();

        expect(await screen.findByRole('alert')).toHaveTextContent(es.detail.sessionError);
        expect(screen.queryByTestId('stats-cta')).not.toBeInTheDocument();
    });

    it('is the plain public view when there is no token anywhere', async () => {
        serve();
        renderGate();

        expect(await screen.findByTestId('stats-cta')).toBeInTheDocument();
        expect(fetchMock.mock.calls.every(([u]) => String(u).includes('stats-snapshot'))).toBe(
            true
        );
    });
});
