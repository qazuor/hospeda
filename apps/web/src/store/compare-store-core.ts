/**
 * @file compare-store-core.ts
 * @description The framework-free engine behind the listing comparison stores
 * (HOS-3128): the state types and {@link createCompareStore}, which builds ONE
 * vertical's store (selection, display metadata, compare mode, localStorage
 * persistence with a sliding TTL). Everything stateful lives in the closure of
 * one `createCompareStore` call, so two verticals share no state, no listener
 * and no storage key.
 *
 * Consumers import the facade, `compare-store.ts`, which owns the per-vertical
 * singletons, the React hooks and the section-scoped clearing.
 *
 * @module store/compare-store-core
 */

import { COMPARE_VERTICAL_CONFIG, type CompareVertical } from './compare-verticals';

/**
 * Display metadata for a selected listing. Supplied by the selecting UI
 * so the compare bar can render a thumbnail + label without re-fetching.
 */
export interface CompareItemMeta {
    /** Human-readable listing name (used for label + alt text). */
    readonly name: string;
    /** Thumbnail image URL. Optional — the bar falls back to a placeholder. */
    readonly thumbnailUrl?: string;
}

/**
 * A selected listing: its ID plus any known display metadata. `name` /
 * `thumbnailUrl` are optional because an ID can be restored from storage or
 * added without metadata; the UI degrades gracefully when they are missing.
 */
export interface CompareItem {
    readonly id: string;
    readonly name?: string;
    readonly thumbnailUrl?: string;
}

/**
 * Snapshot shape returned by `getSnapshot` and {@link useCompareStore}.
 * Always immutable — mutators replace the reference instead of mutating.
 */
export interface CompareState {
    /** Canonical ordered, deduplicated list of listing IDs. */
    readonly ids: readonly string[];
    /** The same selection enriched with display metadata, in `ids` order. */
    readonly items: readonly CompareItem[];
}

/**
 * Time-to-live for a persisted comparison selection: 7 days of inactivity.
 *
 * Refreshed on every selection change (sliding window), so the window counts
 * from the last time the user touched the comparison. On load, a selection
 * older than this — or one carrying no timestamp at all (unknown age, e.g. a
 * pre-TTL selection) — is discarded, so a comparison started and abandoned long
 * ago never silently reappears when the user returns straight to the section.
 */
const COMPARE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/** Canonical empty state. Used as the initial snapshot and the server snapshot. */
const EMPTY_STATE: CompareState = { ids: [], items: [] };

/** localStorage keys of one vertical's store (namespaced and versioned). */
function storageKeys(vertical: CompareVertical): {
    readonly ids: string;
    readonly meta: string;
    readonly mode: string;
    readonly savedAt: string;
} {
    const infix = COMPARE_VERTICAL_CONFIG[vertical].storageInfix;
    return {
        ids: `hospeda:compare:${infix}v1`,
        meta: `hospeda:compare:${infix}meta:v1`,
        mode: `hospeda:compare:${infix}mode:v1`,
        savedAt: `hospeda:compare:${infix}savedAt:v1`
    };
}

/** The mutable API of one vertical's comparison store. */
export interface CompareStore {
    /** Re-read the persisted selection (+ metadata) from localStorage. */
    readonly loadFromStorage: () => void;
    /** Re-read the persisted compare-mode flag from localStorage. */
    readonly loadCompareModeFromStorage: () => void;
    /** `useSyncExternalStore`-compatible selection subscribe. */
    readonly subscribe: (listener: () => void) => () => void;
    /** Current selection snapshot (same reference while unchanged). */
    readonly getSnapshot: () => CompareState;
    /** Stable empty snapshot for SSR / hydration. */
    readonly getServerSnapshot: () => CompareState;
    /** Add a listing (duplicates keep their position, metadata refreshes). */
    readonly add: (id: string, meta?: CompareItemMeta) => void;
    /** Remove a listing; no-op when absent. */
    readonly remove: (id: string) => void;
    /** Add when absent, remove when present. */
    readonly toggle: (id: string, meta?: CompareItemMeta) => void;
    /** Drop the whole selection; no-op when already empty. */
    readonly clear: () => void;
    /** Whether the listing is currently selected. */
    readonly has: (id: string) => boolean;
    /** Set the compare-mode flag (no-op when unchanged). */
    readonly setMode: (enabled: boolean) => void;
    /** Flip the compare-mode flag. */
    readonly toggleMode: () => void;
    /** `useSyncExternalStore`-compatible compare-mode subscribe. */
    readonly subscribeToMode: (listener: () => void) => () => void;
    /** Current compare-mode flag. */
    readonly getModeSnapshot: () => boolean;
    /** Compare-mode flag used during SSR / hydration: always `false`. */
    readonly getModeServerSnapshot: () => boolean;
}

/**
 * Builds the store of one vertical. Everything stateful lives in this closure,
 * so two verticals share no state, no listener and no storage key.
 *
 * @param vertical - Vertical the store belongs to.
 * @returns The vertical's {@link CompareStore}.
 */
export function createCompareStore(vertical: CompareVertical): CompareStore {
    const keys = storageKeys(vertical);

    /** Current snapshot. Replaced (never mutated) on every change. */
    let snapshot: CompareState = EMPTY_STATE;
    /** Per-ID display metadata. Not ordered — ordering always comes from `ids`. */
    let metaById = new Map<string, CompareItemMeta>();
    const listeners = new Set<() => void>();
    /**
     * Current compare-mode flag. Kept apart from {@link CompareState}: it changes
     * independently of the selection and has its own listener set.
     */
    let compareModeEnabled = false;
    const modeListeners = new Set<() => void>();

    const emitChange = (): void => {
        for (const listener of listeners) {
            listener();
        }
    };

    const emitModeChange = (): void => {
        for (const listener of modeListeners) {
            listener();
        }
    };

    /** Build an immutable state from an ordered ID list joined with known metadata. */
    const buildState = (ids: readonly string[]): CompareState => {
        const frozenIds = [...ids];
        const items = frozenIds.map((id): CompareItem => {
            const meta = metaById.get(id);
            return meta ? { id, name: meta.name, thumbnailUrl: meta.thumbnailUrl } : { id };
        });
        return { ids: frozenIds, items };
    };

    /** Write ids + metadata + TTL anchor. Silent no-op in SSR or when storage throws. */
    const persist = (): void => {
        if (typeof window === 'undefined') return;
        try {
            window.localStorage.setItem(keys.ids, JSON.stringify(snapshot.ids));
            window.localStorage.setItem(keys.meta, JSON.stringify(Object.fromEntries(metaById)));
            // Sliding TTL anchor: refresh on every change so the window counts from
            // the last time the user touched the comparison (see COMPARE_TTL_MS).
            window.localStorage.setItem(keys.savedAt, JSON.stringify(Date.now()));
        } catch {
            // localStorage throws in private mode or when the quota is exceeded.
        }
    };

    /** Persisted TTL anchor (epoch millis), or `null` when absent or malformed. */
    const readSavedAt = (): number | null => {
        try {
            const raw = window.localStorage.getItem(keys.savedAt);
            if (raw === null) return null;
            const parsed: unknown = JSON.parse(raw);
            return typeof parsed === 'number' && Number.isFinite(parsed) ? parsed : null;
        } catch {
            return null;
        }
    };

    /**
     * Whether a persisted selection exists but is stale: older than
     * {@link COMPARE_TTL_MS}, or carrying no valid timestamp (unknown age).
     * `false` when nothing is stored, so a fresh visitor is never affected.
     */
    const isPersistedSelectionExpired = (): boolean => {
        let hasStoredIds = false;
        try {
            hasStoredIds = window.localStorage.getItem(keys.ids) !== null;
        } catch {
            return false;
        }
        if (!hasStoredIds) return false;
        const savedAt = readSavedAt();
        if (savedAt === null) return true;
        return Date.now() - savedAt > COMPARE_TTL_MS;
    };

    /** Remove every persisted selection key (ids, metadata, and the TTL anchor). */
    const clearPersistedSelection = (): void => {
        try {
            window.localStorage.removeItem(keys.ids);
            window.localStorage.removeItem(keys.meta);
            window.localStorage.removeItem(keys.savedAt);
        } catch {
            // Nothing we can do if storage is unavailable — the in-memory reset stands.
        }
    };

    /** Replace the snapshot, persist it and notify subscribers. */
    const setState = (ids: readonly string[]): void => {
        snapshot = buildState(ids);
        persist();
        emitChange();
    };

    /** Read and validate the persisted metadata map (empty on any problem). */
    const loadMetaFromStorage = (): Map<string, CompareItemMeta> => {
        const result = new Map<string, CompareItemMeta>();
        if (typeof window === 'undefined') return result;
        let raw: string | null = null;
        try {
            raw = window.localStorage.getItem(keys.meta);
        } catch {
            return result;
        }
        if (raw === null) return result;
        try {
            const parsed: unknown = JSON.parse(raw);
            if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
                return result;
            }
            for (const [id, value] of Object.entries(parsed as Record<string, unknown>)) {
                if (value !== null && typeof value === 'object' && 'name' in value) {
                    const name = (value as { name: unknown }).name;
                    const thumbnailUrl = (value as { thumbnailUrl?: unknown }).thumbnailUrl;
                    if (typeof name === 'string') {
                        result.set(id, {
                            name,
                            thumbnailUrl:
                                typeof thumbnailUrl === 'string' ? thumbnailUrl : undefined
                        });
                    }
                }
            }
        } catch {
            // Malformed metadata — ignore; selection still restores from ids.
        }
        return result;
    };

    /**
     * Read persisted IDs + metadata and update the in-memory snapshot. Gracefully
     * handles: missing key, malformed JSON, a non-array value, and non-string
     * array entries (filtered out rather than throwing). Metadata is best-effort.
     */
    const loadFromStorage = (): void => {
        if (typeof window === 'undefined') return;
        // TTL: discard a stale selection before restoring it.
        if (isPersistedSelectionExpired()) {
            clearPersistedSelection();
            metaById = new Map();
            snapshot = EMPTY_STATE;
            return;
        }
        metaById = loadMetaFromStorage();
        let raw: string | null = null;
        try {
            raw = window.localStorage.getItem(keys.ids);
        } catch {
            return;
        }
        if (raw === null) {
            snapshot = EMPTY_STATE;
            return;
        }
        try {
            const parsed: unknown = JSON.parse(raw);
            if (!Array.isArray(parsed)) {
                snapshot = EMPTY_STATE;
                return;
            }
            const ids = parsed.filter((item): item is string => typeof item === 'string');
            snapshot = buildState(ids);
        } catch {
            snapshot = EMPTY_STATE;
        }
    };

    /**
     * Read the persisted compare-mode flag. Gracefully handles: missing key,
     * malformed JSON, and any non-boolean value (treated as `false`).
     */
    const loadCompareModeFromStorage = (): void => {
        if (typeof window === 'undefined') return;
        let raw: string | null = null;
        try {
            raw = window.localStorage.getItem(keys.mode);
        } catch {
            compareModeEnabled = false;
            return;
        }
        if (raw === null) {
            compareModeEnabled = false;
            return;
        }
        try {
            const parsed: unknown = JSON.parse(raw);
            compareModeEnabled = parsed === true;
        } catch {
            compareModeEnabled = false;
        }
    };

    const has = (id: string): boolean => snapshot.ids.includes(id);

    const add = (id: string, meta?: CompareItemMeta): void => {
        if (snapshot.ids.includes(id)) {
            // Already present: refresh metadata if newly supplied, otherwise no-op
            // (preserving the "no emit on duplicate" contract when nothing changes).
            if (meta) {
                metaById.set(id, meta);
                setState(snapshot.ids);
            }
            return;
        }
        if (meta) {
            metaById.set(id, meta);
        }
        setState([...snapshot.ids, id]);
    };

    const remove = (id: string): void => {
        const filtered = snapshot.ids.filter((existing) => existing !== id);
        if (filtered.length === snapshot.ids.length) return;
        metaById.delete(id);
        setState(filtered);
    };

    const clear = (): void => {
        if (snapshot.ids.length === 0) return;
        metaById.clear();
        snapshot = EMPTY_STATE;
        persist();
        emitChange();
    };

    const persistCompareMode = (): void => {
        if (typeof window === 'undefined') return;
        try {
            window.localStorage.setItem(keys.mode, JSON.stringify(compareModeEnabled));
        } catch {
            // localStorage throws in private mode or when the quota is exceeded.
        }
    };

    const setMode = (enabled: boolean): void => {
        if (compareModeEnabled === enabled) return;
        compareModeEnabled = enabled;
        persistCompareMode();
        emitModeChange();
    };

    // Initialise from localStorage once, immediately at store creation.
    loadFromStorage();
    loadCompareModeFromStorage();

    return {
        loadFromStorage,
        loadCompareModeFromStorage,
        subscribe: (listener) => {
            listeners.add(listener);
            return () => {
                listeners.delete(listener);
            };
        },
        getSnapshot: () => snapshot,
        getServerSnapshot: () => EMPTY_STATE,
        add,
        remove,
        toggle: (id, meta) => {
            if (has(id)) {
                remove(id);
            } else {
                add(id, meta);
            }
        },
        clear,
        has,
        setMode,
        toggleMode: () => setMode(!compareModeEnabled),
        subscribeToMode: (listener) => {
            modeListeners.add(listener);
            return () => {
                modeListeners.delete(listener);
            };
        },
        getModeSnapshot: () => compareModeEnabled,
        getModeServerSnapshot: () => false
    };
}
