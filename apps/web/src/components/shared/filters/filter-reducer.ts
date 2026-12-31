/**
 * @file filter-reducer.ts
 * @description Pure reducer, helper functions, and state initializer for FilterSidebar.
 * Extracted to keep the orchestrator component focused on rendering logic.
 */

import { canonicalizeFacetValues } from '@/lib/filters/canonical-facet-order';
import type {
    FilterAction,
    FilterGroup,
    FilterState,
    PassthroughFilter
} from './filter-types/filter.types';

// --- Reducer ---

/**
 * Pure reducer for the FilterSidebar state machine.
 * Handles all filter action types: checkbox, radio, range, search, sort,
 * stepper, toggle, date-range, clear group, and clear all.
 */
export function filterReducer(state: FilterState, action: FilterAction): FilterState {
    switch (action.type) {
        case 'TOGGLE_CHECKBOX': {
            const current = state.selections[action.groupId] ?? [];
            const updated = current.includes(action.value)
                ? current.filter((v) => v !== action.value)
                : [...current, action.value];
            return { ...state, selections: { ...state.selections, [action.groupId]: updated } };
        }
        case 'SET_RADIO':
            return {
                ...state,
                selections: {
                    ...state.selections,
                    // The empty value is the "show all" option: no selection at all.
                    [action.groupId]: action.value === '' ? [] : [action.value]
                }
            };
        case 'SET_RANGE': {
            const prev = state.ranges[action.groupId] ?? { min: '', max: '' };
            return {
                ...state,
                ranges: {
                    ...state.ranges,
                    [action.groupId]: { ...prev, [action.field]: action.value }
                }
            };
        }
        case 'SET_SEARCH':
            return { ...state, search: action.value };
        case 'SET_SORT':
            return { ...state, sort: action.value };
        case 'SET_STEPPER':
            return { ...state, steppers: { ...state.steppers, [action.groupId]: action.value } };
        case 'SET_TOGGLE':
            return { ...state, toggles: { ...state.toggles, [action.groupId]: action.value } };
        case 'SET_DATE_RANGE':
            return {
                ...state,
                dates: {
                    ...state.dates,
                    [action.groupId]: { from: action.from, to: action.to }
                }
            };
        case 'SET_GEO': {
            if (action.value === null) {
                const { [action.groupId]: _removed, ...rest } = state.geo;
                return { ...state, geo: rest };
            }
            return {
                ...state,
                geo: { ...state.geo, [action.groupId]: action.value }
            };
        }
        case 'REMOVE_FILTER': {
            const current = state.selections[action.groupId] ?? [];
            return {
                ...state,
                selections: {
                    ...state.selections,
                    [action.groupId]: current.filter((v) => v !== action.value)
                }
            };
        }
        case 'CLEAR_GROUP': {
            const { [action.groupId]: _removed, ...restRanges } = state.ranges;
            const { [action.groupId]: _removedDate, ...restDates } = state.dates;
            const { [action.groupId]: _removedGeo, ...restGeo } = state.geo;
            const extraReset: Record<string, boolean> = {};
            for (const key of action.extraToggleKeys ?? []) {
                extraReset[key] = false;
            }
            return {
                ...state,
                selections: { ...state.selections, [action.groupId]: [] },
                steppers: { ...state.steppers, [action.groupId]: 0 },
                toggles: {
                    ...state.toggles,
                    [action.groupId]: false,
                    [`${action.groupId}_includeNull`]: false,
                    // Price-composite sub-toggles. Harmless when the group is
                    // not a price-composite. `includeUnpriced` resets to its
                    // default of TRUE so the URL drops the param.
                    [`${action.groupId}_isFree`]: false,
                    [`${action.groupId}_includeUnpriced`]: true,
                    ...extraReset
                },
                ranges: restRanges,
                dates: restDates,
                geo: restGeo
            };
        }
        case 'CLEAR_ALL':
            return {
                selections: {},
                ranges: {},
                steppers: {},
                toggles: {},
                dates: {},
                geo: {},
                search: '',
                sort: state.sort
            };
        default:
            return state;
    }
}

// --- Helpers ---

/**
 * Returns the default stepper value for a given filter group.
 * For non-stepper groups, returns 0.
 */
export function getStepperDefault(group: FilterGroup): number {
    if (group.type === 'stepper') return group.defaultValue ?? group.min ?? 0;
    return 0;
}

/**
 * Returns true when the given group has any active selection in the current state.
 */
export function groupHasActiveSelection(group: FilterGroup, state: FilterState): boolean {
    if (group.type === 'section-header') return false;
    if (group.type === 'checkbox' || group.type === 'radio' || group.type === 'select-search') {
        return (state.selections[group.id] ?? []).length > 0;
    }
    if (group.type === 'icon-chips') {
        const hasSelections = (state.selections[group.id] ?? []).length > 0;
        const hasPriorityActive =
            group.priorityOptions?.some((p) => state.toggles[p.value] === true) ?? false;
        return hasSelections || hasPriorityActive;
    }
    if (group.type === 'stepper') {
        // `emitWhenAtDefault` controls URL emission only (so context fields
        // like adults/children survive pagination); a value at its default is
        // never "active" from the user's POV.
        const def = getStepperDefault(group);
        const stateVal = state.steppers[group.id];
        return (stateVal ?? def) > def;
    }
    if (group.type === 'stars') {
        const includeNullDefault = group.defaultIncludeNull === true;
        const includeNullState = state.toggles[`${group.id}_includeNull`];
        const includeNullChanged =
            includeNullState !== undefined && includeNullState !== includeNullDefault;
        return includeNullChanged || (state.steppers[group.id] ?? 0) > 0;
    }
    if (group.type === 'toggle') return !!state.toggles[group.id];
    if (group.type === 'price-composite') {
        // Active if isFree is set, OR includeUnpriced is explicitly OFF
        // (server default is ON), OR the dual-range has non-default values.
        const isFree = !!state.toggles[`${group.id}_isFree`];
        const includeUnpricedDefault = true;
        const includeUnpriced =
            state.toggles[`${group.id}_includeUnpriced`] ?? includeUnpricedDefault;
        const range = state.ranges[group.id];
        const rangeActive = !!(
            (range?.min && range.min !== String(group.min)) ||
            (range?.max && range.max !== String(group.max))
        );
        return isFree || includeUnpriced !== includeUnpricedDefault || rangeActive;
    }
    if (group.type === 'dual-range') {
        const range = state.ranges[group.id];
        const includeNullDefault = group.defaultIncludeNull === true;
        const includeNullState = state.toggles[`${group.id}_includeNull`];
        const includeNullChanged =
            includeNullState !== undefined && includeNullState !== includeNullDefault;
        return (
            includeNullChanged ||
            !!(
                (range?.min && range.min !== String(group.min)) ||
                (range?.max && range.max !== String(group.max))
            )
        );
    }
    if (group.type === 'date-range') {
        const v = state.dates[group.id];
        return !!(v?.from || v?.to);
    }
    if (group.type === 'geo-radius') {
        return state.geo[group.id] !== undefined;
    }
    return false;
}

/**
 * Returns the number of active selections for a multi-select filter group,
 * or `null` for filter types where a count is not meaningful (toggles,
 * single-value ranges, search, date pickers, etc).
 *
 * Consumed by `FilterGroup` to render a `[N]` count badge next to the group
 * label so users can see how many options they have selected at a glance
 * without expanding the group.
 *
 * Only the multi-select families return a number — those are the cases where
 * the user can stack multiple values, and the count adds information beyond
 * the dot/tint that already signal "this group is active".
 */
export function groupActiveCount(group: FilterGroup, state: FilterState): number | null {
    if (group.type === 'checkbox' || group.type === 'radio' || group.type === 'select-search') {
        const count = (state.selections[group.id] ?? []).length;
        return count > 0 ? count : null;
    }
    if (group.type === 'icon-chips') {
        const selectionsCount = (state.selections[group.id] ?? []).length;
        const priorityCount =
            group.priorityOptions?.filter((p) => state.toggles[p.value] === true).length ?? 0;
        const total = selectionsCount + priorityCount;
        return total > 0 ? total : null;
    }
    if (group.type === 'geo-radius') {
        return state.geo[group.id] === undefined ? null : 1;
    }
    return null;
}

/**
 * Computes the initial collapsed state for each filter group.
 * Active groups, opt-in groups and the first collapsible group are expanded,
 * unless the group explicitly forces its initial state to collapsed.
 */
export function computeInitialCollapsed({
    filters,
    state
}: {
    readonly filters: readonly FilterGroup[];
    readonly state: FilterState;
}): Record<string, boolean> {
    const result: Record<string, boolean> = {};
    let isFirstCollapsible = true;
    for (const group of filters) {
        // Section headers and inline toggles don't have collapsed state — skip them so they
        // don't burn the "expand the first group" allowance either.
        if (group.type === 'section-header' || group.type === 'toggle') continue;
        const hasActive = groupHasActiveSelection(group, state);
        // Groups can opt into a forced-collapsed default so secondary sections
        // stay quiet until the user opens them, regardless of their position.
        const forcedCollapsed = group.type === 'geo-radius' && group.defaultCollapsed === true;
        const expand =
            (hasActive || isFirstCollapsible || group.defaultExpanded) && !forcedCollapsed;
        result[group.id] = !expand;
        isFirstCollapsible = false;
    }
    return result;
}

/**
 * Builds the initial FilterState from a plain params record (server-provided or
 * parsed from `window.location.search`). Intended to be used as the `useReducer`
 * lazy initializer to avoid hydration flashes.
 */
export function initStateFromParams({
    filters,
    defaultSort,
    params
}: {
    readonly filters: readonly FilterGroup[];
    readonly defaultSort: string;
    readonly params: Readonly<Record<string, string>>;
}): FilterState {
    const selections: Record<string, string[]> = {};
    const ranges: Record<string, { min: string; max: string }> = {};
    const steppers: Record<string, number> = {};
    const toggles: Record<string, boolean> = {};
    const dates: Record<string, { from: string; to: string }> = {};
    const geo: Record<string, FilterState['geo'][string]> = {};
    const search = params.q ?? '';
    const sort = params.sortBy ?? defaultSort;

    for (const group of filters) {
        if (group.type === 'section-header') continue;
        if (
            group.type === 'checkbox' ||
            group.type === 'radio' ||
            group.type === 'select-search' ||
            group.type === 'icon-chips'
        ) {
            const val = params[group.id];
            if (val) selections[group.id] = val.split(',');
        }
        if (group.type === 'icon-chips' && group.priorityOptions) {
            // Priority chips emit independent boolean toggle params
            // (e.g. `hasWifi=true`, `hasPool=true`). Each chip's `value`
            // IS the URL param name.
            for (const opt of group.priorityOptions) {
                if (params[opt.value] === 'true') toggles[opt.value] = true;
            }
        }
        if (group.type === 'dual-range') {
            const cap = group.id.charAt(0).toUpperCase() + group.id.slice(1);
            const min = params[`min${cap}`] ?? '';
            const max = params[`max${cap}`] ?? '';
            if (min || max) ranges[group.id] = { min, max };
            const includeNullParam = group.includeNullParam;
            if (includeNullParam) {
                if (group.defaultIncludeNull === true) {
                    // Default checked: ON unless URL explicitly says 'false'.
                    toggles[`${group.id}_includeNull`] = params[includeNullParam] !== 'false';
                } else if (params[includeNullParam] === 'true') {
                    toggles[`${group.id}_includeNull`] = true;
                }
            }
        }
        if (group.type === 'stepper') {
            const val = params[group.id];
            if (val) steppers[group.id] = Number(val);
        }
        if (group.type === 'stars') {
            const val = params.minRating;
            if (val) steppers[group.id] = Number(val);
            const includeNullParam = group.includeNullParam;
            if (includeNullParam) {
                if (group.defaultIncludeNull === true) {
                    toggles[`${group.id}_includeNull`] = params[includeNullParam] !== 'false';
                } else if (params[includeNullParam] === 'true') {
                    toggles[`${group.id}_includeNull`] = true;
                }
            }
        }
        if (group.type === 'toggle') {
            if (params[group.id] === 'true') toggles[group.id] = true;
        }
        if (group.type === 'date-range') {
            const fromParam = group.fromParam ?? 'checkIn';
            const toParam = group.toParam ?? 'checkOut';
            const from = params[fromParam] ?? '';
            const to = params[toParam] ?? '';
            if (from || to) dates[group.id] = { from, to };
        }
        if (group.type === 'price-composite') {
            if (params.isFree === 'true') toggles[`${group.id}_isFree`] = true;
            if (params.includeUnpriced === 'false') {
                toggles[`${group.id}_includeUnpriced`] = false;
            } else {
                // Default: include unpriced events. Server treats absent as TRUE.
                toggles[`${group.id}_includeUnpriced`] = true;
            }
            const min = params.minPrice ?? '';
            const max = params.maxPrice ?? '';
            if (min || max) ranges[group.id] = { min, max };
        }
        if (group.type === 'geo-radius') {
            const radius = Number.parseFloat(params.radius ?? '');
            const poiId = params.poiId;
            const poiSlug = params.poiSlug;
            // HOS-142 G-6: a `poiId`/`poiSlug` param (mutually exclusive with
            // `latitude`/`longitude` server-side, HOS-113 §6.2) restores POI
            // mode. Checked first — a URL carrying both a stale
            // latitude/longitude AND a poiId reflects the poiId as the more
            // recent, more specific selection.
            if ((poiId || poiSlug) && Number.isFinite(radius)) {
                geo[group.id] = {
                    mode: 'poi',
                    radius,
                    ...(poiId ? { poiId } : {}),
                    ...(poiSlug ? { poiSlug } : {})
                };
            } else {
                const lat = Number.parseFloat(params.latitude ?? '');
                const long = Number.parseFloat(params.longitude ?? '');
                if (Number.isFinite(lat) && Number.isFinite(long) && Number.isFinite(radius)) {
                    // Decide which mode the URL belongs to: if the coordinates
                    // match one of the config's destinations, restore destination
                    // mode and remember the matched id; otherwise fall back to
                    // browser mode (user shared their location previously).
                    const matchedDest = group.destinationOptions.find(
                        (opt) => opt.lat === lat && opt.long === long
                    );
                    geo[group.id] = matchedDest
                        ? {
                              mode: 'destination',
                              lat,
                              long,
                              radius,
                              destId: matchedDest.value
                          }
                        : { mode: 'browser', lat, long, radius };
                }
            }
        }
    }

    return { selections, ranges, steppers, toggles, dates, geo, search, sort };
}

/**
 * Builds URLSearchParams from the current filter state.
 * Used in `buildParams` inside the FilterSidebar component.
 */
export function buildParamsFromState({
    state,
    filters
}: {
    readonly state: FilterState;
    readonly filters: readonly FilterGroup[];
}): URLSearchParams {
    const params = new URLSearchParams();
    if (state.search) params.set('q', state.search);
    if (state.sort) params.set('sortBy', state.sort);
    for (const [id, values] of Object.entries(state.selections)) {
        // HOS-524: the sidebar is the SECOND writer of the facet CSV params the
        // chip rows write (`types`, `categories`, `attractions`, plus its own
        // `amenities`/`features`). It publishes no crawlable links — it
        // navigates from JavaScript — but serializing in checkbox-click order
        // would still mint a DIFFERENT URL than the chips for the very same
        // selection, splitting the edge cache and the analytics. One ordering
        // rule, applied at every writer.
        if (values.length > 0) {
            params.set(id, canonicalizeFacetValues({ values }).join(','));
        }
    }
    for (const [id, range] of Object.entries(state.ranges)) {
        const cap = id.charAt(0).toUpperCase() + id.slice(1);
        if (range.min) params.set(`min${cap}`, range.min);
        if (range.max) params.set(`max${cap}`, range.max);
    }
    for (const group of filters) {
        if (group.type === 'section-header') continue;
        if (group.type === 'icon-chips' && group.priorityOptions) {
            // Emit each priority chip as `?<value>=true` when active. Absent
            // means the server treats it as off — no need to emit `false`.
            for (const opt of group.priorityOptions) {
                if (state.toggles[opt.value] === true) {
                    params.set(opt.value, 'true');
                }
            }
        }
        if (group.type === 'stepper' || group.type === 'stars') {
            const def = getStepperDefault(group);
            const stateVal = state.steppers[group.id];
            const val = stateVal ?? def;
            const shouldEmit =
                group.type === 'stepper' && group.emitWhenAtDefault === true
                    ? stateVal !== undefined
                    : val > def;
            if (shouldEmit)
                params.set(group.type === 'stars' ? 'minRating' : group.id, String(val));
        }
        if (group.type === 'toggle' && state.toggles[group.id]) {
            params.set(group.id, 'true');
        }
        if ((group.type === 'dual-range' || group.type === 'stars') && group.includeNullParam) {
            const isOn = state.toggles[`${group.id}_includeNull`];
            if (group.defaultIncludeNull === true) {
                // Default ON: only emit when explicitly OFF, so absent = checked.
                if (isOn === false) params.set(group.includeNullParam, 'false');
            } else if (isOn === true) {
                params.set(group.includeNullParam, 'true');
            }
        }
        if (group.type === 'date-range') {
            const v = state.dates[group.id];
            const fromParam = group.fromParam ?? 'checkIn';
            const toParam = group.toParam ?? 'checkOut';
            if (v?.from) params.set(fromParam, v.from);
            if (v?.to) params.set(toParam, v.to);
        }
        if (group.type === 'price-composite') {
            const isFree = !!state.toggles[`${group.id}_isFree`];
            if (isFree) params.set('isFree', 'true');
            // Only emit includeUnpriced when explicitly OFF — server default is TRUE,
            // so an absent param means "include unpriced".
            const includeUnpricedRaw = state.toggles[`${group.id}_includeUnpriced`];
            const includeUnpriced = includeUnpricedRaw ?? true;
            if (!includeUnpriced) params.set('includeUnpriced', 'false');
            // Price range is only meaningful when not filtering free-only.
            if (!isFree) {
                const range = state.ranges[group.id];
                if (range?.min && range.min !== String(group.min))
                    params.set('minPrice', range.min);
                if (range?.max && range.max !== String(group.max))
                    params.set('maxPrice', range.max);
            }
        }
        if (group.type === 'geo-radius') {
            const value = state.geo[group.id];
            if (value) {
                // HOS-142 G-6 / AC-6: 'poi' mode emits `poiId`/`poiSlug` +
                // `radius` — deliberately NEVER `latitude`/`longitude`, which
                // the server resolves itself from the POI (HOS-113 §6.2).
                // `poiId` wins over `poiSlug` when both are somehow set,
                // mirroring the server's own precedence.
                if (value.mode === 'poi' && (value.poiId || value.poiSlug)) {
                    if (value.poiId) {
                        params.set('poiId', value.poiId);
                    } else if (value.poiSlug) {
                        params.set('poiSlug', value.poiSlug);
                    }
                    params.set('radius', String(value.radius));
                } else if (value.lat !== undefined && value.long !== undefined) {
                    params.set('latitude', String(value.lat));
                    params.set('longitude', String(value.long));
                    params.set('radius', String(value.radius));
                }
            }
        }
    }
    return params;
}

/**
 * Writes the params owned by the still-active passthrough filters (HOS-3197)
 * into a params object built from the sidebar state. The state builder knows
 * nothing about them, so without this step the first sidebar interaction would
 * silently drop every URL filter that has no control.
 */
export function applyPassthroughParams({
    params,
    passthrough
}: {
    readonly params: URLSearchParams;
    readonly passthrough: readonly PassthroughFilter[];
}): URLSearchParams {
    for (const filter of passthrough) {
        for (const [key, value] of Object.entries(filter.params)) {
            params.set(key, value);
        }
    }
    return params;
}
