/**
 * Shared container styles for empty-state surfaces.
 *
 * `EmptyState` and deferred dashboard widgets share this base so the brand
 * treatment — river-tinted dashed surface, centered layout — is defined once.
 * Padding is intentionally left out so each component sets its own.
 */
export const EMPTY_SURFACE_CLASS =
    'flex flex-col items-center justify-center rounded-lg border border-primary/25 border-dashed bg-card text-center';
