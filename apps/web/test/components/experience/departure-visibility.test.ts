// @vitest-environment jsdom
import { expect, it } from 'vitest';
import {
    getDepartureVisibility,
    refreshDepartureSection
} from '../../../src/components/experience/departure-visibility';

const now = Date.parse('2026-12-16T15:00:00.000Z');

it('hides past and exactly-starting rows while keeping future departures visible', () => {
    const startsAt = [
        '2026-12-16T14:59:59.999Z',
        '2026-12-16T15:00:00.000Z',
        '2026-12-16T12:00:00.001-03:00'
    ];

    expect(getDepartureVisibility({ startsAt, now })).toEqual({
        visibleRows: [false, false, true],
        showSection: true
    });
});

it('hides the entire block when no valid future departures remain', () => {
    const startsAt = ['2026-12-16T14:00:00.000Z', ''];

    expect(getDepartureVisibility({ startsAt, now })).toEqual({
        visibleRows: [false, false],
        showSection: false
    });
    expect(getDepartureVisibility({ startsAt: [], now }).showSection).toBe(false);
});

it('re-decides the sold-out and out-of-season notices over cached HTML', () => {
    document.body.innerHTML = `
        <section data-experience-departures data-has-season>
            <p data-season-start="12-01" data-season-end="03-31" hidden></p>
            <p data-departures-soldout hidden></p>
            <ul>
                <li data-starts-at="2026-12-10T15:00:00.000Z"></li>
                <li data-starts-at="2026-12-20T15:00:00.000Z" data-full></li>
            </ul>
        </section>`;
    const hidden = (selector: string) => document.querySelector<HTMLElement>(selector)?.hidden;

    refreshDepartureSection({ document, now: new Date(now) });

    expect(hidden('[data-departures-soldout]')).toBe(false);
    expect(hidden('[data-season-start]')).toBe(true);

    // Out of season and with nothing upcoming, the block stays for the season.
    refreshDepartureSection({ document, now: new Date('2027-05-01T15:00:00.000Z') });

    expect(hidden('[data-departures-soldout]')).toBe(true);
    expect(hidden('[data-season-start]')).toBe(false);
    expect(hidden('[data-experience-departures]')).toBe(false);
});
