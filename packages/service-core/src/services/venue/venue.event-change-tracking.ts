/**
 * venue.event-change-tracking.ts
 *
 * The bookkeeping that lets the `venue-event-change-notices` job tell a
 * tourist that an event moved or was suspended (HOS-2269, spec 6.3).
 *
 * Every write that can change what an event IS (the agenda diff of
 * `replaceVenueEvents`, and suspend / resume) asks {@link buildChangeTracking}
 * what to write next to its own fields, in the SAME transaction:
 *
 * - the event is compared against `notified_snapshot`, the material state the
 *   subscribers were last told (or the pre-edit state, the first time an old
 *   event is touched);
 * - a material edit stamps `change_touched_at = now` (every edit restarts the
 *   15 minute window);
 * - going back to the snapshot clears it, so a mistake fixed in time sends
 *   nothing (AC-4, AC-17);
 * - an edit that is not material leaves a pending stamp alone (AC-2);
 * - an event that is PARKED (`is_active = false`) after the write announces nothing:
 *   the snapshot advances to the current state and the stamp is cleared, so
 *   reactivating it never flushes what changed meanwhile (owner, 20/12/2026).
 *
 * @module venue.event-change-tracking
 */
import {
    compareMaterialState,
    getLocalDateString,
    materialState,
    parseMaterialSnapshot,
    type VenueEventMaterialSource,
    type VenueEventMaterialState
} from '@repo/utils';

/** The stored fields of an event the tracking reads. */
export interface StoredEventForTracking extends VenueEventMaterialSource {
    /** The jsonb `notified_snapshot` column. */
    readonly notifiedSnapshot?: unknown;
    /** The pending stamp, when there is one. */
    readonly changeTouchedAt?: Date | null;
}

/** Input of {@link buildChangeTracking}. */
export interface BuildChangeTrackingInput {
    /** The row as it is stored BEFORE this write. */
    readonly stored: StoredEventForTracking;
    /** The material fields AFTER this write. */
    readonly next: VenueEventMaterialSource;
    readonly now: Date;
    /** `true` when the event is parked (`is_active = false`) AFTER this write. */
    readonly parked?: boolean;
}

/** The columns to add to the event's own update. Absent key = leave as stored. */
export interface ChangeTrackingPatch {
    readonly notifiedSnapshot?: Record<string, unknown>;
    readonly changeTouchedAt?: Date | null;
}

/**
 * Decides what the notice columns must say after a write.
 *
 * @param input - The stored row, the new material fields and the clock.
 * @returns The columns to merge into the update (possibly none).
 */
export function buildChangeTracking({
    stored,
    next,
    now,
    parked = false
}: BuildChangeTrackingInput): ChangeTrackingPatch {
    const today = getLocalDateString({ instant: now });
    const previous = materialState({ event: stored, today });
    const current = materialState({ event: next, today });
    const knownSnapshot = parseMaterialSnapshot(stored.notifiedSnapshot);
    const snapshot: VenueEventMaterialState = knownSnapshot ?? previous;

    const patch: { -readonly [K in keyof ChangeTrackingPatch]: ChangeTrackingPatch[K] } = {};
    if (parked) {
        patch.notifiedSnapshot = { ...current };
        patch.changeTouchedAt = null;
        return patch;
    }
    // An event from before this feature: what subscribers saw is what it was
    // before this very edit.
    if (knownSnapshot === null) patch.notifiedSnapshot = { ...snapshot };

    if (!compareMaterialState({ previous: snapshot, current, today })) {
        // Back at what subscribers were told: a pending stamp has nothing to announce.
        if (stored.changeTouchedAt) patch.changeTouchedAt = null;
    } else if (compareMaterialState({ previous, current, today })) {
        patch.changeTouchedAt = now;
    }
    return patch;
}

/**
 * The snapshot a brand new event is born with: its own state, already
 * "communicated" (the announcement of a new event is HOS-2268's job).
 *
 * @param input - The material fields of the new event and the clock.
 * @returns The `notified_snapshot` value.
 */
export function initialSnapshot(input: {
    readonly event: VenueEventMaterialSource;
    readonly now: Date;
}): Record<string, unknown> {
    return {
        ...materialState({
            event: input.event,
            today: getLocalDateString({ instant: input.now })
        })
    };
}
