import { expect, it } from 'vitest';
import { getDepartureVisibility } from '../../../src/components/experience/departure-visibility';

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
