/**
 * @file compare-store.ts
 * @description Listing comparison stores for web: one independent store per
 * comparable vertical (accommodation, venue, experience; HOS-3128).
 *
 * Pub/sub stores for managing the set of listings the user has selected for
 * side-by-side comparison. Module-level singletons with a subscriber pattern
 * compatible with React's `useSyncExternalStore`.
 *
 * A comparison NEVER mixes verticals: each vertical owns its own selection, its
 * own compare-mode flag and its own localStorage keys (see
 * {@link COMPARE_VERTICAL_CONFIG}), so a venue can never end up in the
 * accommodation comparison however stale the browser state is. The
 * un-parameterised exports below (`addToCompare`, `useCompareStore`, ...) act on
 * the accommodation store, exactly as before HOS-3128; any other vertical is
 * reached through {@link getCompareStore} or the `vertical` argument of the
 * hooks.
 *
 * State model (SPEC-288), per vertical:
 * - `ids` — the canonical, insertion-order-preserving, deduplicated ID list.
 *   This is what the entitlement guard and the protected compare endpoint
 *   consume. Persisted as a plain `string[]`.
 * - `items` — the same selection enriched with display metadata
 *   (`name`, `thumbnailUrl`) so the floating compare bar can render thumbnails
 *   and labels without a network round-trip. Metadata is supplied opportunistically
 *   by the selecting UI ({@link addToCompare}'s optional `meta` argument) and
 *   persisted separately; `items` is always derived from `ids` (the source of
 *   truth for ordering) joined with that metadata.
 *
 * Features:
 * - Insertion-order-preserving, deduplicated ID set.
 * - localStorage persistence so the selection survives page navigation, with a
 *   sliding 7-day time-to-live (see `compare-store-core.ts`): a selection left untouched
 *   past the TTL is discarded on the next load, so an abandoned comparison
 *   does not silently reappear weeks later.
 * - SSR-safe: `getServerSnapshot` returns a stable empty state for
 *   Astro island rendering, preventing hydration mismatches.
 * - React hook {@link useCompareStore} for island components.
 *
 * Compare MODE (HOS-85):
 * A second, independent sibling flag tracks whether "compare mode" (the
 * selecting UI shown on a listing) is currently active. It is kept separate
 * from the selection state — the two change for different reasons and at
 * different rates, and consumers that only care about the selection (e.g. the
 * floating compare bar) should not re-render every time mode toggles.
 *
 * Because `apps/web` is an Astro MPA (every navigation is a full page reload),
 * compare mode is persisted to localStorage so it survives reloads while
 * browsing a vertical's section. It must NOT leak into unrelated sections of the
 * site, so {@link clearCompareModeIfOutsideSection} is provided for the layout
 * to call on bootstrap: for every vertical it turns mode OFF and drops the
 * selection whenever the current path is not under that vertical's
 * `/{locale}/{section}/...`.
 *
 * @example
 * ```tsx
 * // In a React island:
 * import { useCompareStore, toggleCompare } from '@/store/compare-store';
 *
 * function CompareToggle({ id }: { id: string }) {
 *   const { ids } = useCompareStore();
 *   return (
 *     <button onClick={() => toggleCompare(id)}>
 *       {ids.includes(id) ? 'Remove from compare' : 'Add to compare'}
 *     </button>
 *   );
 * }
 * ```
 */

import { useSyncExternalStore } from 'react';
import { SUPPORTED_LOCALES } from '@/lib/i18n';
import {
    type CompareItem,
    type CompareItemMeta,
    type CompareState,
    type CompareStore,
    createCompareStore
} from './compare-store-core';
import {
    COMPARE_VERTICAL_CONFIG,
    COMPARE_VERTICALS,
    type CompareVertical,
    DEFAULT_COMPARE_VERTICAL
} from './compare-verticals';

export type { CompareItem, CompareItemMeta, CompareState, CompareStore };

/** One store per comparable vertical, created once at module load. */
const STORES: Readonly<Record<CompareVertical, CompareStore>> = {
    accommodation: createCompareStore('accommodation'),
    venue: createCompareStore('venue'),
    experience: createCompareStore('experience')
};

/**
 * The comparison store of a vertical.
 *
 * @param vertical - Vertical whose store to read.
 * @returns That vertical's singleton {@link CompareStore}.
 */
export function getCompareStore(vertical: CompareVertical): CompareStore {
    return STORES[vertical];
}

/** Store the legacy, un-parameterised exports act on. */
const DEFAULT_STORE = STORES[DEFAULT_COMPARE_VERTICAL];

// ---------------------------------------------------------------------------
// Accommodation API (unchanged signatures)
// ---------------------------------------------------------------------------

/**
 * Re-read the accommodation selection from localStorage. Called once at module
 * load and exported so tests can simulate a fresh page load after pre-populating
 * localStorage.
 */
export function loadFromStorage(): void {
    DEFAULT_STORE.loadFromStorage();
}

/**
 * Re-read the accommodation compare-mode flag from localStorage. Exported so
 * tests (and the toggle island) can resync after a reload.
 */
export function loadCompareModeFromStorage(): void {
    DEFAULT_STORE.loadCompareModeFromStorage();
}

/**
 * Subscribe to accommodation compare store state changes.
 *
 * @param listener - Invoked whenever the store state changes.
 * @returns Unsubscribe function.
 */
export function subscribe(listener: () => void): () => void {
    return DEFAULT_STORE.subscribe(listener);
}

/**
 * Return the current accommodation compare state snapshot. Returns the **same
 * object reference** when nothing has changed.
 *
 * @returns Current {@link CompareState}.
 */
export function getSnapshot(): CompareState {
    return DEFAULT_STORE.getSnapshot();
}

/**
 * Return a stable empty snapshot for Astro SSR and hydration, so islands never
 * read localStorage on the server.
 *
 * @returns Canonical empty {@link CompareState}.
 */
export function getServerSnapshot(): CompareState {
    return DEFAULT_STORE.getServerSnapshot();
}

/**
 * Add an accommodation ID to the comparison list. A duplicate ID is silently
 * ignored for ordering, but its display metadata is refreshed when provided.
 *
 * @param id - Accommodation ID to add.
 * @param meta - Optional display metadata (name + thumbnail) for the compare bar.
 */
export function addToCompare(id: string, meta?: CompareItemMeta): void {
    DEFAULT_STORE.add(id, meta);
}

/**
 * Remove an accommodation ID from the comparison list. No-op when absent.
 *
 * @param id - Accommodation ID to remove.
 */
export function removeFromCompare(id: string): void {
    DEFAULT_STORE.remove(id);
}

/**
 * Toggle an accommodation ID in the comparison list.
 *
 * @param id - Accommodation ID to toggle.
 * @param meta - Optional display metadata applied when the toggle adds the ID.
 */
export function toggleCompare(id: string, meta?: CompareItemMeta): void {
    DEFAULT_STORE.toggle(id, meta);
}

/**
 * Remove all accommodation IDs (and metadata) from the comparison list. No-op
 * when already empty (no listeners notified, no I/O).
 */
export function clearCompare(): void {
    DEFAULT_STORE.clear();
}

/**
 * Whether an accommodation ID is currently in the comparison list.
 *
 * @param id - Accommodation ID to check.
 * @returns `true` if the ID is present.
 */
export function isInCompare(id: string): boolean {
    return DEFAULT_STORE.has(id);
}

/**
 * React hook for subscribing to a vertical's compare store in island components.
 *
 * Uses `useSyncExternalStore` for concurrent-mode–safe subscriptions and
 * supplies the server snapshot so Astro island rendering never attempts to read
 * localStorage on the server.
 *
 * @param vertical - Vertical to read; defaults to accommodation.
 * @returns Current {@link CompareState} snapshot, updated on every change.
 */
export function useCompareStore(
    vertical: CompareVertical = DEFAULT_COMPARE_VERTICAL
): CompareState {
    const store = STORES[vertical];
    return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getServerSnapshot);
}

// ---------------------------------------------------------------------------
// Compare mode (HOS-85) — sibling flag, see the file header note.
// ---------------------------------------------------------------------------

/**
 * Set the accommodation compare-mode flag, persist it, and notify subscribers.
 * No-op when unchanged.
 *
 * @param enabled - Whether compare mode should be active.
 */
export function setCompareMode(enabled: boolean): void {
    DEFAULT_STORE.setMode(enabled);
}

/** Toggle the accommodation compare-mode flag. */
export function toggleCompareMode(): void {
    DEFAULT_STORE.toggleMode();
}

/**
 * Whether `pathname` falls under a vertical's listing section
 * (`/{locale}/{section}/...`) for any supported locale.
 */
function isSectionPath({
    pathname,
    vertical
}: {
    readonly pathname: string;
    readonly vertical: CompareVertical;
}): boolean {
    const [locale, section] = pathname.split('/').filter((segment) => segment.length > 0);
    return (
        (SUPPORTED_LOCALES as readonly string[]).includes(locale ?? '') &&
        section === COMPARE_VERTICAL_CONFIG[vertical].section
    );
}

/**
 * Reset every vertical's compare experience (mode flag AND selection) whose
 * section `pathname` is outside of, leaving the vertical the path is inside
 * untouched.
 *
 * Each comparison is deliberately scoped to its own `/{locale}/{section}/...`:
 * since `apps/web` is an Astro MPA/ClientRouter app, both the mode flag and the
 * selection persist in localStorage across navigations. Without this call they
 * would leak into unrelated sections, so a user leaving a section and coming
 * back would see a stale, previously-built selection reappear. Navigating
 * between a section's listing and its detail pages (both under the section)
 * preserves the in-progress selection. Because every other vertical is cleared
 * while one section is open, a comparison can never mix verticals either.
 *
 * Intended to be called once on every page load by the base layout.
 *
 * @param pathname - The current pathname to check, e.g. `Astro.url.pathname`.
 *
 * @example
 * ```ts
 * clearCompareModeIfOutsideSection('/es/mi-cuenta/'); // clears every vertical
 * clearCompareModeIfOutsideSection('/es/alojamientos/'); // keeps accommodation only
 * clearCompareModeIfOutsideSection('/es/comer-y-salir/x/'); // keeps venue only
 * ```
 */
export function clearCompareModeIfOutsideSection(pathname: string): void {
    for (const vertical of COMPARE_VERTICALS) {
        if (isSectionPath({ pathname, vertical })) continue;
        const store = STORES[vertical];
        store.setMode(false);
        store.clear();
    }
}

/**
 * Subscribe to accommodation compare-mode changes. Kept separate from
 * {@link subscribe} so consumers only re-render for the state they care about.
 *
 * @param listener - Invoked whenever the compare-mode flag changes.
 * @returns Unsubscribe function.
 */
export function subscribeToCompareMode(listener: () => void): () => void {
    return DEFAULT_STORE.subscribeToMode(listener);
}

/**
 * Return the current accommodation compare-mode flag.
 *
 * @returns `true` if compare mode is currently active.
 */
export function getCompareModeSnapshot(): boolean {
    return DEFAULT_STORE.getModeSnapshot();
}

/**
 * Return the compare-mode flag used during Astro SSR and hydration: always
 * `false`, since mode is a client-only, section-scoped concept.
 *
 * @returns `false`.
 */
export function getCompareModeServerSnapshot(): boolean {
    return DEFAULT_STORE.getModeServerSnapshot();
}

/**
 * React hook for subscribing to a vertical's compare-mode flag in islands.
 *
 * @param vertical - Vertical to read; defaults to accommodation.
 * @returns `true` if compare mode is currently active, updated on every change.
 */
export function useCompareMode(vertical: CompareVertical = DEFAULT_COMPARE_VERTICAL): boolean {
    const store = STORES[vertical];
    return useSyncExternalStore(
        store.subscribeToMode,
        store.getModeSnapshot,
        store.getModeServerSnapshot
    );
}
