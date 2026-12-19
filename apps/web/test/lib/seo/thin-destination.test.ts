/**
 * @file thin-destination.test.ts
 * @description Unit tests for the shared thin/empty destination predicate used by
 * both the destination detail page (noindex) and the dynamic sitemap (exclusion).
 *
 * Tasks: HOS-117 T-006 (US-3).
 */

import { describe, expect, it } from 'vitest';
import {
    destinationListItemCounts,
    groupDepartmentChildCities,
    isThinDestination,
    isThinDestinationWithChildren,
    shouldNoindexThinDestination
} from '../../../src/lib/seo/thin-destination';

describe('isThinDestination', () => {
    it('is thin when accommodations, events, and attractions are all 0', () => {
        expect(
            isThinDestination({ accommodationsCount: 0, attractionsCount: 0, eventsCount: 0 })
        ).toBe(true);
    });

    it('is NOT thin when there is at least one accommodation', () => {
        expect(
            isThinDestination({ accommodationsCount: 3, attractionsCount: 0, eventsCount: 0 })
        ).toBe(false);
    });

    it('is NOT thin when there is at least one event', () => {
        expect(
            isThinDestination({ accommodationsCount: 0, attractionsCount: 0, eventsCount: 2 })
        ).toBe(false);
    });

    it('is NOT thin when there is at least one attraction', () => {
        expect(
            isThinDestination({ accommodationsCount: 0, attractionsCount: 1, eventsCount: 0 })
        ).toBe(false);
    });

    it('treats null/undefined counts as 0', () => {
        expect(
            isThinDestination({
                accommodationsCount: 0,
                attractionsCount: undefined,
                eventsCount: null
            })
        ).toBe(true);
        expect(isThinDestination({})).toBe(true);
        expect(isThinDestination({ eventsCount: null, accommodationsCount: 5 })).toBe(false);
    });
});

describe('destinationListItemCounts (sitemap list-item bridge)', () => {
    it('derives attractionsCount from the attractions array', () => {
        expect(
            destinationListItemCounts({
                accommodationsCount: 0,
                attractions: [{}, {}, {}],
                eventsCount: 0
            })
        ).toEqual({ accommodationsCount: 0, attractionsCount: 3, eventsCount: 0 });
    });

    it('maps a fully-populated list item', () => {
        expect(
            destinationListItemCounts({
                accommodationsCount: 4,
                attractions: [{}],
                eventsCount: 2
            })
        ).toEqual({ accommodationsCount: 4, attractionsCount: 1, eventsCount: 2 });
    });

    it('yields undefined counts when fields are absent (empty list item)', () => {
        expect(destinationListItemCounts({})).toEqual({
            accommodationsCount: undefined,
            attractionsCount: undefined,
            eventsCount: undefined
        });
    });

    // Regression for the review blocker: a destination with 0 accommodations but
    // real attractions/events must NOT be classified thin (it stays in the sitemap,
    // matching the indexable detail page). The list endpoint gives attractions as
    // an array + eventsCount via includeEventCount — the bridge must surface both.
    it('does NOT classify a 0-accommodation destination with attractions/events as thin', () => {
        const colon = destinationListItemCounts({
            accommodationsCount: 0,
            attractions: [{}, {}, {}],
            eventsCount: 5
        });
        expect(isThinDestination(colon)).toBe(false);
    });

    it('classifies a genuinely empty list item as thin', () => {
        const empty = destinationListItemCounts({
            accommodationsCount: 0,
            attractions: [],
            eventsCount: 0
        });
        expect(isThinDestination(empty)).toBe(true);
    });
});

describe('isThinDestinationWithChildren (HOS-3154 department rule)', () => {
    const empty = { accommodationsCount: 0, attractionsCount: 0, eventsCount: 0 };
    const indexableCity = { accommodationsCount: 3, attractionsCount: 0, eventsCount: 0 };

    it('is NOT thin when a department has at least one indexable child city', () => {
        expect(
            isThinDestinationWithChildren({
                counts: empty,
                destinationType: 'DEPARTMENT',
                childCityCounts: [empty, indexableCity]
            })
        ).toBe(false);
    });

    it('is thin when every child city is thin', () => {
        expect(
            isThinDestinationWithChildren({
                counts: empty,
                destinationType: 'DEPARTMENT',
                childCityCounts: [empty, empty]
            })
        ).toBe(true);
    });

    it('is thin when a department has no child cities', () => {
        expect(
            isThinDestinationWithChildren({
                counts: empty,
                destinationType: 'DEPARTMENT',
                childCityCounts: []
            })
        ).toBe(true);
    });

    it('keeps the own-counts rule for non-department types (never widened)', () => {
        for (const destinationType of ['COUNTRY', 'REGION', 'PROVINCE', 'CITY', undefined]) {
            expect(
                isThinDestinationWithChildren({
                    counts: empty,
                    destinationType,
                    childCityCounts: [indexableCity]
                })
            ).toBe(true);
            expect(
                isThinDestinationWithChildren({
                    counts: { ...empty, accommodationsCount: 5 },
                    destinationType,
                    childCityCounts: []
                })
            ).toBe(false);
        }
    });
});

describe('shouldNoindexThinDestination (HOS-1386)', () => {
    const zeros = { accommodationsCount: 0, attractionsCount: 0, eventsCount: 0 };

    it('noindexes a destination whose zero counts were measured', () => {
        expect(shouldNoindexThinDestination({ counts: zeros, countsUnavailable: false })).toBe(
            true
        );
    });

    it('does NOT noindex when the zeros came from a failed read', () => {
        expect(shouldNoindexThinDestination({ counts: zeros, countsUnavailable: true })).toBe(
            false
        );
    });

    it('never noindexes a destination with content', () => {
        expect(
            shouldNoindexThinDestination({
                counts: { ...zeros, eventsCount: 2 },
                countsUnavailable: false
            })
        ).toBe(false);
    });
});

describe('groupDepartmentChildCities (HOS-3154)', () => {
    const dept = (slug: string, path: string) => ({
        id: slug,
        destinationType: 'DEPARTMENT',
        path
    });
    const city = (slug: string, path: string) => ({ id: slug, destinationType: 'CITY', path });
    const ER = '/argentina/litoral/entre-rios';

    it('groups the CITY rows under the department path', () => {
        const groups = groupDepartmentChildCities({
            rows: [
                dept('departamento-colon', `${ER}/departamento-colon`),
                city('colon', `${ER}/departamento-colon/colon`),
                city('san-jose', `${ER}/departamento-colon/san-jose`)
            ]
        });
        expect(groups.get('departamento-colon')?.map((row) => row.id)).toEqual([
            'colon',
            'san-jose'
        ]);
    });

    it('never matches a sibling department whose path only shares a prefix', () => {
        const groups = groupDepartmentChildCities({
            rows: [
                dept('departamento-colon', `${ER}/departamento-colon`),
                dept('departamento-colonia', `${ER}/departamento-colonia`),
                city('colonia-city', `${ER}/departamento-colonia/colonia-city`)
            ]
        });
        expect(groups.get('departamento-colon')).toEqual([]);
        expect(groups.get('departamento-colonia')?.map((row) => row.id)).toEqual(['colonia-city']);
    });

    it('tolerates a trailing slash on the department path', () => {
        const groups = groupDepartmentChildCities({
            rows: [
                dept('departamento-tala', `${ER}/departamento-tala/`),
                city('rosario-del-tala', `${ER}/departamento-tala/rosario-del-tala`)
            ]
        });
        expect(groups.get('departamento-tala')).toHaveLength(1);
    });

    it('ignores non-CITY descendants and non-department ancestors', () => {
        const groups = groupDepartmentChildCities({
            rows: [
                { id: 'entre-rios', destinationType: 'PROVINCE', path: ER },
                dept('departamento-uruguay', `${ER}/departamento-uruguay`),
                {
                    id: 'barrio',
                    destinationType: 'NEIGHBORHOOD',
                    path: `${ER}/departamento-uruguay/cdu/barrio`
                },
                city('cdu', `${ER}/departamento-uruguay/cdu`)
            ]
        });
        expect([...groups.keys()]).toEqual(['departamento-uruguay']);
        expect(groups.get('departamento-uruguay')?.map((row) => row.id)).toEqual(['cdu']);
    });
});
