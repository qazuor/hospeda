/**
 * HOS-3217: the stats island. It reads only what the API published, draws a card
 * per published metric and none for a hidden one, never sends credentials, and
 * handles the empty, error and tracking-mode-change states.
 */
import es from '@repo/i18n/locales/es/public-stats.json';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PublicStatsDashboard } from '../../../src/components/stats/PublicStatsDashboard.client';
import type { PublicStatsCopy } from '../../../src/components/stats/StatsScopeView';

vi.mock('../../../src/components/stats/PublicStatsDashboard.module.css', () => ({
    default: new Proxy({} as Record<string, string>, { get: (_t, prop) => String(prop) })
}));

const copy = es as unknown as PublicStatsCopy;
const fetchMock = vi.fn();

/** The on-screen cards (the print layout repeats them, hidden). */
const screenArea = async () => within(await screen.findByTestId('stats-screen'));

const view = (over: Record<string, unknown> = {}) => ({
    snapshotDate: '2026-12-23',
    generatedAt: '2026-12-24T05:50:00.000Z',
    range: { key: 'last30d', from: '2026-11-24', to: '2026-12-23' },
    trackingModeHistory: [
        { mode: 'all', since: '2026-10-01T00:00:00.000Z' },
        { mode: 'consent', since: '2026-12-10T00:00:00.000Z' }
    ],
    scopes: {
        all: {
            visitors: {
                value: 2300,
                approximate: true,
                points: [
                    { t: '2026-12-01', value: 100 },
                    { t: '2026-12-15', value: 300 }
                ]
            },
            channels: {
                rows: [{ key: 'search', value: 1200, approximate: true, sharePct: 52 }]
            }
        },
        venue: { visitors: { value: 300 } }
    },
    ...over
});

function answer(body: unknown, ok = true) {
    fetchMock.mockResolvedValue({
        ok,
        status: ok ? 200 : 500,
        json: async () => ({ success: ok, data: body })
    });
}

function renderIt() {
    return render(
        <PublicStatsDashboard
            locale="es"
            copy={copy}
            apiUrl="https://api.test"
            whatsappUrl="https://wa.me/5493442470650?text=hola"
        />
    );
}

describe('PublicStatsDashboard', () => {
    beforeEach(() => {
        fetchMock.mockReset();
        vi.stubGlobal('fetch', fetchMock);
        window.history.replaceState(null, '', '/es/estadisticas/');
    });

    it('requests the default range without credentials and shows approximate values with a plus', async () => {
        answer(view());
        renderIt();
        expect(await (await screenArea()).findByTestId('stats-value-visitors')).toHaveTextContent(
            '+2.300'
        );
        const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
        expect(url).toBe('https://api.test/api/v1/public/stats-snapshot?range=last30d');
        expect(init.credentials).toBe('omit');
    });

    it('draws a card only for a published metric', async () => {
        answer(view());
        renderIt();
        const area = await screenArea();
        expect(area.getByTestId('stats-card-visitors')).toBeInTheDocument();
        expect(area.getByTestId('stats-card-channels')).toBeInTheDocument();
        expect(area.queryByTestId('stats-card-pageviews')).not.toBeInTheDocument();
        expect(area.getByText('Buscadores')).toBeInTheDocument();
    });

    it('filters by vertical without a new request and writes it to the URL', async () => {
        answer(view());
        renderIt();
        await screenArea();
        fetchMock.mockClear();
        fireEvent.change(screen.getByTestId('stats-vertical'), { target: { value: 'venue' } });
        await waitFor(() => expect(window.location.search).toContain('vertical=venue'));
        expect(fetchMock).not.toHaveBeenCalled();
        expect(
            within(screen.getByTestId('stats-screen')).getByTestId('stats-value-visitors')
        ).toHaveTextContent('300');
    });

    it('asks again when the range changes', async () => {
        answer(view());
        renderIt();
        await screenArea();
        fireEvent.change(screen.getByTestId('stats-range'), { target: { value: 'last7d' } });
        await waitFor(() =>
            expect(fetchMock.mock.calls.some(([u]) => String(u).endsWith('range=last7d'))).toBe(
                true
            )
        );
        expect(window.location.search).toContain('rango=last7d');
    });

    it('explains partial months and the day-1 month rollover, only for those ranges', async () => {
        answer(view());
        renderIt();
        await screenArea();
        expect(screen.queryByTestId('stats-range-note')).toBeNull();
        for (const key of ['thisMonth', 'last12m', 'thisYear'] as const) {
            fireEvent.change(screen.getByTestId('stats-range'), { target: { value: key } });
            expect(await screen.findByTestId('stats-range-note')).toHaveTextContent(
                (copy.rangeNotes as Record<string, string>)[key] as string
            );
        }
        fireEvent.change(screen.getByTestId('stats-range'), { target: { value: 'lastMonth' } });
        await waitFor(() => expect(screen.queryByTestId('stats-range-note')).toBeNull());
    });

    it('shows the empty state when no snapshot exists and no CTA', async () => {
        answer({ snapshotDate: null, scopes: {} });
        renderIt();
        expect(await screen.findByTestId('stats-empty')).toBeInTheDocument();
        expect(screen.queryByTestId('stats-cta')).not.toBeInTheDocument();
    });

    it('shows an error with retry when the API fails', async () => {
        answer({}, false);
        renderIt();
        expect(await screen.findByRole('alert')).toHaveTextContent(String(copy.error));
        answer(view());
        fireEvent.click(screen.getByRole('button', { name: String(copy.retry) }));
        expect(await screenArea()).toBeTruthy();
    });

    it('rejects a body that is not the public shape instead of rendering it', async () => {
        answer({ snapshotDate: '2026-12-23', scopes: {}, secretConfig: { minimum: 5 } });
        renderIt();
        expect(await screen.findByRole('alert')).toBeInTheDocument();
    });

    it('marks the jump and explains it when the tracking mode changed inside the period (AC-16)', async () => {
        answer(view());
        renderIt();
        expect(await screen.findByTestId('stats-tracking-note')).toHaveTextContent(/10/);
        expect(screen.getAllByTestId('stats-jump-marker').length).toBeGreaterThan(0);
        // P-215/P-217: the mark is named in a legend under the chart, and the chart has a scale.
        expect(screen.getAllByText(String(copy.trackingMarker)).length).toBeGreaterThan(0);
        expect(screen.getAllByText(/^Máximo: /).length).toBeGreaterThan(0);
    });

    it('links the CTA to WhatsApp and prints through window.print', async () => {
        answer(view());
        const print = vi.fn();
        vi.stubGlobal('print', print);
        renderIt();
        expect(await screen.findByTestId('stats-cta')).toHaveAttribute(
            'href',
            'https://wa.me/5493442470650?text=hola'
        );
        fireEvent.click(screen.getByTestId('stats-print-button'));
        expect(print).toHaveBeenCalledTimes(1);
    });

    it('lays out every published scope for printing, with the cut-off and the period', async () => {
        answer(view());
        renderIt();
        const printArea = await screen.findByTestId('stats-print');
        expect(printArea.querySelectorAll('section')).toHaveLength(2);
        expect(screen.getByTestId('stats-meta')).toHaveTextContent(/Datos al/);
    });
});
