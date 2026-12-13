/**
 * @module utils/whats-new/whats-new.helpers
 *
 * Pure server-side helper functions for the What's New feature.
 *
 * These functions have no Hono or DB imports — they are purely computational
 * and can be unit-tested in isolation without any app setup.
 *
 * @see SPEC-175 §6.5, §6.7, §12.5
 */
import type { WhatsNewAudienceRole, WhatsNewEntry, WhatsNewEntryI18n } from '@repo/schemas';
import { WHATS_NEW_PROVIDER_AUDIENCE } from '@repo/schemas';

// ---------------------------------------------------------------------------
// Role filtering
// ---------------------------------------------------------------------------

/**
 * Input for {@link filterEntriesByRole}.
 */
export interface FilterEntriesByRoleInput {
    /** Full catalog of curated entries. */
    readonly entries: readonly WhatsNewEntry[];
    /**
     * Every role the actor holds, for audience targeting (HOS-296).
     * `undefined` / `null` / empty means unauthenticated — returns nothing.
     */
    readonly roles: readonly (WhatsNewAudienceRole | string)[] | null | undefined;
}

/**
 * Filters a catalog of What's New entries to only those applicable to the
 * roles the actor holds.
 *
 * Audience-targeting rules (per SPEC-175 §6.4, D4):
 * - An entry with an absent or empty `roles` array is visible to **all** roles.
 * - HOS-2985: an entry in the `provider` section ignores `roles` and is visible
 *   only to an audience carrying {@link WHATS_NEW_PROVIDER_AUDIENCE}. A provider
 *   has no role (it is an ordinary account that owns a host-trade listing), so
 *   `roles` cannot target one; the caller appends the marker when the data says
 *   the recipient owns a live provider listing. Every other section still
 *   follows the `roles` rules below, and `section` never widens or narrows them.
 * - An entry with a non-empty `roles` array is visible to an actor holding
 *   **any** of those roles. HOS-296: a host who is also a venue or experience owner sees
 *   the union of both audiences rather than whichever hat happened to be the
 *   scalar — this widens what such an account sees, which is the intended
 *   behaviour for a content feed (it is explicitly not authorization).
 *
 * @param input - `{ entries, roles }`
 * @returns Filtered array of entries applicable to the held roles.
 *
 * @example
 * ```ts
 * filterEntriesByRole({ entries, roles: ['HOST'] })
 * // returns entries where roles is absent/empty OR includes 'HOST'
 * ```
 */
export function filterEntriesByRole({ entries, roles }: FilterEntriesByRoleInput): WhatsNewEntry[] {
    if (!roles || roles.length === 0) return [];

    return entries.filter((entry) => {
        // TODO(HOS-2986): temporary exception to "roles decides visibility, section only groups". HOS-2986 replaces it with a provider role or marker, or computed audiences.
        if (entry.section === 'provider') return roles.includes(WHATS_NEW_PROVIDER_AUDIENCE);
        // Absent or empty roles = universal broadcast
        if (!entry.roles || entry.roles.length === 0) return true;
        return roles.some((held) => entry.roles?.includes(held as WhatsNewAudienceRole));
    });
}

// ---------------------------------------------------------------------------
// Published-at (future) filtering
// ---------------------------------------------------------------------------

/**
 * Input for {@link filterEntriesByPublishedAt}.
 */
export interface FilterEntriesByPublishedAtInput {
    /** Catalog of curated entries (or an already role-filtered subset). */
    readonly entries: readonly WhatsNewEntry[];
    /**
     * ISO 8601 datetime string representing "now". Defaults to the current
     * instant (`new Date().toISOString()`). Accepting it as a parameter —
     * rather than reading the clock internally with no way to override it —
     * keeps this function testable without mocking the global clock.
     */
    readonly now?: string;
}

/**
 * Filters out entries scheduled for the future — a `publishedAt` that has
 * not arrived yet.
 *
 * Hospeda's What's New catalog supports scheduled publication on purpose
 * (HOS-964): an entry with a future `publishedAt` is deliberately authored
 * ahead of its release day. Before HOS-1216 nothing hid such an entry, so it
 * would appear today, count toward `unseenCount`, and (when `highlight: true`)
 * trigger the auto-modal — the opposite of "scheduled". This is NOT a
 * validation rule: authoring a future `publishedAt` stays legal, this only
 * controls whether the entry is currently visible.
 *
 * An entry is visible once `publishedAt <= now` (inclusive boundary — an
 * entry dated exactly `now` is already published).
 *
 * @param input - `{ entries, now }`
 * @returns The subset of `entries` whose `publishedAt` is not in the future.
 *
 * @example
 * ```ts
 * filterEntriesByPublishedAt({
 *   entries: [{ id: 'a', publishedAt: '2030-01-01T00:00:00Z', ... }],
 *   now: '2026-01-01T00:00:00Z'
 * })
 * // [] — the entry is scheduled for the future
 *
 * filterEntriesByPublishedAt({
 *   entries: [{ id: 'b', publishedAt: '2026-01-01T00:00:00Z', ... }],
 *   now: '2026-01-01T00:00:00Z'
 * })
 * // [{ id: 'b', ... }] — publishedAt equals now, so it is visible
 * ```
 */
export function filterEntriesByPublishedAt({
    entries,
    now = new Date().toISOString()
}: FilterEntriesByPublishedAtInput): WhatsNewEntry[] {
    const nowMs = new Date(now).getTime();
    return entries.filter((entry) => new Date(entry.publishedAt).getTime() <= nowMs);
}

// ---------------------------------------------------------------------------
// Seen computation
// ---------------------------------------------------------------------------

/**
 * Input for {@link computeSeen}.
 */
export interface ComputeSeenInput {
    /** The entry to evaluate. */
    readonly entry: Pick<WhatsNewEntry, 'id' | 'publishedAt'>;
    /**
     * The set of entry ids already explicitly seen by the user.
     * Defaults to an empty array when absent.
     */
    readonly seenIds: readonly string[];
    /**
     * ISO 8601 datetime string — entries published at or before this point
     * are automatically treated as seen (prevents flooding pre-existing users
     * on feature deploy). Required for baseline comparison.
     */
    readonly baselineAt: string;
}

/**
 * Determines whether a single What's New entry has been seen by a user.
 *
 * An entry is considered **seen** when either of these conditions holds:
 * 1. The entry's `id` is in `seenIds` (explicit mark-seen via the PATCH endpoint).
 * 2. The entry's `publishedAt` is **less than or equal to** `baselineAt`
 *    (entries predating the user's first GET are auto-seen to prevent flooding).
 *
 * Date comparison uses `Date` objects rather than raw ISO string comparison to
 * avoid locale or format ordering surprises (e.g. different precision, trailing Z).
 * Both values must be valid ISO 8601 datetime strings as enforced by
 * `WhatsNewEntrySchema` and the settings schema.
 *
 * @param input - `{ entry, seenIds, baselineAt }`
 * @returns `true` when the entry is seen; `false` otherwise.
 *
 * @example
 * ```ts
 * computeSeen({
 *   entry: { id: 'x', publishedAt: '2026-01-01T00:00:00Z' },
 *   seenIds: [],
 *   baselineAt: '2026-05-01T00:00:00Z'
 * }) // true — publishedAt <= baselineAt
 *
 * computeSeen({
 *   entry: { id: 'y', publishedAt: '2026-06-01T00:00:00Z' },
 *   seenIds: [],
 *   baselineAt: '2026-05-01T00:00:00Z'
 * }) // false — publishedAt > baselineAt and id not in seenIds
 *
 * computeSeen({
 *   entry: { id: 'y', publishedAt: '2026-06-01T00:00:00Z' },
 *   seenIds: ['y'],
 *   baselineAt: '2026-05-01T00:00:00Z'
 * }) // true — id in seenIds
 * ```
 */
export function computeSeen({ entry, seenIds, baselineAt }: ComputeSeenInput): boolean {
    if (seenIds.includes(entry.id)) return true;

    const publishedMs = new Date(entry.publishedAt).getTime();
    const baselineMs = new Date(baselineAt).getTime();
    // entries published at exactly the baseline moment are also auto-seen
    return publishedMs <= baselineMs;
}

// ---------------------------------------------------------------------------
// Locale resolution
// ---------------------------------------------------------------------------

/**
 * Input for {@link resolveEntryLocale}.
 */
export interface ResolveEntryLocaleInput {
    /**
     * The i18n field object from a What's New entry.
     * `es` is always present (required by schema); `en` and `pt` are optional.
     */
    readonly field: WhatsNewEntryI18n;
    /**
     * The requested locale (e.g. from `actor.settings.languageAdmin`).
     * Falls back to `'es'` when the requested locale is absent from the entry.
     */
    readonly locale: string | null | undefined;
}

/**
 * Resolves a single locale string from an i18n field.
 *
 * Resolution order:
 * 1. Requested locale (`en` or `pt`) — when present in the field.
 * 2. `'es'` (project default locale) — when the requested locale is absent or
 *    the field has no value for it. The `es` key is required by `WhatsNewEntryI18nSchema`
 *    so this fallback always produces a non-empty string.
 *
 * The returned value is **never** empty or undefined.
 *
 * @param input - `{ field, locale }`
 * @returns A non-empty locale-resolved string.
 *
 * @example
 * ```ts
 * resolveEntryLocale({ field: { es: 'Título', en: 'Title' }, locale: 'en' })
 * // 'Title'
 *
 * resolveEntryLocale({ field: { es: 'Título' }, locale: 'en' })
 * // 'Título' — en absent, fallback to es
 *
 * resolveEntryLocale({ field: { es: 'Título', pt: 'Título PT' }, locale: 'pt' })
 * // 'Título PT'
 *
 * resolveEntryLocale({ field: { es: 'Título' }, locale: 'pt' })
 * // 'Título' — pt absent, fallback to es
 *
 * resolveEntryLocale({ field: { es: 'Título' }, locale: null })
 * // 'Título' — null locale, fallback to es
 * ```
 */
export function resolveEntryLocale({ field, locale }: ResolveEntryLocaleInput): string {
    if (locale === 'en' && field.en) return field.en;
    if (locale === 'pt' && field.pt) return field.pt;
    // Default: es (always present by schema)
    return field.es;
}
