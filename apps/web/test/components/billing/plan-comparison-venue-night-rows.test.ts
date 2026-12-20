/**
 * @file plan-comparison-venue-night-rows.test.ts
 * @description HOS-2262. Pins the plan-table rows of the «Comer y salir» epic keys: each row
 * reads its key from the catalog (never a literal value), shows its cap from the plan's own
 * limits, stays hidden until a plan grants it when the feature is not sold yet, and has a real
 * label and description in es, en and pt.
 */

import billingEn from '@repo/i18n/locales/en/billing.json';
import billingEs from '@repo/i18n/locales/es/billing.json';
import billingPt from '@repo/i18n/locales/pt/billing.json';
import { EntitlementKeyEnum, LimitKeyEnum, UNLIMITED_LIMIT_VALUE } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import { type PlanCellSource, resolveRowCells } from '@/components/billing/plan-comparison-rows';
import {
    getComparisonGroups,
    getVisibleRows
} from '@/components/billing/plan-comparison-table.helpers';

const LOCALES = { es: billingEs, en: billingEn, pt: billingPt } as const;

function rowsOf(vertical: 'venue' | 'experience') {
    return getComparisonGroups(vertical).flatMap((group) => group.rows);
}

function findRow(vertical: 'venue' | 'experience', id: string) {
    const row = rowsOf(vertical).find((candidate) => candidate.id === id);
    if (!row) throw new Error(`Row not found: ${vertical}/${id}`);
    return row;
}

function plan({
    entitlements = [],
    limits = {},
    addonEntitlements
}: {
    readonly entitlements?: readonly string[];
    readonly limits?: Record<string, number>;
    readonly addonEntitlements?: readonly string[];
}): PlanCellSource {
    return { entitlements, limits, addonEntitlements } as unknown as PlanCellSource;
}

const NEW_ROWS = [
    ['venue', 'listingPromotions'],
    ['experience', 'listingPromotions'],
    ['venue', 'venueActiveEventsLimit'],
    ['venue', 'venueEventStats'],
    ['venue', 'venueEventNotifications'],
    ['venue', 'venueEventNotificationsLimit'],
    ['venue', 'venueGuestList'],
    ['venue', 'venueGuestListLimit'],
    ['venue', 'vipOnlyPromotions'],
    ['experience', 'vipOnlyPromotions']
] as const;

describe('HOS-2262 - the epic rows read their key from the catalog', () => {
    it.each([
        ['venue', 'listingPromotions', EntitlementKeyEnum.CREATE_PROMOTIONS],
        ['experience', 'listingPromotions', EntitlementKeyEnum.CREATE_PROMOTIONS],
        ['venue', 'venueEventStats', EntitlementKeyEnum.VENUE_EVENT_STATS],
        ['venue', 'venueEventNotifications', EntitlementKeyEnum.VENUE_EVENT_NOTIFICATIONS],
        ['venue', 'vipOnlyPromotions', EntitlementKeyEnum.VIP_ONLY_PROMOTIONS],
        ['experience', 'vipOnlyPromotions', EntitlementKeyEnum.VIP_ONLY_PROMOTIONS]
    ] as const)('%s/%s is an entitlement row for %s', (vertical, id, key) => {
        expect(findRow(vertical, id).cell).toMatchObject({ kind: 'entitlement', key });
    });

    it.each([
        ['venueActiveEventsLimit', LimitKeyEnum.MAX_VENUE_ACTIVE_EVENTS],
        ['venueEventNotificationsLimit', LimitKeyEnum.MAX_VENUE_EVENT_NOTIFICATIONS_PER_MONTH]
    ] as const)('%s is a limit row for %s', (id, key) => {
        expect(findRow('venue', id).cell).toEqual({ kind: 'limit', key });
    });
});

describe('HOS-2262 - the guest list is marked nightlife-only', () => {
    it.each([
        'venueGuestList',
        'venueGuestListLimit'
    ])('%s carries the nightlife mark and stays hidden until granted', (id) => {
        const row = findRow('venue', id);

        expect(row.lineMarks?.map((mark) => mark.value)).toEqual(['nightlife']);
        expect(row.hideUntilGranted).toBe(true);
    });

    it('reads the guest list entitlement and cap from the catalog keys', () => {
        expect(findRow('venue', 'venueGuestList').cell).toMatchObject({
            kind: 'entitlement',
            key: EntitlementKeyEnum.VENUE_GUEST_LIST
        });
        expect(findRow('venue', 'venueGuestListLimit').cell).toEqual({
            kind: 'limit',
            key: LimitKeyEnum.MAX_VENUE_GUEST_LIST_SIZE
        });
    });
});

describe('HOS-2275 - the reservations row', () => {
    it('reads the reservations entitlement, stays hidden until granted and has no line mark', () => {
        const row = findRow('venue', 'venueReservations');

        expect(row.cell).toMatchObject({
            kind: 'entitlement',
            key: EntitlementKeyEnum.VENUE_RESERVATIONS
        });
        expect(row.hideUntilGranted).toBe(true);
        // Both venue lines carry it, so it is not marked as night-only.
        expect(row.lineMarks?.map((mark) => mark.value).sort()).toEqual(['food', 'nightlife']);
    });
});

describe('HOS-2277 / HOS-2278 - the group and birthday row', () => {
    it('reads the group reservations entitlement, stays hidden until granted and is on both lines', () => {
        const row = findRow('venue', 'venueGroupReservations');

        expect(row.cell).toMatchObject({
            kind: 'entitlement',
            key: EntitlementKeyEnum.VENUE_GROUP_RESERVATIONS
        });
        expect(row.hideUntilGranted).toBe(true);
        expect(row.lineMarks?.map((mark) => mark.value).sort()).toEqual(['food', 'nightlife']);
    });

    it('sits right after the reservations row', () => {
        const ids = rowsOf('venue').map((row) => row.id);
        expect(ids.indexOf('venueGroupReservations')).toBe(ids.indexOf('venueReservations') + 1);
    });
});

describe('HOS-2262 - cap values come from the plan', () => {
    it.each([
        ['absent', {}, 'no'],
        ['3', { [LimitKeyEnum.MAX_VENUE_ACTIVE_EVENTS]: 3 }, 3],
        [
            'unlimited',
            { [LimitKeyEnum.MAX_VENUE_ACTIVE_EVENTS]: UNLIMITED_LIMIT_VALUE },
            'unlimited'
        ]
    ] as const)('renders the active-events cap when it is %s', (_label, limits, expected) => {
        const row = findRow('venue', 'venueActiveEventsLimit');

        const [cell] = resolveRowCells({ cell: row.cell, plans: [plan({ limits })] });

        expect(cell).toBe(expected);
    });

    it('reads «con complemento» for stats and VIP promotions on a plan that only sells them', () => {
        for (const id of ['venueEventStats', 'vipOnlyPromotions']) {
            const row = findRow('venue', id);
            const withAddon = plan({
                addonEntitlements: [
                    EntitlementKeyEnum.VENUE_EVENT_STATS,
                    EntitlementKeyEnum.VIP_ONLY_PROMOTIONS
                ]
            });

            const [cell] = resolveRowCells({ cell: row.cell, plans: [withAddon] });

            expect(cell).toBe('addon');
        }
    });
});

describe('HOS-2262 - rows of features nobody sells yet stay hidden', () => {
    it('hides the notice rows while no plan grants them and shows them once one does', () => {
        const rows = rowsOf('venue');
        const idsFor = (plans: readonly PlanCellSource[]) =>
            getVisibleRows({ rows, plans }).map((row) => row.id);

        expect(idsFor([plan({})])).not.toContain('venueEventNotifications');
        expect(idsFor([plan({})])).not.toContain('venueEventNotificationsLimit');
        expect(
            idsFor([
                plan({
                    entitlements: [EntitlementKeyEnum.VENUE_EVENT_NOTIFICATIONS],
                    limits: { [LimitKeyEnum.MAX_VENUE_EVENT_NOTIFICATIONS_PER_MONTH]: 4 }
                })
            ])
        ).toEqual(
            expect.arrayContaining(['venueEventNotifications', 'venueEventNotificationsLimit'])
        );
    });
});

describe('HOS-2262 - every new row has a real text in es, en and pt', () => {
    const labelKeys = [...new Set(NEW_ROWS.map(([, id]) => id))];

    it.each(labelKeys)('%s has label and description in all locales, translated', (id) => {
        for (const kind of ['row', 'rowDesc'] as const) {
            const es = LOCALES.es.comparison[kind] as Record<string, string>;
            expect(es[id], `es ${kind}.${id}`).toBeTruthy();
            for (const locale of ['en', 'pt'] as const) {
                const text = (LOCALES[locale].comparison[kind] as Record<string, string>)[id];
                expect(text, `${locale} ${kind}.${id}`).toBeTruthy();
                expect(text, `${locale} ${kind}.${id} must not copy es`).not.toBe(es[id]);
            }
        }
    });

    it('labels the new group in all locales', () => {
        for (const locale of ['es', 'en', 'pt'] as const) {
            expect(
                (LOCALES[locale].comparison.group as Record<string, string>).venueEvents
            ).toBeTruthy();
        }
    });
});
