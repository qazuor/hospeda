/**
 * @file filter-reducer.test.ts
 * @description Unit tests for the pure FilterSidebar reducer.
 *
 * Coverage focus: the `CLEAR_GROUP` action with the optional `extraToggleKeys`
 * field, which the FilterSidebar uses to wipe the independent boolean toggles
 * emitted by `icon-chips` priority chips (`hasWifi`, `hasPool`, …) when the
 * user hits the per-group "× reset" button.
 *
 * Other reducer branches are covered indirectly via FilterSidebar.test.tsx;
 * this file zooms in on the wiring that is easy to silently regress.
 *
 * Merged from apps/web/src/components/shared/filters/__tests__/filter-reducer.guests.test.ts (HOS-2864):
 * @file filter-reducer.guests.test.ts
 * @description Regression tests for the sidebar guest-count leak (BETA-161
 * round 2). The `adults`/`children` steppers use `emitWhenAtDefault: true`
 * so a genuinely-set value survives across unrelated filter changes — but a
 * pristine load (no `adults`/`children` in the incoming URL, per the
 * listing/type/map pages' conditional `initialParams` seeding) must NOT
 * have those steppers pre-populated in reducer state, otherwise the first
 * unrelated action (sort, toggle, ...) re-emits `adults`/`children` into the
 * URL as an unasserted filter.
 */

import { describe, expect, it } from 'vitest';
import {
    applyPassthroughParams,
    buildParamsFromState,
    filterReducer,
    groupActiveCount,
    groupHasActiveSelection,
    initStateFromParams
} from '@/components/shared/filters/filter-reducer';
import type {
    FilterGroup,
    FilterState,
    GeoRadiusFilterConfig,
    PassthroughFilter
} from '@/components/shared/filters/filter-types/filter.types';

function makeState(overrides: Partial<FilterState> = {}): FilterState {
    return {
        selections: {},
        ranges: {},
        steppers: {},
        toggles: {},
        dates: {},
        geo: {},
        search: '',
        sort: '',
        ...overrides
    };
}

describe('filterReducer — CLEAR_GROUP with extraToggleKeys', () => {
    it('resets each key in extraToggleKeys to false', () => {
        // Arrange — simulate `?hasWifi=true&hasPool=true` already hydrated
        // into the toggles map, plus a selection on the icon-chips group.
        const state = makeState({
            toggles: { hasWifi: true, hasPool: true, hasParking: false },
            selections: { amenities: ['desayuno', 'aire-acondicionado'] }
        });

        // Act
        const next = filterReducer(state, {
            type: 'CLEAR_GROUP',
            groupId: 'amenities',
            extraToggleKeys: ['hasWifi', 'hasPool', 'hasParking', 'allowsPets']
        });

        // Assert — every key listed in extraToggleKeys is flipped to false
        // (even keys that were missing from the previous state, like
        // `allowsPets`, which is the path taken when the user clicks reset
        // without ever having toggled that chip on).
        expect(next.toggles.hasWifi).toBe(false);
        expect(next.toggles.hasPool).toBe(false);
        expect(next.toggles.hasParking).toBe(false);
        expect(next.toggles.allowsPets).toBe(false);
    });

    it('also clears the group selections and the group-scoped toggles', () => {
        // Arrange — icon-chips group with two regular selections and the
        // standard group-scoped toggles (`<groupId>_includeNull`, ...). The
        // reset must wipe ALL of these in one go.
        const state = makeState({
            toggles: {
                hasWifi: true,
                amenities_includeNull: true,
                amenities_isFree: true,
                amenities_includeUnpriced: false
            },
            selections: { amenities: ['desayuno'] }
        });

        // Act
        const next = filterReducer(state, {
            type: 'CLEAR_GROUP',
            groupId: 'amenities',
            extraToggleKeys: ['hasWifi']
        });

        // Assert
        expect(next.selections.amenities).toEqual([]);
        expect(next.toggles.hasWifi).toBe(false);
        expect(next.toggles.amenities_includeNull).toBe(false);
        expect(next.toggles.amenities_isFree).toBe(false);
        // includeUnpriced resets to the server default of `true` so the URL
        // can drop the param entirely.
        expect(next.toggles.amenities_includeUnpriced).toBe(true);
    });

    it('does not touch unrelated toggles outside extraToggleKeys', () => {
        // Arrange — a sibling toggle from another group must survive the
        // reset (the per-group "× reset" only clears this group + its
        // declared priority shortcuts).
        const state = makeState({
            toggles: { hasWifi: true, featured: true }
        });

        // Act
        const next = filterReducer(state, {
            type: 'CLEAR_GROUP',
            groupId: 'amenities',
            extraToggleKeys: ['hasWifi']
        });

        // Assert — the unrelated `featured` toggle is preserved.
        expect(next.toggles.featured).toBe(true);
        expect(next.toggles.hasWifi).toBe(false);
    });

    it('clears ranges and dates owned by the group', () => {
        // Arrange — a group can also hold range + date state; both must
        // be removed (not just zeroed) so the URL drops their params.
        const state = makeState({
            ranges: { price: { min: '5000', max: '20000' }, other: { min: '1', max: '2' } },
            dates: { stay: { from: '2026-01-01', to: '2026-01-05' } }
        });

        // Act
        const cleared = filterReducer(state, {
            type: 'CLEAR_GROUP',
            groupId: 'price'
        });

        // Assert — the `price` range is gone, sibling range stays, dates
        // for the same id are dropped.
        expect(cleared.ranges.price).toBeUndefined();
        expect(cleared.ranges.other).toEqual({ min: '1', max: '2' });
        expect(cleared.dates.stay).toEqual({ from: '2026-01-01', to: '2026-01-05' });
    });

    it('SET_GEO stores the value under state.geo and SET_GEO with null removes it', () => {
        const empty = makeState();
        const withValue = filterReducer(empty, {
            type: 'SET_GEO',
            groupId: 'location',
            value: { mode: 'destination', lat: -32.48, long: -58.23, radius: 25, destId: 'cdu' }
        });
        expect(withValue.geo.location).toEqual({
            mode: 'destination',
            lat: -32.48,
            long: -58.23,
            radius: 25,
            destId: 'cdu'
        });

        const cleared = filterReducer(withValue, {
            type: 'SET_GEO',
            groupId: 'location',
            value: null
        });
        expect(cleared.geo.location).toBeUndefined();
    });

    it('CLEAR_GROUP also drops the matching geo slot', () => {
        const state = makeState({
            geo: { location: { mode: 'browser', lat: 1, long: 2, radius: 25 } }
        });
        const cleared = filterReducer(state, { type: 'CLEAR_GROUP', groupId: 'location' });
        expect(cleared.geo.location).toBeUndefined();
    });

    it('CLEAR_ALL wipes state.geo together with the rest', () => {
        const state = makeState({
            geo: { location: { mode: 'browser', lat: 1, long: 2, radius: 25 } }
        });
        const cleared = filterReducer(state, { type: 'CLEAR_ALL' });
        expect(cleared.geo).toEqual({});
    });

    it('initStateFromParams restores destination mode when coords match an option', () => {
        const config: GeoRadiusFilterConfig = {
            id: 'location',
            label: 'Ubicación',
            type: 'geo-radius',
            destinationOptions: [
                { value: 'cdu', label: 'Concepción del Uruguay', lat: -32.48, long: -58.23 }
            ],
            destinationModeLabel: 'Cerca de un destino',
            browserModeLabel: 'Mi ubicación',
            destinationPlaceholder: 'Elegí un destino',
            browserCtaLabel: 'Usar mi ubicación',
            browserPendingLabel: 'Detectando…',
            browserErrorLabel: 'No pudimos detectar tu ubicación',
            radiusUnitLabel: 'km'
        };
        const filters: readonly FilterGroup[] = [config];

        const state = initStateFromParams({
            filters,
            defaultSort: 'featured',
            params: { latitude: '-32.48', longitude: '-58.23', radius: '25' }
        });

        expect(state.geo.location).toEqual({
            mode: 'destination',
            lat: -32.48,
            long: -58.23,
            radius: 25,
            destId: 'cdu'
        });
    });

    it('initStateFromParams falls back to browser mode when coords do not match any option', () => {
        const config: GeoRadiusFilterConfig = {
            id: 'location',
            label: 'Ubicación',
            type: 'geo-radius',
            destinationOptions: [{ value: 'cdu', label: 'CDU', lat: -32.48, long: -58.23 }],
            destinationModeLabel: 'Destino',
            browserModeLabel: 'Mi ubicación',
            destinationPlaceholder: 'Elegí',
            browserCtaLabel: 'Usar ubicación',
            browserPendingLabel: 'Detectando…',
            browserErrorLabel: 'Error',
            radiusUnitLabel: 'km'
        };
        const state = initStateFromParams({
            filters: [config],
            defaultSort: 'featured',
            params: { latitude: '-34.6', longitude: '-58.4', radius: '50' }
        });
        expect(state.geo.location).toEqual({
            mode: 'browser',
            lat: -34.6,
            long: -58.4,
            radius: 50
        });
    });

    it('initStateFromParams ignores partial geo params (missing radius)', () => {
        const config: GeoRadiusFilterConfig = {
            id: 'location',
            label: 'Ubicación',
            type: 'geo-radius',
            destinationOptions: [],
            destinationModeLabel: 'Destino',
            browserModeLabel: 'Mi ubicación',
            destinationPlaceholder: 'Elegí',
            browserCtaLabel: 'Usar ubicación',
            browserPendingLabel: 'Detectando…',
            browserErrorLabel: 'Error',
            radiusUnitLabel: 'km'
        };
        const state = initStateFromParams({
            filters: [config],
            defaultSort: 'featured',
            params: { latitude: '-34.6', longitude: '-58.4' }
        });
        expect(state.geo.location).toBeUndefined();
    });

    it('buildParamsFromState emits latitude / longitude / radius when a geo slot is set', () => {
        const config: GeoRadiusFilterConfig = {
            id: 'location',
            label: 'Ubicación',
            type: 'geo-radius',
            destinationOptions: [],
            destinationModeLabel: 'Destino',
            browserModeLabel: 'Mi ubicación',
            destinationPlaceholder: 'Elegí',
            browserCtaLabel: 'Usar ubicación',
            browserPendingLabel: 'Detectando…',
            browserErrorLabel: 'Error',
            radiusUnitLabel: 'km'
        };
        const state = makeState({
            geo: {
                location: { mode: 'browser', lat: -34.6, long: -58.4, radius: 25 }
            }
        });

        const params = buildParamsFromState({ state, filters: [config] });
        expect(params.get('latitude')).toBe('-34.6');
        expect(params.get('longitude')).toBe('-58.4');
        expect(params.get('radius')).toBe('25');
    });

    // -------------------------------------------------------------------------
    // HOS-142 G-6 — POI proximity-search mode (AC-6)
    // -------------------------------------------------------------------------

    const poiGeoRadiusConfig: GeoRadiusFilterConfig = {
        id: 'location',
        label: 'Ubicación',
        type: 'geo-radius',
        destinationOptions: [
            { value: 'cdu', label: 'Concepción del Uruguay', lat: -32.48, long: -58.23 }
        ],
        destinationModeLabel: 'Un destino',
        browserModeLabel: 'Mi ubicación',
        destinationPlaceholder: 'Elegí un destino',
        browserCtaLabel: 'Usar mi ubicación',
        browserPendingLabel: 'Detectando…',
        browserErrorLabel: 'Error',
        radiusUnitLabel: 'km',
        poiModeLabel: 'Un lugar de interés',
        poiPlaceholder: 'Buscá un lugar...',
        poiSearchingLabel: 'Buscando...',
        poiNoResultsLabel: 'Sin resultados'
    };

    it('SET_GEO stores a poi-mode value with poiId and radius', () => {
        const state = filterReducer(makeState(), {
            type: 'SET_GEO',
            groupId: 'location',
            value: { mode: 'poi', poiId: 'poi-uuid-1', radius: 10 }
        });
        expect(state.geo.location).toEqual({ mode: 'poi', poiId: 'poi-uuid-1', radius: 10 });
    });

    it('initStateFromParams restores poi mode from poiId + radius', () => {
        const state = initStateFromParams({
            filters: [poiGeoRadiusConfig],
            defaultSort: 'featured',
            params: { poiId: 'poi-uuid-1', radius: '10' }
        });
        expect(state.geo.location).toEqual({ mode: 'poi', poiId: 'poi-uuid-1', radius: 10 });
    });

    it('initStateFromParams restores poi mode from poiSlug when poiId is absent', () => {
        const state = initStateFromParams({
            filters: [poiGeoRadiusConfig],
            defaultSort: 'featured',
            params: { poiSlug: 'plaza-san-martin', radius: '25' }
        });
        expect(state.geo.location).toEqual({
            mode: 'poi',
            poiSlug: 'plaza-san-martin',
            radius: 25
        });
    });

    it('initStateFromParams prefers poiId over a stale latitude/longitude pair in the same URL', () => {
        const state = initStateFromParams({
            filters: [poiGeoRadiusConfig],
            defaultSort: 'featured',
            params: {
                poiId: 'poi-uuid-1',
                radius: '10',
                latitude: '-34.6',
                longitude: '-58.4'
            }
        });
        expect(state.geo.location).toEqual({ mode: 'poi', poiId: 'poi-uuid-1', radius: 10 });
    });

    it('buildParamsFromState (AC-6): poi mode emits poiId + radius and NEVER latitude/longitude', () => {
        const state = makeState({
            geo: { location: { mode: 'poi', poiId: 'poi-uuid-1', radius: 10 } }
        });

        const params = buildParamsFromState({ state, filters: [poiGeoRadiusConfig] });

        expect(params.get('poiId')).toBe('poi-uuid-1');
        expect(params.get('radius')).toBe('10');
        expect(params.has('latitude')).toBe(false);
        expect(params.has('longitude')).toBe(false);
        expect(params.has('poiSlug')).toBe(false);
    });

    it('buildParamsFromState emits poiSlug (not poiId) when only poiSlug is set', () => {
        const state = makeState({
            geo: { location: { mode: 'poi', poiSlug: 'plaza-san-martin', radius: 25 } }
        });

        const params = buildParamsFromState({ state, filters: [poiGeoRadiusConfig] });

        expect(params.get('poiSlug')).toBe('plaza-san-martin');
        expect(params.get('radius')).toBe('25');
        expect(params.has('poiId')).toBe(false);
        expect(params.has('latitude')).toBe(false);
        expect(params.has('longitude')).toBe(false);
    });

    it('groupHasActiveSelection / groupActiveCount treat an active poi selection like any other geo-radius selection', () => {
        const state = makeState({
            geo: { location: { mode: 'poi', poiId: 'poi-uuid-1', radius: 10 } }
        });
        expect(groupHasActiveSelection(poiGeoRadiusConfig, state)).toBe(true);
        expect(groupActiveCount(poiGeoRadiusConfig, state)).toBe(1);
    });

    it('is a no-op for keys not provided when extraToggleKeys is omitted', () => {
        // Arrange — when the consumer calls CLEAR_GROUP without
        // `extraToggleKeys` (the common case for groups without priority
        // chips), only the standard group-scoped toggles flip; priority-
        // shortcut toggles are left as-is.
        const state = makeState({
            toggles: { hasWifi: true, hasPool: true },
            selections: { type: ['hotel'] }
        });

        // Act — clear the `type` group (no priority chips).
        const next = filterReducer(state, {
            type: 'CLEAR_GROUP',
            groupId: 'type'
        });

        // Assert
        expect(next.toggles.hasWifi).toBe(true);
        expect(next.toggles.hasPool).toBe(true);
        expect(next.selections.type).toEqual([]);
    });
});

// ---------------------------------------------------------------------------
// HOS-96 T-014/T-015 — categories checkbox group multi-select round-trip
// ---------------------------------------------------------------------------

/**
 * Mirrors the RENAMED `categories` checkbox group (events'
 * `buildEventsFilterGroups` and blog's inline `filterGroups`, both id
 * `'categories'` after T-014/T-015) — proves the generic
 * `initStateFromParams` → `TOGGLE_CHECKBOX` → `buildParamsFromState` pipeline
 * serializes multi-select as `?categories=A,B`, never the old `?category=`.
 */
const categoriesGroup: FilterGroup = {
    id: 'categories',
    label: 'Categoría',
    type: 'checkbox',
    options: [
        { value: 'MUSIC', label: 'Música' },
        { value: 'CULTURE', label: 'Cultura' },
        { value: 'GASTRONOMY', label: 'Gastronomía' }
    ]
};

describe('categories checkbox group — multi-select round-trip (HOS-96 T-014/T-015)', () => {
    it('a single checked box writes a working ?categories= param', () => {
        const withOne = filterReducer(makeState(), {
            type: 'TOGGLE_CHECKBOX',
            groupId: 'categories',
            value: 'MUSIC'
        });

        const params = buildParamsFromState({ state: withOne, filters: [categoriesGroup] });
        expect(params.get('categories')).toBe('MUSIC');
        expect(params.has('category')).toBe(false);
    });

    it('checking a second box ACCUMULATES (?categories=A,B), never the old singular ?category=', () => {
        const withOne = filterReducer(makeState(), {
            type: 'TOGGLE_CHECKBOX',
            groupId: 'categories',
            value: 'MUSIC'
        });
        const withTwo = filterReducer(withOne, {
            type: 'TOGGLE_CHECKBOX',
            groupId: 'categories',
            value: 'CULTURE'
        });

        const params = buildParamsFromState({ state: withTwo, filters: [categoriesGroup] });
        // HOS-524: canonical (sorted) serialization — the same one the chip
        // hrefs use, so chips and sidebar cannot mint two URLs for one filter.
        expect(params.get('categories')).toBe('CULTURE,MUSIC');
        expect(params.has('category')).toBe(false);
    });

    it('unchecking one of two active boxes leaves only the remaining value', () => {
        const twoActive = makeState({ selections: { categories: ['MUSIC', 'CULTURE'] } });
        const oneLeft = filterReducer(twoActive, {
            type: 'TOGGLE_CHECKBOX',
            groupId: 'categories',
            value: 'MUSIC'
        });

        const params = buildParamsFromState({ state: oneLeft, filters: [categoriesGroup] });
        expect(params.get('categories')).toBe('CULTURE');
    });

    it('URL-init round-trip: initStateFromParams reads an existing ?categories=A,B into selections under the renamed id', () => {
        const state = initStateFromParams({
            filters: [categoriesGroup],
            defaultSort: '',
            params: { categories: 'MUSIC,CULTURE' }
        });

        expect(state.selections.categories).toEqual(['MUSIC', 'CULTURE']);
    });

    it('URL-init round-trip: the OLD singular ?category= key does NOT seed the renamed categories group (id mismatch is intentional — category is read separately by the page for backend back-compat, not by the sidebar)', () => {
        const state = initStateFromParams({
            filters: [categoriesGroup],
            defaultSort: '',
            params: { category: 'MUSIC' }
        });

        expect(state.selections.categories).toBeUndefined();
    });
});

/** Minimal fixture mirroring the accommodations sidebar's guest steppers. */
const filters: readonly FilterGroup[] = [
    { id: 'isFeatured', label: 'Featured', type: 'toggle' },
    {
        id: 'adults',
        label: 'Adultos',
        type: 'stepper',
        min: 1,
        max: 10,
        defaultValue: 1,
        emitWhenAtDefault: true
    },
    {
        id: 'children',
        label: 'Niños',
        type: 'stepper',
        min: 0,
        max: 6,
        defaultValue: 0,
        emitWhenAtDefault: true
    }
];

describe('filter-reducer — guest stepper pristine-load leak (BETA-161)', () => {
    it('does not emit adults/children after an unrelated action on a pristine load', () => {
        // Mirrors index.astro's initialParams for a URL with no adults/children —
        // the conditional seeding means those keys are simply absent here.
        const initialState = initStateFromParams({
            filters,
            defaultSort: 'relevance',
            params: { sortBy: 'relevance' }
        });

        expect(initialState.steppers.adults).toBeUndefined();
        expect(initialState.steppers.children).toBeUndefined();

        // A non-guest action — toggling an unrelated filter.
        const nextState = filterReducer(initialState, {
            type: 'SET_TOGGLE',
            groupId: 'isFeatured',
            value: true
        });

        const params = buildParamsFromState({ state: nextState, filters });

        expect(params.has('adults')).toBe(false);
        expect(params.has('children')).toBe(false);
    });

    it('preserves an adults value that was genuinely seeded from a URL param', () => {
        // Mirrors index.astro's initialParams when the URL DID carry ?adults=3.
        const initialState = initStateFromParams({
            filters,
            defaultSort: 'relevance',
            params: { sortBy: 'relevance', adults: '3' }
        });

        expect(initialState.steppers.adults).toBe(3);

        const nextState = filterReducer(initialState, {
            type: 'SET_TOGGLE',
            groupId: 'isFeatured',
            value: true
        });

        const params = buildParamsFromState({ state: nextState, filters });

        expect(params.get('adults')).toBe('3');
    });
});

const PASSTHROUGH_FILTERS: readonly PassthroughFilter[] = [
    { id: 'maxGuests', label: 'Hasta 4 huéspedes', params: { maxGuests: '4' } },
    { id: 'currency', label: 'Moneda: ARS', params: { currency: 'ARS' } }
];

describe('applyPassthroughParams', () => {
    it('writes every owned param onto the params object', () => {
        const params = applyPassthroughParams({
            params: new URLSearchParams('q=casa'),
            passthrough: PASSTHROUGH_FILTERS
        });

        expect(params.toString()).toBe('q=casa&maxGuests=4&currency=ARS');
    });
});
