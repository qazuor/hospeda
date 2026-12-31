/**
 * P-183 over cached HTML (HOS-1040): the departures section re-decides «sold
 * out» from the clock and every contact CTA of the page follows, both ways.
 */
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { refreshDepartureSection } from '@/components/experience/departure-visibility';
import { ExperienceSummaryCta } from '@/components/experience/ExperienceSummaryCta.client';
import { ListingContactBar } from '@/components/listing/contact/ListingContactBar.client';
import { ListingSectionTabs } from '@/components/listing/ListingSectionTabs.client';

vi.mock('@/hooks/use-listing-conversation-action', () => ({
    useListingConversationAction: ({ fallbackHref }: { fallbackHref: string }) => ({
        href: fallbackHref,
        hasConversation: false,
        label: ''
    })
}));
vi.mock('@/components/shared/favorite/FavoriteButton.client', () => ({
    FavoriteButton: () => null
}));
vi.mock('@/components/accommodation/DetailCompareButton.client', () => ({
    DetailCompareButton: () => null
}));
vi.mock('@/components/ShareButtons.client', () => ({ ShareButtons: () => null }));

const ASK = 'Consultar nuevas fechas';
const PHONE = 'tel:+5493442123456';
const PRICE = { amount: 100, currency: 'ARS', unitLabelKey: null, onRequest: false };

/** The departures section as the server renders it. */
function mountSection(rows: readonly { startsAt: string; full?: boolean }[]) {
    const section = document.createElement('section');
    section.dataset.experienceDepartures = '';
    for (const row of rows) {
        const item = document.createElement('li');
        item.dataset.startsAt = row.startsAt;
        if (row.full) item.dataset.full = '';
        section.appendChild(item);
    }
    document.body.appendChild(section);
}

const refresh = (now: string) =>
    act(() => refreshDepartureSection({ document, now: new Date(now) }));

function renderCtas(soldOut: boolean) {
    render(
        <>
            <div data-testid="summary">
                <ExperienceSummaryCta
                    listingId="x"
                    locale="es"
                    panelId="panel"
                    fallbackHref="#contact"
                    usual={{
                        kind: 'phone',
                        labelKey: 'accommodations.detail.listingContact.bar.actions.call',
                        href: PHONE
                    }}
                    soldOut={soldOut}
                />
            </div>
            <div data-testid="header">
                <ListingSectionTabs
                    tabs={[{ key: 'details', id: 'details', hideOnDesktop: false }]}
                    locale="es"
                    vertical="experience"
                    listingId="x"
                    price={PRICE}
                    panelId="panel"
                    primaryLabelKey="accommodations.detail.listingContact.bar.contact"
                    soldOut={soldOut}
                />
            </div>
            <div data-testid="bar">
                <ListingContactBar
                    vertical="experience"
                    listingId="x"
                    listingName="Kayak"
                    locale="es"
                    price={PRICE}
                    panelId="panel"
                    primary={{ kind: 'inquire' }}
                    phoneHref={PHONE}
                    shareUrl="https://hospeda.test/x"
                    soldOut={soldOut}
                />
            </div>
        </>
    );
}

const within = (area: string, selector: string) =>
    screen.getByTestId(area).querySelector<HTMLElement>(selector);

function expectSoldOut() {
    expect(within('summary', 'a')).toHaveTextContent(ASK);
    expect(within('header', '[data-listing-section-cta] a:last-child')).toHaveTextContent(ASK);
    // The bar keeps its short caption (the full label does not fit at 360px)
    // and carries the full text as its accessible name.
    const barPrimary = within('bar', '[data-action="primary"]');
    expect(barPrimary).toHaveAttribute('aria-label', ASK);
    expect(barPrimary).toHaveTextContent(/^Consultar$/);
    expect(document.querySelector(`a[href="${PHONE}"]`)).toBeNull();
}

function expectUsual() {
    expect(screen.queryByText(ASK)).not.toBeInTheDocument();
    expect(within('summary', `a[href="${PHONE}"]`)).not.toBeNull();
    expect(within('bar', '[data-action="call"]')).toHaveAttribute('href', PHONE);
}

// The fixtures' dates are fixed: the subscribe-time refresh reads the clock.
beforeEach(() => {
    vi.setSystemTime(new Date('2026-12-18T12:00:00Z'));
});
afterEach(() => {
    cleanup();
    vi.useRealTimers();
    document.body.innerHTML = '';
    delete document.documentElement.dataset.experienceSoldOut;
});

describe('sold-out contact CTAs', () => {
    it('turns sold out once the only open departure starts', () => {
        mountSection([
            { startsAt: '2026-12-20T12:00:00Z' },
            { startsAt: '2026-12-25T12:00:00Z', full: true }
        ]);
        renderCtas(false);
        refresh('2026-12-19T12:00:00Z');
        expectUsual();

        refresh('2026-12-21T12:00:00Z');

        expectSoldOut();
    });

    it('goes back to the usual contact once the full departures pass', () => {
        mountSection([{ startsAt: '2026-12-20T12:00:00Z', full: true }]);
        renderCtas(true);
        expectSoldOut();

        refresh('2026-12-21T12:00:00Z');

        expectUsual();
    });

    it('flips on its own when the clock crosses a start, with the tab left open', () => {
        vi.useFakeTimers({ now: new Date('2026-12-18T12:00:00Z') });
        mountSection([
            { startsAt: '2026-12-20T12:00:00Z' },
            { startsAt: '2026-12-25T12:00:00Z', full: true }
        ]);
        renderCtas(false);
        expectUsual();

        // Past the 24 h clamp, still before the boundary.
        act(() => vi.advanceTimersByTime(36 * 3_600_000));
        expectUsual();
        act(() => vi.advanceTimersByTime(13 * 3_600_000));
        expectSoldOut();

        // And back, when the full one starts too.
        act(() => vi.advanceTimersByTime(6 * 24 * 3_600_000));
        expectUsual();
    });

    it('re-decides on subscribe when a start passed since the initial render', () => {
        vi.useFakeTimers({ now: new Date('2026-12-18T12:00:00Z') });
        mountSection([{ startsAt: '2026-12-18T13:00:00Z', full: true }]);
        // Hydration happens after the only departure has started.
        vi.setSystemTime(new Date('2026-12-18T14:00:00Z'));

        renderCtas(true);

        expectUsual();
    });

    it('never waits longer than 24 h for the next start', () => {
        vi.useFakeTimers({ now: new Date('2026-12-18T12:00:00Z') });
        const timers = vi.spyOn(globalThis, 'setTimeout');
        const day = 24 * 3_600_000;
        const waitsOfADay = () => timers.mock.calls.filter(([, delay]) => delay === day).length;
        mountSection([{ startsAt: '2026-12-20T12:00:00Z' }]);
        renderCtas(false);
        const before = waitsOfADay();
        expect(before).toBeGreaterThan(0);

        // The capped timer fires halfway and schedules the rest.
        act(() => vi.advanceTimersByTime(day));

        expect(waitsOfADay()).toBe(before + 1);
        timers.mockRestore();
    });

    it('releases the clock on unmount', () => {
        vi.useFakeTimers({ now: new Date('2026-12-18T12:00:00Z') });
        mountSection([{ startsAt: '2026-12-20T12:00:00Z' }]);
        renderCtas(false);
        expect(vi.getTimerCount()).toBeGreaterThan(0);

        cleanup();

        expect(vi.getTimerCount()).toBe(0);
    });
});
