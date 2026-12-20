import { describe, expect, it } from 'vitest';
import {
    compareMaterialState,
    deriveChangeKind,
    materialState,
    parseMaterialSnapshot,
    type VenueEventMaterialSource
} from '../src/venue-event-material-state';

const TODAY = '2026-12-20';

const BASE: VenueEventMaterialSource = {
    recurrence: 'weekly',
    date: null,
    weekday: 5,
    startTime: '22:00:00',
    endTime: '02:00:00',
    suspendedForDate: null
};

const stateOf = (over: Partial<VenueEventMaterialSource> = {}) =>
    materialState({ event: { ...BASE, ...over }, today: TODAY });

describe('materialState', () => {
    it('cuts Postgres times to HH:MM', () => {
        expect(stateOf()).toMatchObject({ startTime: '22:00', endTime: '02:00' });
    });

    it('forces the field that does not belong to the recurrence to null', () => {
        expect(stateOf({ recurrence: 'once', date: '2026-12-25', weekday: 5 })).toMatchObject({
            date: '2026-12-25',
            weekday: null
        });
        expect(stateOf({ date: '2026-12-25' })).toMatchObject({ date: null, weekday: 5 });
    });

    it('normalises a past suspension to null and keeps today and the future', () => {
        expect(stateOf({ suspendedForDate: '2026-12-19' }).suspendedForDate).toBeNull();
        expect(stateOf({ suspendedForDate: TODAY }).suspendedForDate).toBe(TODAY);
        expect(stateOf({ suspendedForDate: '2026-12-27' }).suspendedForDate).toBe('2026-12-27');
    });
});

describe('compareMaterialState: what is material', () => {
    const previous = stateOf();
    const differs = (over: Partial<VenueEventMaterialSource>) =>
        compareMaterialState({ previous, current: stateOf(over), today: TODAY });

    it.each([
        ['start hour', { startTime: '23:00' }],
        ['end time', { endTime: '03:00' }],
        ['end time removed', { endTime: null }],
        ['weekday', { weekday: 6 }],
        ['recurrence and date', { recurrence: 'once' as const, date: '2026-12-25' }],
        ['suspension', { suspendedForDate: '2026-12-25' }]
    ])('%s is material', (_label, over) => {
        expect(differs(over)).toBe(true);
    });

    it('the same state is not a change, even with a different time spelling', () => {
        expect(differs({ startTime: '22:00', endTime: '02:00' })).toBe(false);
    });

    it('a title, description, order, is_active or ticket link cannot be material: they are not in the state', () => {
        expect(Object.keys(previous).sort()).toEqual(
            ['date', 'endTime', 'recurrence', 'startTime', 'suspendedForDate', 'weekday'].sort()
        );
    });

    it('a suspension that expired is not a change against "never suspended"', () => {
        const suspended = stateOf({ suspendedForDate: '2026-12-18' });
        expect(compareMaterialState({ previous: suspended, current: previous, today: TODAY })).toBe(
            false
        );
        // Raw (un-normalised) snapshots are normalised on both sides too.
        const raw = { ...previous, suspendedForDate: '2026-12-18' };
        expect(compareMaterialState({ previous: raw, current: previous, today: TODAY })).toBe(
            false
        );
    });
});

describe('deriveChangeKind', () => {
    const kind = (
        previous: Partial<VenueEventMaterialSource>,
        current: Partial<VenueEventMaterialSource>
    ) => deriveChangeKind({ previous: stateOf(previous), current: stateOf(current), today: TODAY });

    it('is null when nothing material changed', () => {
        expect(kind({}, {})).toBeNull();
    });

    it('a new suspension is suspended', () => {
        expect(kind({}, { suspendedForDate: '2026-12-25' })).toBe('suspended');
    });

    it('lifting the suspension is resumed', () => {
        expect(kind({ suspendedForDate: '2026-12-25' }, {})).toBe('resumed');
    });

    it('a schedule change is rescheduled', () => {
        expect(kind({}, { startTime: '21:00' })).toBe('rescheduled');
        expect(kind({}, { weekday: 4 })).toBe('rescheduled');
    });

    it('suspended wins over rescheduled', () => {
        expect(kind({}, { startTime: '21:00', suspendedForDate: '2026-12-25' })).toBe('suspended');
    });

    it('rescheduled wins over resumed', () => {
        expect(kind({ suspendedForDate: '2026-12-25' }, { startTime: '21:00' })).toBe(
            'rescheduled'
        );
    });

    it('moving the suspension to another date is suspended', () => {
        expect(kind({ suspendedForDate: '2026-12-25' }, { suspendedForDate: '2027-01-01' })).toBe(
            'suspended'
        );
    });
});

describe('parseMaterialSnapshot', () => {
    it('round-trips a state', () => {
        const state = stateOf({ suspendedForDate: '2026-12-25' });
        expect(parseMaterialSnapshot(JSON.parse(JSON.stringify(state)))).toEqual(state);
    });

    it.each([null, undefined, 'x', 3, {}, { recurrence: 'daily' }])('rejects %j', (value) => {
        expect(parseMaterialSnapshot(value)).toBeNull();
    });

    it('rejects a malformed day', () => {
        expect(parseMaterialSnapshot({ ...stateOf(), date: '25/12/2026' })).toBeNull();
    });
});
